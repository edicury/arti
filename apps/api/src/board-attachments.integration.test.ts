import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blobs, createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import {
  type ApiError,
  BOARD_ATTACHMENT_MIME_TYPES,
  type BoardCard,
  type BoardCardAttachment,
  type BoardCardAttachmentUploadTicketResponse,
  type BoardCardDetailResponse,
  type BoardDetailResponse,
  type BoardSummary,
  type ListBoardCardAttachmentsResponse,
} from "@arti/shared";
import { blobKeyForSha256, computeSha256Hex, LocalFsStorageAdapter } from "@arti/storage";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "./app.js";
import { ATTACHMENT_UPLOAD_TICKET_PURPOSE } from "./auth/attachment-upload-ticket.js";
import { type ApiConfig, parseApiConfig } from "./config.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

const VALID_PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n");

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly storage: LocalFsStorageAdapter;
  readonly config: ApiConfig;
  readonly app: ReturnType<typeof createApp>;
}

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-board-attachments-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const baseConfig = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
  });
  const config: ApiConfig = { ...baseConfig, ...configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
  });

  return { dbClient, storageDir, storage, config, app };
}

function jsonRequest(
  path: string,
  init: {
    method?: string | undefined;
    body?: unknown;
    headers?: Record<string, string> | undefined;
  } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...init.headers,
  };
  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
  };
  if (init.body !== undefined) {
    requestInit.body = JSON.stringify(init.body);
  }
  return new Request(`http://localhost${path}`, requestInit);
}

function multipartUploadRequest(
  path: string,
  params: {
    bytes: Uint8Array;
    filename: string;
    mimeType?: string;
    idempotencyKeyHeader?: string;
    idempotencyKeyField?: string;
    headers?: Record<string, string>;
  },
): Request {
  const form = new FormData();
  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);
  const file = new File([copy], params.filename, {
    type: params.mimeType ?? "application/octet-stream",
  });
  form.append("file", file);
  if (params.idempotencyKeyField !== undefined) {
    form.append("idempotencyKey", params.idempotencyKeyField);
  }
  const headers: Record<string, string> = {
    ...params.headers,
  };
  if (params.idempotencyKeyHeader !== undefined) {
    headers["Idempotency-Key"] = params.idempotencyKeyHeader;
  }
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: form,
  });
}

async function createBoardAndCard(
  app: ReturnType<typeof createApp>,
  headers?: Record<string, string>,
): Promise<{ board: BoardSummary; card: BoardCard }> {
  const boardRes = await app.request(
    jsonRequest("/v1/boards", {
      method: "POST",
      headers,
      body: { title: "Attachment Test Board" },
    }),
  );
  expect(boardRes.status).toBe(201);
  const board = (await boardRes.json()) as BoardSummary;

  const cardRes = await app.request(
    jsonRequest(`/v1/boards/${board.id}/cards`, {
      method: "POST",
      headers,
      body: { title: "Investigate attachment flow", column: "ready", priority: "p1" },
    }),
  );
  expect(cardRes.status).toBe(201);
  const card = (await cardRes.json()) as BoardCard;
  expect(card.attachmentCount).toBe(0);

  return { board, card };
}

describe("Board Card Attachments REST API integration", () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });
  });

  it("uploads, lists, downloads, and deletes PNG, PDF, Markdown, and JSON with SHA-256 verification, security headers, attachmentCount, and audit events", async () => {
    const { board, card } = await createBoardAndCard(harness.app);

    // Claim card first so we can verify upload & delete do NOT alter card lease/status/column
    const claimRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/claim`, {
        method: "POST",
        body: { agentName: "worker-att-1", leaseSeconds: 900 },
      }),
    );
    expect(claimRes.status).toBe(200);
    const claimedCard = (await claimRes.json()) as BoardCard;

    const mdBytes = new TextEncoder().encode("# Repro Steps\n1. Click upload\n");
    const jsonBytes = new TextEncoder().encode(JSON.stringify({ traceId: "trc_123", ok: true }));

    // 1. Upload PNG, PDF, Markdown, JSON
    const uploadPngRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: VALID_PNG,
        filename: "screenshot.png",
        mimeType: "image/png",
      }),
    );
    expect(uploadPngRes.status).toBe(201);
    const pngAtt = (await uploadPngRes.json()) as BoardCardAttachment;
    expect(pngAtt.id).toMatch(/^att_/);
    expect(pngAtt.cardId).toBe(card.id);
    expect(pngAtt.filename).toBe("screenshot.png");
    expect(pngAtt.detectedMimeType).toBe("image/png");
    expect(pngAtt.sizeBytes).toBe(VALID_PNG.byteLength);
    expect(pngAtt.sha256).toBe(computeSha256Hex(VALID_PNG));

    const uploadPdfRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: VALID_PDF,
        filename: "spec.pdf",
        mimeType: "application/octet-stream", // Sniffed as application/pdf
      }),
    );
    expect(uploadPdfRes.status).toBe(201);
    const pdfAtt = (await uploadPdfRes.json()) as BoardCardAttachment;
    expect(pdfAtt.detectedMimeType).toBe("application/pdf");

    const uploadMdRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: mdBytes,
        filename: "repro.md",
        mimeType: "text/markdown",
      }),
    );
    expect(uploadMdRes.status).toBe(201);
    const mdAtt = (await uploadMdRes.json()) as BoardCardAttachment;
    expect(mdAtt.detectedMimeType).toBe("text/markdown");

    const uploadJsonRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: jsonBytes,
        filename: "trace.json",
        mimeType: "application/json",
      }),
    );
    expect(uploadJsonRes.status).toBe(201);
    const jsonAtt = (await uploadJsonRes.json()) as BoardCardAttachment;
    expect(jsonAtt.detectedMimeType).toBe("application/json");

    // 2. List with pagination (metadata only, stable order createdAt ASC, id ASC)
    const listPage1Res = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments?limit=2&offset=0`),
    );
    expect(listPage1Res.status).toBe(200);
    const listPage1 = (await listPage1Res.json()) as ListBoardCardAttachmentsResponse;
    expect(listPage1.total).toBe(4);
    expect(listPage1.limit).toBe(2);
    expect(listPage1.offset).toBe(0);
    expect(listPage1.attachments.map((a) => a.id)).toEqual([pngAtt.id, pdfAtt.id]);
    // Ensure no bytes/base64 fields leaked
    expect(Object.keys(listPage1.attachments[0] as Record<string, unknown>).sort()).toEqual([
      "cardId",
      "createdAt",
      "createdBy",
      "detectedMimeType",
      "filename",
      "id",
      "sha256",
      "sizeBytes",
    ]);

    const listPage2Res = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments?limit=2&offset=2`),
    );
    expect(listPage2Res.status).toBe(200);
    const listPage2 = (await listPage2Res.json()) as ListBoardCardAttachmentsResponse;
    expect(listPage2.attachments.map((a) => a.id)).toEqual([mdAtt.id, jsonAtt.id]);

    // 3. Download PNG and verify exact bytes + security headers
    const downloadRes = await harness.app.request(
      new Request(
        `http://localhost/v1/boards/${board.id}/cards/${card.id}/attachments/${pngAtt.id}/download`,
      ),
    );
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get("content-type")).toBe("image/png");
    expect(downloadRes.headers.get("content-disposition")).toContain("attachment;");
    expect(downloadRes.headers.get("content-disposition")).toContain('filename="screenshot.png"');
    expect(downloadRes.headers.get("cache-control")).toBe("private, no-store");
    expect(downloadRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(downloadRes.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    const downloadedBytes = new Uint8Array(await downloadRes.arrayBuffer());
    expect(computeSha256Hex(downloadedBytes)).toBe(pngAtt.sha256);
    expect(downloadedBytes).toEqual(VALID_PNG);

    // 4. Verify attachmentCount on getBoard and getCard
    const boardDetailRes = await harness.app.request(jsonRequest(`/v1/boards/${board.id}`));
    expect(boardDetailRes.status).toBe(200);
    const boardDetail = (await boardDetailRes.json()) as BoardDetailResponse;
    const boardCard = boardDetail.cards.find((c) => c.id === card.id);
    expect(boardCard?.attachmentCount).toBe(4);

    // 5. Delete one attachment -> 204, repeated delete -> 404, download deleted -> 404
    const delRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments/${mdAtt.id}`, {
        method: "DELETE",
      }),
    );
    expect(delRes.status).toBe(204);

    const repeatDelRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments/${mdAtt.id}`, {
        method: "DELETE",
      }),
    );
    expect(repeatDelRes.status).toBe(404);

    const downloadDeletedRes = await harness.app.request(
      new Request(
        `http://localhost/v1/boards/${board.id}/cards/${card.id}/attachments/${mdAtt.id}/download`,
      ),
    );
    expect(downloadDeletedRes.status).toBe(404);

    // 6. Card detail reflects updated attachmentCount (3), unchanged lease/column/status, and audit events
    const cardDetailRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}`),
    );
    expect(cardDetailRes.status).toBe(200);
    const cardDetail = (await cardDetailRes.json()) as BoardCardDetailResponse;
    expect(cardDetail.card.attachmentCount).toBe(3);
    expect(cardDetail.card.column).toBe(claimedCard.column);
    expect(cardDetail.card.claimedBy).toBe(claimedCard.claimedBy);
    expect(cardDetail.card.leaseExpiresAt).toBe(claimedCard.leaseExpiresAt);
    expect(cardDetail.card.agentStatus).toBe(claimedCard.agentStatus);

    const eventKinds = cardDetail.events.map((e) => e.kind);
    expect(eventKinds.filter((k) => k === "attachment_added")).toHaveLength(4);
    expect(eventKinds.filter((k) => k === "attachment_removed")).toHaveLength(1);
  });

  it("supports idempotent replay (200), conflict on different bytes (409), and coexisting same-filename uploads", async () => {
    const { board, card } = await createBoardAndCard(harness.app);
    const textA = new TextEncoder().encode("version A");
    const textB = new TextEncoder().encode("version B");

    // Upload with Idempotency-Key header
    const firstRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: textA,
        filename: "notes.txt",
        mimeType: "text/plain",
        idempotencyKeyHeader: "idem-key-1",
      }),
    );
    expect(firstRes.status).toBe(201);
    const first = (await firstRes.json()) as BoardCardAttachment;

    // Replay with same key & same bytes (different multipart boundary) -> 200 + same attachment
    const replayRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: textA,
        filename: "notes.txt",
        mimeType: "text/plain",
        idempotencyKeyHeader: "idem-key-1",
      }),
    );
    expect(replayRes.status).toBe(200);
    expect(replayRes.headers.get("idempotency-replayed")).toBe("true");
    const replayed = (await replayRes.json()) as BoardCardAttachment;
    expect(replayed.id).toBe(first.id);

    // Same key via form field + DIFFERENT bytes -> 409 Conflict
    const conflictRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: textB,
        filename: "notes.txt",
        mimeType: "text/plain",
        idempotencyKeyField: "idem-key-1",
      }),
    );
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as ApiError;
    expect(conflictBody.error.code).toBe("CONFLICT");

    // Two uploads with the SAME filename and NO idempotency key coexist as distinct attachments
    const secondSameNameRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: textB,
        filename: "notes.txt",
        mimeType: "text/plain",
      }),
    );
    expect(secondSameNameRes.status).toBe(201);
    const second = (await secondSameNameRes.json()) as BoardCardAttachment;
    expect(second.id).not.toBe(first.id);
    expect(second.filename).toBe("notes.txt");

    const listRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`),
    );
    const list = (await listRes.json()) as ListBoardCardAttachmentsResponse;
    expect(list.total).toBe(2);

    // Verify no duplicate attachment_added event was written on replay
    const detailRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}`),
    );
    const detail = (await detailRes.json()) as BoardCardDetailResponse;
    expect(detail.events.filter((e) => e.kind === "attachment_added")).toHaveLength(2);
  });

  it("enforces file size, max count, and total card bytes quotas including concurrent uploads", async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });

    // Configure tight quotas for fast deterministic testing
    harness = await createTestHarness({
      maxBoardAttachmentBytes: 256,
      maxBoardAttachmentsPerCard: 3,
      maxBoardCardAttachmentsTotalBytes: 400,
    });

    const { board, card } = await createBoardAndCard(harness.app);

    // 1. Oversized single file (> 256 bytes) -> 413 and NOT persisted to storage
    const oversizedBytes = new TextEncoder().encode("x".repeat(300));
    const oversizedSha = computeSha256Hex(oversizedBytes);
    const oversizedRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: oversizedBytes,
        filename: "big.txt",
        mimeType: "text/plain",
      }),
    );
    expect(oversizedRes.status).toBe(413);
    expect((await harness.storage.headBlob(oversizedSha)).exists).toBe(false);

    // 2. Concurrent uploads racing against maxBoardCardAttachmentsTotalBytes (400)
    // Each file is 180 bytes: at most 2 can succeed (360 <= 400), the 3rd (540 > 400) must get 413
    const [r1, r2, r3] = await Promise.all([
      harness.app.request(
        multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
          bytes: new TextEncoder().encode("a".repeat(180)),
          filename: "chunk1.txt",
          mimeType: "text/plain",
        }),
      ),
      harness.app.request(
        multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
          bytes: new TextEncoder().encode("b".repeat(180)),
          filename: "chunk2.txt",
          mimeType: "text/plain",
        }),
      ),
      harness.app.request(
        multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
          bytes: new TextEncoder().encode("c".repeat(180)),
          filename: "chunk3.txt",
          mimeType: "text/plain",
        }),
      ),
    ]);

    const statuses = [r1.status, r2.status, r3.status].sort();
    expect(statuses).toEqual([201, 201, 413]);

    // 3. One more small 20-byte file succeeds (3rd attachment, total 380 <= 400)
    const small3Res = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: new TextEncoder().encode("small-3".padEnd(20, ".")),
        filename: "small3.txt",
        mimeType: "text/plain",
      }),
    );
    expect(small3Res.status).toBe(201);

    // 4. 4th attachment exceeds maxBoardAttachmentsPerCard (3) even though bytes fit (385 <= 400) -> 413
    const fourthRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: new TextEncoder().encode("tiny!"),
        filename: "fourth.txt",
        mimeType: "text/plain",
      }),
    );
    expect(fourthRes.status).toBe(413);
  });

  it("rejects spoofed MIME types, SVG/HTML, and bad filenames before persisting blobs", async () => {
    const { board, card } = await createBoardAndCard(harness.app);

    const htmlBytes = new TextEncoder().encode(
      "<html><body><script>alert(1)</script></body></html>",
    );
    const htmlSha = computeSha256Hex(htmlBytes);

    // HTML masquerading as PNG -> 415
    const spoofedPngRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: htmlBytes,
        filename: "fake.png",
        mimeType: "image/png",
      }),
    );
    expect(spoofedPngRes.status).toBe(415);
    expect((await harness.storage.headBlob(htmlSha)).exists).toBe(false);

    // SVG masquerading as text/plain -> 415
    const svgBytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const svgRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: svgBytes,
        filename: "diagram.txt",
        mimeType: "text/plain",
      }),
    );
    expect(svgRes.status).toBe(415);

    // Path traversal filename -> 400
    const badNameRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: VALID_PNG,
        filename: "../../escape.png",
        mimeType: "image/png",
      }),
    );
    expect(badNameRes.status).toBe(400);
    expect((await harness.storage.headBlob(computeSha256Hex(VALID_PNG))).exists).toBe(false);
  });

  it("fails download visibly with 500 when stored blob is corrupted or truncated on disk", async () => {
    const { board, card } = await createBoardAndCard(harness.app);

    const uploadRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
        bytes: VALID_PNG,
        filename: "intact.png",
        mimeType: "image/png",
      }),
    );
    expect(uploadRes.status).toBe(201);
    const att = (await uploadRes.json()) as BoardCardAttachment;

    // Corrupt the underlying blob file directly on disk (truncate it)
    const blobPath = join(harness.storageDir, blobKeyForSha256(att.sha256));
    await writeFile(blobPath, VALID_PNG.slice(0, 8));

    const downloadRes = await harness.app.request(
      new Request(
        `http://localhost/v1/boards/${board.id}/cards/${card.id}/attachments/${att.id}/download`,
      ),
    );
    expect(downloadRes.status).toBe(500);
    const errBody = (await downloadRes.json()) as ApiError;
    expect(errBody.error.code).toBe("INTERNAL_ERROR");
  });

  it("preserves underlying blob when deleting one attachment while another attachment still references it", async () => {
    const { board, card } = await createBoardAndCard(harness.app);

    // Upload the same PNG twice (different attachment rows, shared content-addressed blob)
    const att1 = (await (
      await harness.app.request(
        multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
          bytes: VALID_PNG,
          filename: "copy-1.png",
          mimeType: "image/png",
        }),
      )
    ).json()) as BoardCardAttachment;

    const att2 = (await (
      await harness.app.request(
        multipartUploadRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments`, {
          bytes: VALID_PNG,
          filename: "copy-2.png",
          mimeType: "image/png",
        }),
      )
    ).json()) as BoardCardAttachment;

    expect(att1.sha256).toBe(att2.sha256);

    // Delete att1 -> blob row and storage file must remain intact for att2
    const delRes = await harness.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${card.id}/attachments/${att1.id}`, {
        method: "DELETE",
      }),
    );
    expect(delRes.status).toBe(204);

    const blobRows = await harness.dbClient.db
      .select()
      .from(blobs)
      .where(eq(blobs.sha256, att1.sha256));
    expect(blobRows).toHaveLength(1);
    expect((await harness.storage.headBlob(att1.sha256)).exists).toBe(true);

    // att2 still downloads cleanly with exact bytes
    const downloadAtt2 = await harness.app.request(
      new Request(
        `http://localhost/v1/boards/${board.id}/cards/${card.id}/attachments/${att2.id}/download`,
      ),
    );
    expect(downloadAtt2.status).toBe(200);
    expect(new Uint8Array(await downloadAtt2.arrayBuffer())).toEqual(VALID_PNG);
  });

  it("enforces strict cross-workspace, wrong-board, and wrong-card isolation (404)", async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });

    harness = await createTestHarness({
      authMode: "multi-user",
      allowRegistration: true,
    });

    // Register two separate users in separate workspaces
    const registerUser = async (email: string, name: string): Promise<string> => {
      const res = await harness.app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email, password: "Password123!", name },
        }),
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { accessToken: string };
      return body.accessToken;
    };

    const tokenA = await registerUser("alice@example.com", "Alice");
    const tokenB = await registerUser("bob@example.com", "Bob");
    const authA = { Authorization: `Bearer ${tokenA}` };
    const authB = { Authorization: `Bearer ${tokenB}` };

    const { board: boardA, card: cardA } = await createBoardAndCard(harness.app, authA);
    const { board: boardA2, card: cardA2 } = await createBoardAndCard(harness.app, authA);

    // Upload attachment on boardA / cardA
    const uploadRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments`, {
        bytes: VALID_PNG,
        filename: "private.png",
        mimeType: "image/png",
        headers: authA,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const att = (await uploadRes.json()) as BoardCardAttachment;

    // Cross-workspace (Bob accessing Alice's board/card/attachment) -> 404 on all endpoints
    expect(
      (
        await harness.app.request(
          jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments`, { headers: authB }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await harness.app.request(
          new Request(
            `http://localhost/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/${att.id}/download`,
            { headers: authB },
          ),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await harness.app.request(
          jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/${att.id}`, {
            method: "DELETE",
            headers: authB,
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await harness.app.request(
          multipartUploadRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments`, {
            bytes: VALID_PNG,
            filename: "intrude.png",
            mimeType: "image/png",
            headers: authB,
          }),
        )
      ).status,
    ).toBe(404);

    // Wrong-board / wrong-card within same workspace -> 404
    expect(
      (
        await harness.app.request(
          new Request(
            `http://localhost/v1/boards/${boardA2.id}/cards/${cardA.id}/attachments/${att.id}/download`,
            { headers: authA },
          ),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await harness.app.request(
          new Request(
            `http://localhost/v1/boards/${boardA.id}/cards/${cardA2.id}/attachments/${att.id}/download`,
            { headers: authA },
          ),
        )
      ).status,
    ).toBe(404);
  });

  it("mints single-use upload tickets and supports direct unauthenticated multipart uploads with strict enforcement", async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });

    harness = await createTestHarness({
      authMode: "multi-user",
      allowRegistration: true,
      apiOrigin: "https://api.example.test",
      maxBoardAttachmentBytes: 4096,
    });

    const registerUser = async (email: string, name: string): Promise<string> => {
      const res = await harness.app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email, password: "Password123!", name },
        }),
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { accessToken: string };
      return body.accessToken;
    };

    const tokenA = await registerUser("ticket-alice@example.com", "Alice");
    const tokenB = await registerUser("ticket-bob@example.com", "Bob");
    const authA = { Authorization: `Bearer ${tokenA}` };
    const authB = { Authorization: `Bearer ${tokenB}` };

    const { board: boardA, card: cardA } = await createBoardAndCard(harness.app, authA);
    const { board: boardA2, card: cardA2 } = await createBoardAndCard(harness.app, authA);

    // 1. Cross-workspace mint attempt -> 404
    const crossWorkspaceMintRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload-ticket`, {
        method: "POST",
        headers: authB,
        body: {},
      }),
    );
    expect(crossWorkspaceMintRes.status).toBe(404);

    // 2. Mint upload ticket for cardA -> 201 + Cache-Control: no-store
    const mintRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload-ticket`, {
        method: "POST",
        headers: authA,
        body: { ttlSeconds: 90, maxBytes: 1024 },
      }),
    );
    expect(mintRes.status).toBe(201);
    expect(mintRes.headers.get("cache-control")).toBe("no-store");
    const ticketBody = (await mintRes.json()) as BoardCardAttachmentUploadTicketResponse;
    expect(ticketBody.ticket.split(".")).toHaveLength(3);
    expect(ticketBody.boardId).toBe(boardA.id);
    expect(ticketBody.cardId).toBe(cardA.id);
    expect(ticketBody.maxBytes).toBe(1024);
    expect(ticketBody.allowedMimeTypes).toEqual([...BOARD_ATTACHMENT_MIME_TYPES]);
    expect(Date.parse(ticketBody.expiresAt)).toBeGreaterThan(Date.now());
    expect(ticketBody.uploadUrl).toBe(
      `https://api.example.test/v1/boards/${encodeURIComponent(boardA.id)}/cards/${encodeURIComponent(cardA.id)}/attachments/upload?ticket=${encodeURIComponent(ticketBody.ticket)}`,
    );

    const parsedUploadUrl = new URL(ticketBody.uploadUrl);
    const uploadPathWithQuery = `${parsedUploadUrl.pathname}${parsedUploadUrl.search}`;

    // 3. Wrong boardId / wrong cardId with valid ticket -> 403
    const wrongBoardRes = await harness.app.request(
      multipartUploadRequest(
        `/v1/boards/${boardA2.id}/cards/${cardA.id}/attachments/upload?ticket=${encodeURIComponent(ticketBody.ticket)}`,
        {
          bytes: VALID_PNG,
          filename: "wrong-board.png",
          mimeType: "image/png",
        },
      ),
    );
    expect(wrongBoardRes.status).toBe(403);

    const wrongCardRes = await harness.app.request(
      multipartUploadRequest(
        `/v1/boards/${boardA.id}/cards/${cardA2.id}/attachments/upload?ticket=${encodeURIComponent(ticketBody.ticket)}`,
        {
          bytes: VALID_PNG,
          filename: "wrong-card.png",
          mimeType: "image/png",
        },
      ),
    );
    expect(wrongCardRes.status).toBe(403);

    // 4. Spoofed MIME (415) and oversized payload (> ticket maxBytes 1024 -> 413) rejected via ticket upload
    const htmlBytes = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const spoofedRes = await harness.app.request(
      multipartUploadRequest(uploadPathWithQuery, {
        bytes: htmlBytes,
        filename: "spoof.png",
        mimeType: "image/png",
      }),
    );
    expect(spoofedRes.status).toBe(415);

    const oversizedBytes = new TextEncoder().encode("a".repeat(1200));
    const oversizedRes = await harness.app.request(
      multipartUploadRequest(uploadPathWithQuery, {
        bytes: oversizedBytes,
        filename: "too-big.txt",
        mimeType: "text/plain",
      }),
    );
    expect(oversizedRes.status).toBe(413);

    // 5. Direct multipart upload to uploadUrl WITHOUT Authorization header -> 201
    const uploadRes = await harness.app.request(
      multipartUploadRequest(uploadPathWithQuery, {
        bytes: VALID_PNG,
        filename: "direct-upload.png",
        mimeType: "image/png",
      }),
    );
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.headers.get("cache-control")).toBe("no-store");
    const uploadPayload = (await uploadRes.json()) as { attachment: BoardCardAttachment };
    expect(uploadPayload.attachment.id).toMatch(/^att_/);
    expect(uploadPayload.attachment.cardId).toBe(cardA.id);
    expect(uploadPayload.attachment.filename).toBe("direct-upload.png");
    expect(uploadPayload.attachment.detectedMimeType).toBe("image/png");
    expect(uploadPayload.attachment.sizeBytes).toBe(VALID_PNG.byteLength);
    expect(uploadPayload.attachment.sha256).toBe(computeSha256Hex(VALID_PNG));

    // Verify card attachmentCount incremented & attachment_added event recorded
    const cardDetailRes = await harness.app.request(
      jsonRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}`, { headers: authA }),
    );
    expect(cardDetailRes.status).toBe(200);
    const cardDetail = (await cardDetailRes.json()) as BoardCardDetailResponse;
    expect(cardDetail.card.attachmentCount).toBe(1);
    expect(cardDetail.events.filter((e) => e.kind === "attachment_added")).toHaveLength(1);

    // 6. Single-use replay rejection -> 401 on second use of same ticket
    const replayRes = await harness.app.request(
      multipartUploadRequest(uploadPathWithQuery, {
        bytes: VALID_PNG,
        filename: "replay.png",
        mimeType: "image/png",
      }),
    );
    expect(replayRes.status).toBe(401);

    // 7. Missing / tampered / expired ticket -> 401
    const missingTicketRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload`, {
        bytes: VALID_PNG,
        filename: "no-ticket.png",
        mimeType: "image/png",
      }),
    );
    expect(missingTicketRes.status).toBe(401);

    const tamperedTicketRes = await harness.app.request(
      multipartUploadRequest(
        `/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload?ticket=${encodeURIComponent(`${ticketBody.ticket.slice(0, -4)}XXXX`)}`,
        {
          bytes: VALID_PNG,
          filename: "tampered.png",
          mimeType: "image/png",
        },
      ),
    );
    expect(tamperedTicketRes.status).toBe(401);

    const nowSec = Math.floor(Date.now() / 1000);
    const expiredTicket = await new SignJWT({
      purpose: ATTACHMENT_UPLOAD_TICKET_PURPOSE,
      workspaceId: boardA.workspaceId,
      boardId: boardA.id,
      cardId: cardA.id,
      actorId: "expired-actor",
      maxBytes: 1024,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setJti("expired-integration-jti")
      .setIssuedAt(nowSec - 120)
      .setExpirationTime(nowSec - 5)
      .sign(new TextEncoder().encode(harness.config.jwtSecret));

    const expiredTicketRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload`, {
        bytes: VALID_PNG,
        filename: "expired.png",
        mimeType: "image/png",
        headers: { "X-Upload-Ticket": expiredTicket },
      }),
    );
    expect(expiredTicketRes.status).toBe(401);

    // 8. X-Upload-Ticket header also works for a freshly minted ticket (empty body uses defaults)
    const mint2Res = await harness.app.request(
      new Request(
        `http://localhost/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload-ticket`,
        {
          method: "POST",
          headers: authA,
        },
      ),
    );
    expect(mint2Res.status).toBe(201);
    const ticket2 = (await mint2Res.json()) as BoardCardAttachmentUploadTicketResponse;
    expect(ticket2.maxBytes).toBe(4096);

    const headerUploadRes = await harness.app.request(
      multipartUploadRequest(`/v1/boards/${boardA.id}/cards/${cardA.id}/attachments/upload`, {
        bytes: VALID_PDF,
        filename: "via-header.pdf",
        mimeType: "application/pdf",
        headers: { "X-Upload-Ticket": ticket2.ticket },
      }),
    );
    expect(headerUploadRes.status).toBe(201);
    const headerUploadPayload = (await headerUploadRes.json()) as {
      attachment: BoardCardAttachment;
    };
    expect(headerUploadPayload.attachment.detectedMimeType).toBe("application/pdf");
  });
});
