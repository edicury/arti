import { describe, expect, it } from "vitest";
import {
  attachmentIdSchema,
  BOARD_ATTACHMENT_IMAGE_MIME_TYPES,
  BOARD_ATTACHMENT_MIME_TYPES,
  boardCardAttachmentMimeTypeSchema,
  boardCardAttachmentSchema,
  boardCardSchema,
  CARD_EVENT_KINDS,
  cardEventKindSchema,
  createAttachmentId,
  createBoardCardId,
  createBoardId,
  ID_PREFIXES,
  listBoardCardAttachmentsResponseSchema,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
  sha256Hex,
} from "./index.js";

describe("board card attachments schemas and constants", () => {
  const now = "2026-12-30T04:00:00.000Z";
  const boardId = createBoardId();
  const cardId = createBoardCardId();
  const attachmentId = createAttachmentId();
  const sampleSha = sha256Hex("sample-attachment");

  it("exports attachment ID prefix, schema, and generator", () => {
    expect(ID_PREFIXES.attachment).toBe("att");
    expect(attachmentId.startsWith("att_")).toBe(true);
    expect(attachmentIdSchema.parse(attachmentId)).toBe(attachmentId);
    expect(attachmentIdSchema.safeParse(cardId).success).toBe(false);
    expect(attachmentIdSchema.safeParse("att_invalid").success).toBe(false);
  });

  it("exports expected attachment size, count, filename, and MIME constants", () => {
    expect(MAX_BOARD_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_BOARD_ATTACHMENTS_PER_CARD).toBe(200);
    expect(MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES).toBe(100 * 1024 * 1024);
    expect(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH).toBe(240);

    expect(BOARD_ATTACHMENT_IMAGE_MIME_TYPES).toEqual([
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
    ]);

    for (const mime of BOARD_ATTACHMENT_IMAGE_MIME_TYPES) {
      expect(BOARD_ATTACHMENT_MIME_TYPES).toContain(mime);
      expect(boardCardAttachmentMimeTypeSchema.parse(mime)).toBe(mime);
    }

    for (const mime of [
      "application/pdf",
      "text/plain",
      "text/markdown",
      "text/csv",
      "application/json",
    ]) {
      expect(boardCardAttachmentMimeTypeSchema.parse(mime)).toBe(mime);
    }

    expect(boardCardAttachmentMimeTypeSchema.safeParse("image/svg+xml").success).toBe(false);
    expect(boardCardAttachmentMimeTypeSchema.safeParse("text/html").success).toBe(false);
    expect(boardCardAttachmentMimeTypeSchema.safeParse("application/octet-stream").success).toBe(
      false,
    );
  });

  it("parses valid boardCardAttachment and listBoardCardAttachmentsResponse payloads", () => {
    const attachment = boardCardAttachmentSchema.parse({
      id: attachmentId,
      cardId,
      filename: "screenshot.png",
      detectedMimeType: "image/png",
      sizeBytes: 1024,
      sha256: sampleSha,
      createdBy: "usr_local",
      createdAt: now,
    });

    expect(attachment).toEqual({
      id: attachmentId,
      cardId,
      filename: "screenshot.png",
      detectedMimeType: "image/png",
      sizeBytes: 1024,
      sha256: sampleSha,
      createdBy: "usr_local",
      createdAt: now,
    });

    const listResponse = listBoardCardAttachmentsResponseSchema.parse({
      attachments: [attachment],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(listResponse.attachments).toHaveLength(1);
    expect(listResponse.total).toBe(1);
  });

  it("rejects invalid boardCardAttachment payloads", () => {
    expect(
      boardCardAttachmentSchema.safeParse({
        id: attachmentId,
        cardId,
        filename: "a".repeat(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH + 1),
        detectedMimeType: "image/png",
        sizeBytes: 10,
        sha256: sampleSha,
        createdBy: "usr_local",
        createdAt: now,
      }).success,
    ).toBe(false);

    expect(
      boardCardAttachmentSchema.safeParse({
        id: attachmentId,
        cardId,
        filename: "too-big.bin",
        detectedMimeType: "application/pdf",
        sizeBytes: MAX_BOARD_ATTACHMENT_BYTES + 1,
        sha256: sampleSha,
        createdBy: "usr_local",
        createdAt: now,
      }).success,
    ).toBe(false);

    expect(
      boardCardAttachmentSchema.safeParse({
        id: attachmentId,
        cardId,
        filename: "bad-hash.txt",
        detectedMimeType: "text/plain",
        sizeBytes: 10,
        sha256: "not-a-sha256",
        createdBy: "usr_local",
        createdAt: now,
      }).success,
    ).toBe(false);
  });

  it("defaults attachmentCount to 0 on boardCardSchema for backward compatibility", () => {
    const legacyCard = boardCardSchema.parse({
      id: cardId,
      boardId,
      column: "ready",
      position: 0,
      title: "Legacy card without attachmentCount",
      description: null,
      priority: "p2",
      tags: [],
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      agentStatus: "idle",
      progressNote: null,
      inputRequest: null,
      linkedArtifactIds: [],
      externalLinks: [],
      specPhaseId: null,
      blockedReason: null,
      blockedByCardIds: [],
      createdAt: now,
      updatedAt: now,
    });

    expect(legacyCard.attachmentCount).toBe(0);
    expect(legacyCard.blocked).toBe(false);

    const cardWithCount = boardCardSchema.parse({
      ...legacyCard,
      attachmentCount: 3,
    });
    expect(cardWithCount.attachmentCount).toBe(3);

    expect(
      boardCardSchema.safeParse({
        ...legacyCard,
        attachmentCount: -1,
      }).success,
    ).toBe(false);
  });

  it("supports attachment_added and attachment_removed card event kinds", () => {
    expect(CARD_EVENT_KINDS).toContain("attachment_added");
    expect(CARD_EVENT_KINDS).toContain("attachment_removed");
    expect(cardEventKindSchema.parse("attachment_added")).toBe("attachment_added");
    expect(cardEventKindSchema.parse("attachment_removed")).toBe("attachment_removed");
  });
});
