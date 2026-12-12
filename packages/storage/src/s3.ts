import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import {
  assertValidSha256,
  blobKeyForSha256,
  computeSha256Hex,
  type GetBlobOptions,
  type HeadBlobResult,
  type PutBlobResult,
  type S3StorageConfig,
  type StorageAdapter,
  type StorageHealthResult,
  StorageIntegrityError,
  toUint8Array,
} from "./types.js";

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export type S3StorageAdapterConfig = Omit<S3StorageConfig, "driver">;

interface S3ErrorShape {
  readonly name?: unknown;
  readonly Code?: unknown;
  readonly $metadata?: {
    readonly httpStatusCode?: unknown;
  };
}

interface S3HeadObjectOutputShape {
  readonly ContentLength?: unknown;
}

interface S3GetObjectOutputShape {
  readonly Body?: unknown;
}

interface TransformableBody {
  transformToByteArray(): Promise<Uint8Array>;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const err = error as S3ErrorShape;
  if (err.name === "NoSuchKey" || err.name === "NotFound" || err.name === "NoSuchBucket") {
    return true;
  }
  if (err.Code === "NoSuchKey" || err.Code === "NotFound") {
    return true;
  }
  return err.$metadata?.httpStatusCode === 404;
}

function hasTransformToByteArray(body: unknown): body is TransformableBody {
  return (
    typeof body === "object" &&
    body !== null &&
    "transformToByteArray" in body &&
    typeof (body as { transformToByteArray?: unknown }).transformToByteArray === "function"
  );
}

function isReadableStream(body: unknown): body is NodeJS.ReadableStream {
  return (
    typeof body === "object" &&
    body !== null &&
    "pipe" in body &&
    typeof (body as { pipe?: unknown }).pipe === "function"
  );
}

function isAsyncIterable(body: unknown): body is AsyncIterable<unknown> {
  return (
    typeof body === "object" &&
    body !== null &&
    Symbol.asyncIterator in body &&
    typeof (body as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

async function readS3BodyToBytes(body: unknown): Promise<Uint8Array | null> {
  if (body === undefined || body === null) {
    return null;
  }
  if (body instanceof Uint8Array) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (typeof body === "string") {
    return toUint8Array(body);
  }
  if (hasTransformToByteArray(body)) {
    return await body.transformToByteArray();
  }
  if (isAsyncIterable(body)) {
    const chunks: Uint8Array[] = [];
    for await (const chunk of body) {
      if (chunk instanceof Uint8Array) {
        chunks.push(chunk);
      } else if (typeof chunk === "string") {
        chunks.push(toUint8Array(chunk));
      } else {
        throw new Error("Unsupported S3 stream chunk type.");
      }
    }
    const merged = Buffer.concat(chunks);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }

  throw new Error("Unsupported S3 GetObject Body type.");
}

function buildS3ClientConfig(config: S3StorageAdapterConfig): S3ClientConfig {
  const clientConfig: S3ClientConfig = {
    region: config.region,
  };

  if (config.endpoint !== undefined) {
    clientConfig.endpoint = config.endpoint;
  }
  if (config.forcePathStyle !== undefined) {
    clientConfig.forcePathStyle = config.forcePathStyle;
  }
  if (config.accessKeyId !== undefined && config.secretAccessKey !== undefined) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    };
  }

  return clientConfig;
}

export class S3StorageAdapter implements StorageAdapter {
  private readonly client: S3ClientLike;
  readonly bucket: string;
  readonly prefix: string | undefined;

  constructor(config: S3StorageAdapterConfig, client?: S3ClientLike) {
    this.bucket = config.bucket;
    this.prefix = config.prefix;
    this.client = client ?? new S3Client(buildS3ClientConfig(config));
  }

  private keyFor(sha256: string): string {
    return blobKeyForSha256(sha256, this.prefix);
  }

  async putBlob(content: Uint8Array | string, contentType?: string): Promise<PutBlobResult> {
    const bytes = toUint8Array(content);
    const sha256 = computeSha256Hex(bytes);
    const sizeBytes = bytes.byteLength;
    const key = this.keyFor(sha256);

    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return { sha256, sizeBytes, created: false };
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }

    const input: {
      Bucket: string;
      Key: string;
      Body: Uint8Array;
      CacheControl: string;
      ContentType?: string;
    } = {
      Bucket: this.bucket,
      Key: key,
      Body: bytes,
      CacheControl: IMMUTABLE_CACHE_CONTROL,
    };

    if (contentType !== undefined) {
      input.ContentType = contentType;
    }

    await this.client.send(new PutObjectCommand(input));
    return { sha256, sizeBytes, created: true };
  }

  async getBlob(sha256: string, opts?: GetBlobOptions): Promise<Uint8Array | null> {
    const validSha = assertValidSha256(sha256);
    const key = this.keyFor(validSha);

    let response: unknown;
    try {
      response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }

    const body = (response as S3GetObjectOutputShape | undefined)?.Body;
    const bytes = await readS3BodyToBytes(body);
    if (bytes === null) {
      return null;
    }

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
    const key = this.keyFor(validSha);

    let response: unknown;
    try {
      response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return null;
      }
      throw error;
    }

    const body = (response as S3GetObjectOutputShape | undefined)?.Body;
    if (body === undefined || body === null) {
      return null;
    }
    if (isReadableStream(body)) {
      return body;
    }
    if (body instanceof Uint8Array) {
      return Readable.from([body]);
    }
    if (typeof body === "string") {
      return Readable.from([toUint8Array(body)]);
    }
    if (hasTransformToByteArray(body)) {
      const bytes = await body.transformToByteArray();
      return Readable.from([bytes]);
    }

    throw new Error("Unsupported S3 GetObject Body type for streaming.");
  }

  async headBlob(sha256: string): Promise<HeadBlobResult> {
    const validSha = assertValidSha256(sha256);
    const key = this.keyFor(validSha);

    try {
      const response = (await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      )) as S3HeadObjectOutputShape | undefined;

      if (typeof response?.ContentLength === "number") {
        return { exists: true, sizeBytes: response.ContentLength };
      }
      return { exists: true };
    } catch (error) {
      if (isNotFoundError(error)) {
        return { exists: false };
      }
      throw error;
    }
  }

  async deleteBlob(sha256: string): Promise<void> {
    const validSha = assertValidSha256(sha256);
    const key = this.keyFor(validSha);

    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (error) {
      if (isNotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  async healthcheck(): Promise<StorageHealthResult> {
    try {
      await this.client.send(
        new HeadBucketCommand({
          Bucket: this.bucket,
        }),
      );
      return { ok: true, driver: "s3" };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, driver: "s3", detail };
    }
  }
}
