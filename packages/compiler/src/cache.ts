import { sha256Hex } from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { type CachedCompileOutput, COMPILER_VERSION, type CompileCache } from "./types.js";

export interface ComputeCacheKeyParams {
  readonly treeHash: string;
  readonly compilerVersion?: string | undefined;
  readonly importMap: Record<string, string>;
  readonly mimeType?: string | undefined;
  readonly entrypoint?: string | undefined;
  /** Normalized binary asset paths. Import resolution depends on them, not just on file contents. */
  readonly assetPaths?: readonly string[] | undefined;
}

export function computeCompileCacheKey(params: ComputeCacheKeyParams): string {
  const sortedEntries = Object.entries(params.importMap).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const canonicalImportMap = JSON.stringify(sortedEntries);
  const importMapHash = sha256Hex(canonicalImportMap);
  const version = params.compilerVersion ?? COMPILER_VERSION;
  const parts = [params.treeHash, version, importMapHash];
  if (params.mimeType !== undefined) {
    parts.push(params.mimeType);
  }
  if (params.entrypoint !== undefined) {
    parts.push(params.entrypoint);
  }
  // Added only when present, so keys for asset-free versions stay unchanged.
  if (params.assetPaths !== undefined && params.assetPaths.length > 0) {
    const sortedPaths = Array.from(new Set(params.assetPaths)).sort();
    parts.push(`assets:${sha256Hex(JSON.stringify(sortedPaths))}`);
  }
  return sha256Hex(parts.join("\0"));
}

export interface MemoryLruCompileCacheOptions {
  readonly maxEntries?: number | undefined;
}

export class MemoryLruCompileCache implements CompileCache {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CachedCompileOutput>();

  constructor(options: MemoryLruCompileCacheOptions = {}) {
    const max = options.maxEntries ?? 256;
    if (!Number.isInteger(max) || max <= 0) {
      throw new RangeError(`maxEntries must be a positive integer, received ${max}`);
    }
    this.maxEntries = max;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): CachedCompileOutput | null {
    const value = this.entries.get(key);
    if (value === undefined) {
      return null;
    }
    // Promote to most-recently-used
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: CachedCompileOutput): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, value);
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

export interface StorageBackedCompileCacheOptions {
  readonly l1MaxEntries?: number | undefined;
  readonly resolveBlobSha256?:
    | ((cacheKey: string) => Promise<string | null> | string | null)
    | undefined;
  readonly persistBlobSha256?:
    | ((cacheKey: string, blobSha256: string) => Promise<void> | void)
    | undefined;
}

function isCachedCompileOutput(value: unknown): value is CachedCompileOutput {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.js !== "string" || typeof record.css !== "string") {
    return false;
  }
  if (record.tier !== "sucrase" && record.tier !== "esbuild-wasm") {
    return false;
  }
  if (typeof record.importMap !== "object" || record.importMap === null) {
    return false;
  }
  for (const val of Object.values(record.importMap)) {
    if (typeof val !== "string") {
      return false;
    }
  }
  return true;
}

export class StorageBackedCompileCache implements CompileCache {
  private readonly storage: StorageAdapter;
  private readonly l1: MemoryLruCompileCache;
  private readonly keyToBlobSha256 = new Map<string, string>();
  private readonly resolveBlobSha256:
    | ((cacheKey: string) => Promise<string | null> | string | null)
    | undefined;
  private readonly persistBlobSha256:
    | ((cacheKey: string, blobSha256: string) => Promise<void> | void)
    | undefined;
  private readonly textDecoder = new TextDecoder();

  constructor(storage: StorageAdapter, options: StorageBackedCompileCacheOptions = {}) {
    this.storage = storage;
    this.l1 = new MemoryLruCompileCache({ maxEntries: options.l1MaxEntries ?? 128 });
    this.resolveBlobSha256 = options.resolveBlobSha256;
    this.persistBlobSha256 = options.persistBlobSha256;
  }

  async get(key: string): Promise<CachedCompileOutput | null> {
    const l1Hit = this.l1.get(key);
    if (l1Hit !== null) {
      return l1Hit;
    }

    let blobSha256 = this.keyToBlobSha256.get(key) ?? null;
    if (blobSha256 === null && this.resolveBlobSha256 !== undefined) {
      blobSha256 = await this.resolveBlobSha256(key);
      if (blobSha256 !== null) {
        this.keyToBlobSha256.set(key, blobSha256);
      }
    }

    if (blobSha256 === null) {
      return null;
    }

    const bytes = await this.storage.getBlob(blobSha256);
    if (bytes === null) {
      this.keyToBlobSha256.delete(key);
      return null;
    }

    try {
      const parsed: unknown = JSON.parse(this.textDecoder.decode(bytes));
      if (!isCachedCompileOutput(parsed)) {
        return null;
      }
      this.l1.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  async set(key: string, value: CachedCompileOutput): Promise<void> {
    const payload = JSON.stringify(value);
    const result = await this.storage.putBlob(payload, "application/json");
    this.keyToBlobSha256.set(key, result.sha256);
    this.l1.set(key, value);
    if (this.persistBlobSha256 !== undefined) {
      await this.persistBlobSha256(key, result.sha256);
    }
  }
}
