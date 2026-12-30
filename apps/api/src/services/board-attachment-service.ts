import {
  type ArtiDb,
  type BoardCardAttachmentRow,
  blobs,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
} from "@arti/db";
import {
  type BoardCardAttachment,
  type CardActorType,
  createAttachmentId,
  createBoardCardEventId,
  type ListBoardCardAttachmentsResponse,
} from "@arti/shared";
import { computeSha256Hex, type StorageAdapter, StorageIntegrityError } from "@arti/storage";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { ApiConfig } from "../config.js";
import { conflict, internalError, notFound, payloadTooLarge, validationError } from "../errors.js";
import {
  detectAndValidateAttachmentMimeType,
  sanitizeAttachmentFilename,
} from "./board-attachment-validation.js";

const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

export interface BoardAttachmentServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly config: ApiConfig;
}

export interface UploadBoardAttachmentParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly createdBy: string;
  readonly actorType: CardActorType;
  readonly rawFilename: string;
  readonly declaredMimeType?: string | null | undefined;
  readonly bytes: Uint8Array;
  readonly clientIdempotencyKey?: string | null | undefined;
  readonly maxBytes?: number | undefined;
}

export interface UploadBoardAttachmentResult {
  readonly attachment: BoardCardAttachment;
  readonly replayed: boolean;
}

export interface ListBoardAttachmentsParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

export interface DownloadBoardAttachmentParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly attachmentId: string;
}

export interface DownloadBoardAttachmentResult {
  readonly attachment: BoardCardAttachment;
  readonly bytes: Uint8Array;
}

export interface DeleteBoardAttachmentParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly attachmentId: string;
  readonly deletedBy: string;
  readonly actorType: CardActorType;
}

export function mapBoardCardAttachmentRow(row: BoardCardAttachmentRow): BoardCardAttachment {
  return {
    id: row.id,
    cardId: row.cardId,
    filename: row.filename,
    detectedMimeType: row.detectedMimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.blobSha256.trim(),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizeIdempotencyKey(raw?: string | null): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw validationError(
      `Idempotency key exceeds maximum length of ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    );
  }
  return trimmed;
}

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

export class BoardAttachmentService {
  private readonly db: ArtiDb;
  private readonly storage: StorageAdapter;
  private readonly maxAttachmentBytes: number;
  private readonly maxAttachmentsPerCard: number;
  private readonly maxCardTotalBytes: number;

  constructor(deps: BoardAttachmentServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.maxAttachmentBytes = deps.config.maxBoardAttachmentBytes;
    this.maxAttachmentsPerCard = deps.config.maxBoardAttachmentsPerCard;
    this.maxCardTotalBytes = deps.config.maxBoardCardAttachmentsTotalBytes;
  }

  getMaxAttachmentBytes(): number {
    return this.maxAttachmentBytes;
  }

  async assertCardAccess(workspaceId: string, boardId: string, cardId: string): Promise<void> {
    const rows = await this.db
      .select({ cardId: boardCards.id })
      .from(boardCards)
      .innerJoin(boards, eq(boardCards.boardId, boards.id))
      .where(
        and(
          eq(boards.id, boardId),
          eq(boards.workspaceId, workspaceId),
          isNull(boards.deletedAt),
          eq(boardCards.id, cardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .limit(1);

    if (rows[0] === undefined) {
      throw notFound(`Card "${cardId}" not found on board "${boardId}"`);
    }
  }

  async uploadAttachment(
    params: UploadBoardAttachmentParams,
  ): Promise<UploadBoardAttachmentResult> {
    const filename = sanitizeAttachmentFilename(params.rawFilename);
    const idempotencyKey = normalizeIdempotencyKey(params.clientIdempotencyKey);

    const effectiveMaxBytes =
      params.maxBytes !== undefined
        ? Math.min(params.maxBytes, this.maxAttachmentBytes)
        : this.maxAttachmentBytes;

    if (params.bytes.byteLength > effectiveMaxBytes) {
      throw payloadTooLarge(
        `Attachment size (${params.bytes.byteLength} bytes) exceeds maximum of ${effectiveMaxBytes} bytes`,
        {
          sizeBytes: params.bytes.byteLength,
          maxAttachmentBytes: effectiveMaxBytes,
        },
      );
    }

    const detectedMimeType = detectAndValidateAttachmentMimeType(
      params.bytes,
      filename,
      params.declaredMimeType,
    );

    // Verify workspace -> board -> card ownership before touching storage or DB
    await this.assertCardAccess(params.workspaceId, params.boardId, params.cardId);

    const sha256 = computeSha256Hex(params.bytes);

    // Fast-path idempotency check before persisting bytes to storage
    if (idempotencyKey !== null) {
      const existingRows = await this.db
        .select()
        .from(boardCardAttachments)
        .where(
          and(
            eq(boardCardAttachments.cardId, params.cardId),
            eq(boardCardAttachments.clientIdempotencyKey, idempotencyKey),
            isNull(boardCardAttachments.deletedAt),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (existing !== undefined) {
        if (existing.blobSha256.trim() === sha256) {
          return {
            attachment: mapBoardCardAttachmentRow(existing),
            replayed: true,
          };
        }
        throw conflict("Idempotency key was already used with different attachment content", {
          idempotencyKey,
        });
      }
    }

    // Pre-check quotas before writing blob bytes to storage
    const [preQuota] = await this.db
      .select({
        activeCount: sql<number>`count(*)::int`,
        activeTotalBytes: sql<number>`coalesce(sum(${boardCardAttachments.sizeBytes}), 0)::bigint`,
      })
      .from(boardCardAttachments)
      .where(
        and(eq(boardCardAttachments.cardId, params.cardId), isNull(boardCardAttachments.deletedAt)),
      );

    const preCount = Number(preQuota?.activeCount ?? 0);
    const preTotalBytes = Number(preQuota?.activeTotalBytes ?? 0);

    if (preCount >= this.maxAttachmentsPerCard) {
      throw payloadTooLarge(
        `Card exceeds maximum of ${this.maxAttachmentsPerCard} active attachments`,
        {
          activeCount: preCount,
          maxAttachmentsPerCard: this.maxAttachmentsPerCard,
        },
      );
    }

    if (preTotalBytes + params.bytes.byteLength > this.maxCardTotalBytes) {
      throw payloadTooLarge(
        `Card attachment total (${preTotalBytes + params.bytes.byteLength} bytes) exceeds maximum of ${this.maxCardTotalBytes} bytes`,
        {
          activeTotalBytes: preTotalBytes,
          incomingBytes: params.bytes.byteLength,
          maxCardTotalBytes: this.maxCardTotalBytes,
        },
      );
    }

    // Atomic commit invariant: persist immutable content-addressed bytes before DB transaction
    const putResult = await this.storage.putBlob(params.bytes, detectedMimeType);
    if (putResult.sha256 !== sha256 || putResult.sizeBytes !== params.bytes.byteLength) {
      throw internalError("Stored blob digest or size mismatch");
    }

    try {
      return await this.db.transaction(async (tx) => {
        // Lock the parent card row to serialize concurrent quota checks & idempotent uploads
        const lockedCards = await tx
          .select({ id: boardCards.id })
          .from(boardCards)
          .innerJoin(boards, eq(boardCards.boardId, boards.id))
          .where(
            and(
              eq(boardCards.id, params.cardId),
              eq(boardCards.boardId, params.boardId),
              isNull(boardCards.deletedAt),
              eq(boards.workspaceId, params.workspaceId),
              isNull(boards.deletedAt),
            ),
          )
          .for("update", { of: boardCards });

        if (lockedCards.length === 0) {
          throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
        }

        if (idempotencyKey !== null) {
          const existingRows = await tx
            .select()
            .from(boardCardAttachments)
            .where(
              and(
                eq(boardCardAttachments.cardId, params.cardId),
                eq(boardCardAttachments.clientIdempotencyKey, idempotencyKey),
                isNull(boardCardAttachments.deletedAt),
              ),
            )
            .limit(1);

          const existing = existingRows[0];
          if (existing !== undefined) {
            if (existing.blobSha256.trim() === sha256) {
              return {
                attachment: mapBoardCardAttachmentRow(existing),
                replayed: true,
              };
            }
            throw conflict("Idempotency key was already used with different attachment content", {
              idempotencyKey,
            });
          }
        }

        const [quotaRow] = await tx
          .select({
            activeCount: sql<number>`count(*)::int`,
            activeTotalBytes: sql<number>`coalesce(sum(${boardCardAttachments.sizeBytes}), 0)::bigint`,
          })
          .from(boardCardAttachments)
          .where(
            and(
              eq(boardCardAttachments.cardId, params.cardId),
              isNull(boardCardAttachments.deletedAt),
            ),
          );

        const activeCount = Number(quotaRow?.activeCount ?? 0);
        const activeTotalBytes = Number(quotaRow?.activeTotalBytes ?? 0);

        if (activeCount >= this.maxAttachmentsPerCard) {
          throw payloadTooLarge(
            `Card exceeds maximum of ${this.maxAttachmentsPerCard} active attachments`,
            {
              activeCount,
              maxAttachmentsPerCard: this.maxAttachmentsPerCard,
            },
          );
        }

        if (activeTotalBytes + params.bytes.byteLength > this.maxCardTotalBytes) {
          throw payloadTooLarge(
            `Card attachment total (${activeTotalBytes + params.bytes.byteLength} bytes) exceeds maximum of ${this.maxCardTotalBytes} bytes`,
            {
              activeTotalBytes,
              incomingBytes: params.bytes.byteLength,
              maxCardTotalBytes: this.maxCardTotalBytes,
            },
          );
        }

        await tx
          .insert(blobs)
          .values({
            sha256,
            sizeBytes: params.bytes.byteLength,
            contentType: detectedMimeType,
          })
          .onConflictDoNothing();

        const attachmentId = createAttachmentId();
        const now = new Date();
        const createdBy = params.createdBy.trim().slice(0, 120) || "human";

        const [inserted] = await tx
          .insert(boardCardAttachments)
          .values({
            id: attachmentId,
            cardId: params.cardId,
            blobSha256: sha256,
            filename,
            detectedMimeType,
            sizeBytes: params.bytes.byteLength,
            createdBy,
            createdAt: now,
            clientIdempotencyKey: idempotencyKey,
          })
          .returning();

        if (inserted === undefined) {
          throw new Error("Failed to insert board card attachment");
        }

        await tx.insert(boardCardEvents).values({
          id: createBoardCardEventId(),
          cardId: params.cardId,
          actorType: params.actorType,
          actorName: createdBy,
          kind: "attachment_added",
          body: `Added attachment "${filename}" (${detectedMimeType}, ${params.bytes.byteLength} bytes, id=${attachmentId})`,
          createdAt: now,
        });

        await tx.update(boardCards).set({ updatedAt: now }).where(eq(boardCards.id, params.cardId));

        await tx.update(boards).set({ updatedAt: now }).where(eq(boards.id, params.boardId));

        return {
          attachment: mapBoardCardAttachmentRow(inserted),
          replayed: false,
        };
      });
    } catch (err) {
      // Handle race on partial unique index for clientIdempotencyKey if lock didn't prevent it
      if (idempotencyKey !== null && isUniqueConstraintError(err)) {
        const existingRows = await this.db
          .select()
          .from(boardCardAttachments)
          .where(
            and(
              eq(boardCardAttachments.cardId, params.cardId),
              eq(boardCardAttachments.clientIdempotencyKey, idempotencyKey),
              isNull(boardCardAttachments.deletedAt),
            ),
          )
          .limit(1);

        const existing = existingRows[0];
        if (existing !== undefined) {
          if (existing.blobSha256.trim() === sha256) {
            return {
              attachment: mapBoardCardAttachmentRow(existing),
              replayed: true,
            };
          }
          throw conflict("Idempotency key was already used with different attachment content", {
            idempotencyKey,
          });
        }
      }
      throw err;
    }
  }

  async listAttachments(
    params: ListBoardAttachmentsParams,
  ): Promise<ListBoardCardAttachmentsResponse> {
    await this.assertCardAccess(params.workspaceId, params.boardId, params.cardId);

    const limit = params.limit ?? 50;
    const offset = params.offset ?? 0;

    const [rows, countRows] = await Promise.all([
      this.db
        .select()
        .from(boardCardAttachments)
        .where(
          and(
            eq(boardCardAttachments.cardId, params.cardId),
            isNull(boardCardAttachments.deletedAt),
          ),
        )
        .orderBy(asc(boardCardAttachments.createdAt), asc(boardCardAttachments.id))
        .limit(limit)
        .offset(offset),
      this.db
        .select({
          total: sql<number>`count(*)::int`,
        })
        .from(boardCardAttachments)
        .where(
          and(
            eq(boardCardAttachments.cardId, params.cardId),
            isNull(boardCardAttachments.deletedAt),
          ),
        ),
    ]);

    return {
      attachments: rows.map(mapBoardCardAttachmentRow),
      total: Number(countRows[0]?.total ?? 0),
      limit,
      offset,
    };
  }

  async downloadAttachment(
    params: DownloadBoardAttachmentParams,
  ): Promise<DownloadBoardAttachmentResult> {
    const rows = await this.db
      .select({
        attachment: boardCardAttachments,
      })
      .from(boardCardAttachments)
      .innerJoin(boardCards, eq(boardCardAttachments.cardId, boardCards.id))
      .innerJoin(boards, eq(boardCards.boardId, boards.id))
      .where(
        and(
          eq(boardCardAttachments.id, params.attachmentId),
          eq(boardCardAttachments.cardId, params.cardId),
          isNull(boardCardAttachments.deletedAt),
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
          eq(boards.id, params.boardId),
          eq(boards.workspaceId, params.workspaceId),
          isNull(boards.deletedAt),
        ),
      )
      .limit(1);

    const row = rows[0]?.attachment;
    if (row === undefined) {
      throw notFound(`Attachment "${params.attachmentId}" not found on card "${params.cardId}"`);
    }

    const expectedSha256 = row.blobSha256.trim();
    let bytes: Uint8Array | null;
    try {
      bytes = await this.storage.getBlob(expectedSha256, { verify: true });
    } catch (err) {
      if (err instanceof StorageIntegrityError) {
        throw internalError("Attachment blob integrity verification failed", {
          attachmentId: row.id,
        });
      }
      throw err;
    }

    if (bytes === null) {
      throw internalError("Attachment blob is missing from storage", {
        attachmentId: row.id,
      });
    }

    if (bytes.byteLength !== row.sizeBytes) {
      throw internalError("Attachment blob size does not match recorded metadata", {
        attachmentId: row.id,
        expectedSizeBytes: row.sizeBytes,
        actualSizeBytes: bytes.byteLength,
      });
    }

    const actualSha256 = computeSha256Hex(bytes);
    if (actualSha256 !== expectedSha256) {
      throw internalError("Attachment blob SHA-256 digest mismatch", {
        attachmentId: row.id,
      });
    }

    return {
      attachment: mapBoardCardAttachmentRow(row),
      bytes,
    };
  }

  async deleteAttachment(params: DeleteBoardAttachmentParams): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          attachment: boardCardAttachments,
        })
        .from(boardCardAttachments)
        .innerJoin(boardCards, eq(boardCardAttachments.cardId, boardCards.id))
        .innerJoin(boards, eq(boardCards.boardId, boards.id))
        .where(
          and(
            eq(boardCardAttachments.id, params.attachmentId),
            eq(boardCardAttachments.cardId, params.cardId),
            isNull(boardCardAttachments.deletedAt),
            eq(boardCards.id, params.cardId),
            eq(boardCards.boardId, params.boardId),
            isNull(boardCards.deletedAt),
            eq(boards.id, params.boardId),
            eq(boards.workspaceId, params.workspaceId),
            isNull(boards.deletedAt),
          ),
        )
        .limit(1);

      const row = rows[0]?.attachment;
      if (row === undefined) {
        throw notFound(`Attachment "${params.attachmentId}" not found on card "${params.cardId}"`);
      }

      const now = new Date();
      const deletedBy = params.deletedBy.trim().slice(0, 120) || "human";

      // Soft-delete attachment metadata only; never purge content-addressed blobs here.
      await tx
        .update(boardCardAttachments)
        .set({ deletedAt: now })
        .where(
          and(
            eq(boardCardAttachments.id, row.id),
            eq(boardCardAttachments.cardId, params.cardId),
            isNull(boardCardAttachments.deletedAt),
          ),
        );

      await tx.insert(boardCardEvents).values({
        id: createBoardCardEventId(),
        cardId: params.cardId,
        actorType: params.actorType,
        actorName: deletedBy,
        kind: "attachment_removed",
        body: `Removed attachment "${row.filename}" (${row.detectedMimeType}, ${row.sizeBytes} bytes, id=${row.id})`,
        createdAt: now,
      });

      // Touch updatedAt without altering card column, status, or agent lease
      await tx.update(boardCards).set({ updatedAt: now }).where(eq(boardCards.id, params.cardId));

      await tx.update(boards).set({ updatedAt: now }).where(eq(boards.id, params.boardId));
    });
  }
}
