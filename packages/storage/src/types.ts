import { createHash } from "node:crypto";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface PutBlobResult {
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly created: boolean;
}

export interface HeadBlobResult {
  readonly exists: boolean;
  readonly sizeBytes?: number;
}

export type StorageDriver = "local" | "s3";

export interface StorageHealthResult {
  readonly ok: boolean;
  readonly driver: StorageDriver;
  readonly detail?: string;
}

export interface GetBlobOptions {
  readonly verify?: boolean;
}

export interface StorageAdapter {
  putBlob(content: Uint8Array | string, contentType?: string): Promise<PutBlobResult>;
  getBlob(sha256: string, opts?: GetBlobOptions): Promise<Uint8Array | null>;
  getBlobStream(sha256: string): Promise<NodeJS.ReadableStream | null>;
  headBlob(sha256: string): Promise<HeadBlobResult>;
  deleteBlob(sha256: string): Promise<void>;
  healthcheck(): Promise<StorageHealthResult>;
}

export interface LocalStorageConfig {
  readonly driver: "local";
  readonly rootDir: string;
}

export interface S3StorageConfig {
  readonly driver: "s3";
  readonly bucket: string;
  readonly region: string;
  readonly endpoint?: string;
  readonly forcePathStyle?: boolean;
  readonly prefix?: string;
  readonly accessKeyId?: string;
  readonly secretAccessKey?: string;
}

export type StorageConfig = LocalStorageConfig | S3StorageConfig;

export class InvalidSha256Error extends Error {
  constructor(value: string) {
    super(`Invalid SHA-256 digest: expected 64 lowercase hex characters, received "${value}".`);
    this.name = "InvalidSha256Error";
  }
}

export class StorageIntegrityError extends Error {
  readonly expectedSha256: string;
  readonly actualSha256: string;

  constructor(expectedSha256: string, actualSha256: string) {
    super(`Blob integrity check failed: expected SHA-256 ${expectedSha256}, got ${actualSha256}.`);
    this.name = "StorageIntegrityError";
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

export function assertValidSha256(sha256: string): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new InvalidSha256Error(sha256);
  }
  return sha256;
}

export function blobKeyForSha256(sha256: string, prefix?: string): string {
  const valid = assertValidSha256(sha256);
  const shard1 = valid.slice(0, 2);
  const shard2 = valid.slice(2, 4);
  const baseKey = `blobs/${shard1}/${shard2}/${valid}`;

  if (prefix === undefined || prefix.length === 0) {
    return baseKey;
  }

  const trimmed = prefix.replace(/^\/+|\/+$/g, "");
  if (trimmed.length === 0) {
    return baseKey;
  }

  if (trimmed.includes("\0") || trimmed.includes("\\") || trimmed.split("/").includes("..")) {
    throw new Error(`Invalid storage key prefix: "${prefix}".`);
  }

  return `${trimmed}/${baseKey}`;
}

export function toUint8Array(content: Uint8Array | string): Uint8Array {
  if (typeof content === "string") {
    return new TextEncoder().encode(content);
  }
  return content;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
