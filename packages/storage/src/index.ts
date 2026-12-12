export const STORAGE_PACKAGE = "@arti/storage" as const;

export {
  createStorageAdapter,
  createStorageAdapterFromConfig,
  parseStorageConfig,
  storageConfigSchema,
} from "./factory.js";
export { LocalFsStorageAdapter } from "./local-fs.js";
export {
  type S3ClientLike,
  S3StorageAdapter,
  type S3StorageAdapterConfig,
} from "./s3.js";
export {
  assertValidSha256,
  blobKeyForSha256,
  computeSha256Hex,
  type GetBlobOptions,
  type HeadBlobResult,
  InvalidSha256Error,
  type LocalStorageConfig,
  type PutBlobResult,
  type S3StorageConfig,
  type StorageAdapter,
  type StorageConfig,
  type StorageDriver,
  type StorageHealthResult,
  StorageIntegrityError,
  toUint8Array,
} from "./types.js";
