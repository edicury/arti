import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStorageAdapter, parseStorageConfig } from "./factory.js";
import { LocalFsStorageAdapter } from "./local-fs.js";
import { type S3ClientLike, S3StorageAdapter } from "./s3.js";
import {
  assertValidSha256,
  blobKeyForSha256,
  computeSha256Hex,
  InvalidSha256Error,
  StorageIntegrityError,
} from "./types.js";

async function readStreamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk, "utf8"));
    } else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk));
    } else {
      throw new Error("Unexpected stream chunk type");
    }
  }
  return Buffer.concat(chunks);
}

describe("SHA-256 validation and blob keys", () => {
  const validSha = computeSha256Hex(new TextEncoder().encode("hello arti"));

  it("formats sharded blob keys with and without prefix", () => {
    expect(assertValidSha256(validSha)).toBe(validSha);
    expect(blobKeyForSha256(validSha)).toBe(
      `blobs/${validSha.slice(0, 2)}/${validSha.slice(2, 4)}/${validSha}`,
    );
    expect(blobKeyForSha256(validSha, "/tenant-a/")).toBe(
      `tenant-a/blobs/${validSha.slice(0, 2)}/${validSha.slice(2, 4)}/${validSha}`,
    );
  });

  it("rejects invalid SHA-256 digests and path traversal attempts", () => {
    const invalidInputs = [
      "../etc/passwd",
      "../../secret",
      validSha.toUpperCase(),
      validSha.slice(0, 63),
      `${validSha}a`,
      `${"g".repeat(64)}`,
      `blobs/${validSha}`,
      `${validSha}\0`,
      "",
    ];

    for (const input of invalidInputs) {
      expect(() => assertValidSha256(input)).toThrow(InvalidSha256Error);
      expect(() => blobKeyForSha256(input)).toThrow(InvalidSha256Error);
    }
  });
});

describe("LocalFsStorageAdapter", () => {
  const tempDirs: string[] = [];

  async function createTempAdapter(): Promise<{ rootDir: string; adapter: LocalFsStorageAdapter }> {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "arti-storage-test-"));
    tempDirs.push(rootDir);
    return { rootDir, adapter: new LocalFsStorageAdapter(rootDir) };
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it("supports put/get roundtrip and deduplicates identical content", async () => {
    const { adapter } = await createTempAdapter();
    const payload = "export default function App() { return <h1>Hi</h1>; }";

    const first = await adapter.putBlob(payload, "text/tsx");
    expect(first.created).toBe(true);
    expect(first.sizeBytes).toBe(Buffer.byteLength(payload, "utf8"));
    expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);

    const second = await adapter.putBlob(new TextEncoder().encode(payload), "text/tsx");
    expect(second.created).toBe(false);
    expect(second.sha256).toBe(first.sha256);
    expect(second.sizeBytes).toBe(first.sizeBytes);

    const retrieved = await adapter.getBlob(first.sha256, { verify: true });
    expect(retrieved).not.toBeNull();
    expect(new TextDecoder().decode(retrieved ?? new Uint8Array())).toBe(payload);
  });

  it("supports headBlob, getBlobStream, deleteBlob, and healthcheck", async () => {
    const { adapter } = await createTempAdapter();
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const missingSha = "0".repeat(64);

    expect(await adapter.healthcheck()).toEqual({ ok: true, driver: "local" });
    expect(await adapter.headBlob(missingSha)).toEqual({ exists: false });
    expect(await adapter.getBlob(missingSha)).toBeNull();
    expect(await adapter.getBlobStream(missingSha)).toBeNull();

    const put = await adapter.putBlob(bytes);
    expect(await adapter.headBlob(put.sha256)).toEqual({
      exists: true,
      sizeBytes: bytes.byteLength,
    });

    const stream = await adapter.getBlobStream(put.sha256);
    expect(stream).not.toBeNull();
    if (stream !== null) {
      const streamed = await readStreamToBuffer(stream);
      expect(new Uint8Array(streamed)).toEqual(bytes);
    }

    await adapter.deleteBlob(put.sha256);
    expect(await adapter.headBlob(put.sha256)).toEqual({ exists: false });
    expect(await adapter.getBlob(put.sha256)).toBeNull();

    // Idempotent delete on already-deleted blob
    await expect(adapter.deleteBlob(put.sha256)).resolves.toBeUndefined();
  });

  it("detects on-disk corruption when verify: true is requested", async () => {
    const { rootDir, adapter } = await createTempAdapter();
    const put = await adapter.putBlob("original bytes");

    const diskPath = path.join(rootDir, blobKeyForSha256(put.sha256));
    await writeFile(diskPath, "tampered bytes", "utf8");

    const unverified = await adapter.getBlob(put.sha256);
    expect(new TextDecoder().decode(unverified ?? new Uint8Array())).toBe("tampered bytes");

    await expect(adapter.getBlob(put.sha256, { verify: true })).rejects.toThrow(
      StorageIntegrityError,
    );
  });

  it("rejects invalid SHA-256 and path traversal strings on all operations", async () => {
    const { adapter } = await createTempAdapter();
    const badInputs = ["../etc/passwd", "ABCDEF".padEnd(64, "0"), "deadbeef"];

    for (const bad of badInputs) {
      await expect(adapter.getBlob(bad)).rejects.toThrow(InvalidSha256Error);
      await expect(adapter.getBlobStream(bad)).rejects.toThrow(InvalidSha256Error);
      await expect(adapter.headBlob(bad)).rejects.toThrow(InvalidSha256Error);
      await expect(adapter.deleteBlob(bad)).rejects.toThrow(InvalidSha256Error);
    }
  });
});

describe("S3StorageAdapter", () => {
  function createInMemoryS3Mock(): {
    client: S3ClientLike;
    sendMock: ReturnType<typeof vi.fn>;
    store: Map<string, { body: Uint8Array; contentType?: string; cacheControl?: string }>;
  } {
    const store = new Map<
      string,
      { body: Uint8Array; contentType?: string; cacheControl?: string }
    >();

    const sendMock = vi.fn(async (command: unknown): Promise<unknown> => {
      if (command instanceof HeadObjectCommand) {
        const key = command.input.Key ?? "";
        const entry = store.get(key);
        if (entry === undefined) {
          const err = new Error("NotFound");
          err.name = "NotFound";
          throw err;
        }
        return { ContentLength: entry.body.byteLength };
      }

      if (command instanceof PutObjectCommand) {
        const key = command.input.Key ?? "";
        const body = command.input.Body;
        if (!(body instanceof Uint8Array)) {
          throw new Error("Expected Uint8Array body");
        }
        const entry: { body: Uint8Array; contentType?: string; cacheControl?: string } = {
          body: new Uint8Array(body),
        };
        if (command.input.ContentType !== undefined) {
          entry.contentType = command.input.ContentType;
        }
        if (command.input.CacheControl !== undefined) {
          entry.cacheControl = command.input.CacheControl;
        }
        store.set(key, entry);
        return {};
      }

      if (command instanceof GetObjectCommand) {
        const key = command.input.Key ?? "";
        const entry = store.get(key);
        if (entry === undefined) {
          const err = new Error("NoSuchKey");
          err.name = "NoSuchKey";
          throw err;
        }
        return {
          Body: Readable.from([Buffer.from(entry.body)]),
        };
      }

      if (command instanceof DeleteObjectCommand) {
        const key = command.input.Key ?? "";
        store.delete(key);
        return {};
      }

      if (command instanceof HeadBucketCommand) {
        return {};
      }

      throw new Error(`Unexpected S3 command: ${String(command)}`);
    });

    return {
      client: { send: sendMock },
      sendMock,
      store,
    };
  }

  it("deduplicates putBlob via HeadObject + PutObject and applies key prefixing", async () => {
    const { client, sendMock, store } = createInMemoryS3Mock();
    const adapter = new S3StorageAdapter(
      {
        bucket: "arti-blobs",
        region: "us-east-1",
        endpoint: "http://localhost:9000",
        forcePathStyle: true,
        prefix: "prod/v1",
      },
      client,
    );

    const content = "hello s3 storage";
    const first = await adapter.putBlob(content, "text/plain");
    expect(first.created).toBe(true);
    expect(first.sizeBytes).toBe(Buffer.byteLength(content, "utf8"));

    const expectedKey = blobKeyForSha256(first.sha256, "prod/v1");
    expect(store.has(expectedKey)).toBe(true);
    expect(store.get(expectedKey)?.contentType).toBe("text/plain");
    expect(store.get(expectedKey)?.cacheControl).toBe("public, max-age=31536000, immutable");

    // Second put should only issue HeadObjectCommand and skip PutObjectCommand
    sendMock.mockClear();
    const second = await adapter.putBlob(content, "text/plain");
    expect(second.created).toBe(false);
    expect(second.sha256).toBe(first.sha256);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0]?.[0]).toBeInstanceOf(HeadObjectCommand);
  });

  it("supports getBlob, getBlobStream, headBlob, deleteBlob, and healthcheck", async () => {
    const { client, store } = createInMemoryS3Mock();
    const adapter = new S3StorageAdapter(
      {
        bucket: "arti-blobs",
        region: "us-east-1",
      },
      client,
    );

    const missingSha = "a".repeat(64);
    expect(await adapter.getBlob(missingSha)).toBeNull();
    expect(await adapter.getBlobStream(missingSha)).toBeNull();
    expect(await adapter.headBlob(missingSha)).toEqual({ exists: false });

    const put = await adapter.putBlob("s3 payload", "text/plain");
    expect(await adapter.headBlob(put.sha256)).toEqual({
      exists: true,
      sizeBytes: put.sizeBytes,
    });

    const bytes = await adapter.getBlob(put.sha256, { verify: true });
    expect(new TextDecoder().decode(bytes ?? new Uint8Array())).toBe("s3 payload");

    const stream = await adapter.getBlobStream(put.sha256);
    expect(stream).not.toBeNull();
    if (stream !== null) {
      const streamed = await readStreamToBuffer(stream);
      expect(streamed.toString("utf8")).toBe("s3 payload");
    }

    // Corrupt object in mock store and verify integrity check fails
    const key = blobKeyForSha256(put.sha256);
    store.set(key, { body: new TextEncoder().encode("corrupted") });
    await expect(adapter.getBlob(put.sha256, { verify: true })).rejects.toThrow(
      StorageIntegrityError,
    );

    await adapter.deleteBlob(put.sha256);
    expect(await adapter.headBlob(put.sha256)).toEqual({ exists: false });
    expect(await adapter.healthcheck()).toEqual({ ok: true, driver: "s3" });
  });

  it("reports unhealthy status when HeadBucket fails", async () => {
    const failingClient: S3ClientLike = {
      send: vi.fn(async () => {
        throw new Error("AccessDenied");
      }),
    };
    const adapter = new S3StorageAdapter(
      { bucket: "arti-blobs", region: "us-east-1" },
      failingClient,
    );

    expect(await adapter.healthcheck()).toEqual({
      ok: false,
      driver: "s3",
      detail: "AccessDenied",
    });
  });
});

describe("createStorageAdapter", () => {
  it("defaults to LocalFsStorageAdapter with ./data/blobs", () => {
    const config = parseStorageConfig({});
    expect(config).toEqual({ driver: "local", rootDir: "./data/blobs" });

    const adapter = createStorageAdapter({});
    expect(adapter).toBeInstanceOf(LocalFsStorageAdapter);
    expect((adapter as LocalFsStorageAdapter).rootDir).toBe(path.resolve("./data/blobs"));
  });

  it("selects S3StorageAdapter when STORAGE_DRIVER=s3 is configured", () => {
    const mockClient: S3ClientLike = { send: vi.fn(async () => ({})) };
    const adapter = createStorageAdapter(
      {
        STORAGE_DRIVER: "s3",
        STORAGE_S3_BUCKET: "my-bucket",
        STORAGE_S3_REGION: "eu-west-1",
        STORAGE_S3_ENDPOINT: "http://localhost:9000",
        STORAGE_S3_FORCE_PATH_STYLE: "true",
        STORAGE_S3_PREFIX: "artifacts",
      },
      mockClient,
    );

    expect(adapter).toBeInstanceOf(S3StorageAdapter);
    expect((adapter as S3StorageAdapter).bucket).toBe("my-bucket");
    expect((adapter as S3StorageAdapter).prefix).toBe("artifacts");
  });

  it("rejects invalid S3 config missing bucket", () => {
    expect(() =>
      createStorageAdapter({
        STORAGE_DRIVER: "s3",
        STORAGE_S3_REGION: "us-east-1",
      }),
    ).toThrow(/STORAGE_S3_BUCKET/);
  });

  it("rejects unknown STORAGE_DRIVER values", () => {
    expect(() =>
      createStorageAdapter({
        STORAGE_DRIVER: "gcs",
      }),
    ).toThrow(/Invalid STORAGE_DRIVER/);
  });
});
