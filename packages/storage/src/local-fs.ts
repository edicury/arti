import { randomBytes } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertValidSha256,
  blobKeyForSha256,
  computeSha256Hex,
  type GetBlobOptions,
  type HeadBlobResult,
  type LocalStorageConfig,
  type PutBlobResult,
  type StorageAdapter,
  type StorageHealthResult,
  StorageIntegrityError,
  toUint8Array,
} from "./types.js";

function isNodeErrorWithCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

export class LocalFsStorageAdapter implements StorageAdapter {
  readonly rootDir: string;
  private readonly rootPrefix: string;

  constructor(config: string | Pick<LocalStorageConfig, "rootDir">) {
    const rawRootDir = typeof config === "string" ? config : config.rootDir;
    this.rootDir = path.resolve(rawRootDir);
    this.rootPrefix = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
  }

  private resolveContainedPath(relativePath: string): string {
    const resolved = path.resolve(this.rootDir, relativePath);
    if (!resolved.startsWith(this.rootPrefix)) {
      throw new Error(`Resolved path "${resolved}" escapes storage root "${this.rootDir}".`);
    }
    return resolved;
  }

  private resolveBlobPath(sha256: string): string {
    const validSha = assertValidSha256(sha256);
    const key = blobKeyForSha256(validSha);
    return this.resolveContainedPath(key);
  }

  async putBlob(content: Uint8Array | string, _contentType?: string): Promise<PutBlobResult> {
    const bytes = toUint8Array(content);
    const sha256 = computeSha256Hex(bytes);
    const sizeBytes = bytes.byteLength;
    const targetPath = this.resolveBlobPath(sha256);

    try {
      await stat(targetPath);
      return { sha256, sizeBytes, created: false };
    } catch (error) {
      if (!isNodeErrorWithCode(error, "ENOENT")) {
        throw error;
      }
    }

    const parentDir = path.dirname(targetPath);
    await mkdir(parentDir, { recursive: true });

    const tempFilename = `.${sha256}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
    const tempPath = path.resolve(parentDir, tempFilename);
    if (!tempPath.startsWith(this.rootPrefix)) {
      throw new Error(`Temp path "${tempPath}" escapes storage root "${this.rootDir}".`);
    }

    try {
      await writeFile(tempPath, bytes);
      await rename(tempPath, targetPath);
      return { sha256, sizeBytes, created: true };
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      try {
        await stat(targetPath);
        return { sha256, sizeBytes, created: false };
      } catch {
        throw error;
      }
    }
  }

  async getBlob(sha256: string, opts?: GetBlobOptions): Promise<Uint8Array | null> {
    const validSha = assertValidSha256(sha256);
    const targetPath = this.resolveBlobPath(validSha);

    let buffer: Buffer;
    try {
      buffer = await readFile(targetPath);
    } catch (error) {
      if (isNodeErrorWithCode(error, "ENOENT")) {
        return null;
      }
      throw error;
    }

    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (opts?.verify === true) {
      const actual = computeSha256Hex(bytes);
      if (actual !== validSha) {
        throw new StorageIntegrityError(validSha, actual);
      }
    }

    return bytes;
  }

  async getBlobStream(sha256: string): Promise<NodeJS.ReadableStream | null> {
    const validSha = assertValidSha256(sha256);
    const targetPath = this.resolveBlobPath(validSha);

    try {
      await access(targetPath, constants.R_OK);
    } catch (error) {
      if (isNodeErrorWithCode(error, "ENOENT")) {
        return null;
      }
      throw error;
    }

    return createReadStream(targetPath);
  }

  async headBlob(sha256: string): Promise<HeadBlobResult> {
    const validSha = assertValidSha256(sha256);
    const targetPath = this.resolveBlobPath(validSha);

    try {
      const info = await stat(targetPath);
      return { exists: true, sizeBytes: info.size };
    } catch (error) {
      if (isNodeErrorWithCode(error, "ENOENT")) {
        return { exists: false };
      }
      throw error;
    }
  }

  async deleteBlob(sha256: string): Promise<void> {
    const validSha = assertValidSha256(sha256);
    const targetPath = this.resolveBlobPath(validSha);

    try {
      await unlink(targetPath);
    } catch (error) {
      if (isNodeErrorWithCode(error, "ENOENT")) {
        return;
      }
      throw error;
    }
  }

  async healthcheck(): Promise<StorageHealthResult> {
    const probeName = `.healthcheck.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
    const probePath = this.resolveContainedPath(probeName);

    try {
      await mkdir(this.rootDir, { recursive: true });
      await access(this.rootDir, constants.R_OK | constants.W_OK);
      await writeFile(probePath, "ok", "utf8");
      await unlink(probePath);
      return { ok: true, driver: "local" };
    } catch (error) {
      await unlink(probePath).catch(() => undefined);
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, driver: "local", detail };
    }
  }
}
