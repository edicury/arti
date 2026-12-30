import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_UPLOAD_TICKET_PURPOSE,
  AttachmentUploadTicketReplayGuard,
  mintAttachmentUploadTicket,
  verifyAttachmentUploadTicket,
} from "./attachment-upload-ticket.js";
import { mintPreviewToken } from "./preview-token.js";

const TEST_SECRET = "test-secret-key-for-attachment-upload-tickets-32bytes";

describe("attachment-upload-ticket", () => {
  it("mints and verifies a signed upload ticket with all expected claims", async () => {
    const minted = await mintAttachmentUploadTicket(
      {
        workspaceId: "ws_123",
        boardId: "brd_123",
        cardId: "crd_456",
        actorId: "usr_789",
        maxBytes: 1_048_576,
      },
      TEST_SECRET,
      90,
    );

    expect(minted.ticket.split(".")).toHaveLength(3);
    expect(minted.jti.length).toBeGreaterThan(0);
    expect(Date.parse(minted.expiresAt)).toBeGreaterThan(Date.now());

    const payload = await verifyAttachmentUploadTicket(minted.ticket, TEST_SECRET);
    expect(payload.purpose).toBe(ATTACHMENT_UPLOAD_TICKET_PURPOSE);
    expect(payload.workspaceId).toBe("ws_123");
    expect(payload.boardId).toBe("brd_123");
    expect(payload.cardId).toBe("crd_456");
    expect(payload.actorId).toBe("usr_789");
    expect(payload.maxBytes).toBe(1_048_576);
    expect(payload.jti).toBe(minted.jti);
    expect(payload.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it("enforces TTL bounds (30..300) and positive integer maxBytes", async () => {
    const baseInput = {
      workspaceId: "ws_1",
      boardId: "brd_1",
      cardId: "crd_1",
      actorId: "usr_1",
      maxBytes: 1024,
    };

    await expect(mintAttachmentUploadTicket(baseInput, TEST_SECRET, 29)).rejects.toThrow(
      RangeError,
    );
    await expect(mintAttachmentUploadTicket(baseInput, TEST_SECRET, 301)).rejects.toThrow(
      RangeError,
    );
    await expect(mintAttachmentUploadTicket(baseInput, TEST_SECRET, 60.5)).rejects.toThrow(
      RangeError,
    );
    await expect(
      mintAttachmentUploadTicket({ ...baseInput, maxBytes: 0 }, TEST_SECRET, 60),
    ).rejects.toThrow(RangeError);
  });

  it("rejects tampered, wrong-secret, wrong-purpose, and expired tickets", async () => {
    const minted = await mintAttachmentUploadTicket(
      {
        workspaceId: "ws_1",
        boardId: "brd_1",
        cardId: "crd_1",
        actorId: "usr_1",
        maxBytes: 1024,
      },
      TEST_SECRET,
      60,
    );

    // Wrong secret
    await expect(
      verifyAttachmentUploadTicket(minted.ticket, "different-secret-32-bytes-long!!"),
    ).rejects.toThrow(/Invalid or expired/);

    // Tampered token
    const tampered = `${minted.ticket.slice(0, -4)}AAAA`;
    await expect(verifyAttachmentUploadTicket(tampered, TEST_SECRET)).rejects.toThrow(
      /Invalid or expired/,
    );

    // Preview token (wrong purpose)
    const preview = await mintPreviewToken(
      { artifactId: "art_1", versionNumber: 1, workspaceId: "ws_1" },
      TEST_SECRET,
      60,
    );
    await expect(verifyAttachmentUploadTicket(preview.token, TEST_SECRET)).rejects.toThrow(
      /Invalid attachment upload ticket claims/,
    );

    // Expired ticket
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiredTicket = await new SignJWT({
      purpose: ATTACHMENT_UPLOAD_TICKET_PURPOSE,
      workspaceId: "ws_1",
      boardId: "brd_1",
      cardId: "crd_1",
      actorId: "usr_1",
      maxBytes: 1024,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setJti("expired-jti")
      .setIssuedAt(nowSeconds - 120)
      .setExpirationTime(nowSeconds - 10)
      .sign(new TextEncoder().encode(TEST_SECRET));

    await expect(verifyAttachmentUploadTicket(expiredTicket, TEST_SECRET)).rejects.toThrow(
      /Invalid or expired/,
    );
  });

  it("enforces single-use jti consumption with expiry pruning and bounded size", () => {
    const guard = new AttachmentUploadTicketReplayGuard(2);
    const baseMs = 1_700_000_000_000;
    const baseSec = Math.floor(baseMs / 1000);

    expect(guard.isConsumed("jti-1", baseMs)).toBe(false);
    expect(guard.consume("jti-1", baseSec + 60, baseMs)).toBe(true);
    expect(guard.isConsumed("jti-1", baseMs + 1000)).toBe(true);
    expect(guard.consume("jti-1", baseSec + 60, baseMs + 1000)).toBe(false);

    // Bounded capacity evicts oldest when full
    expect(guard.consume("jti-2", baseSec + 120, baseMs + 1000)).toBe(true);
    expect(guard.consume("jti-3", baseSec + 120, baseMs + 1000)).toBe(true);
    expect(guard.size()).toBe(2);

    // Expired entries are pruned
    expect(guard.isConsumed("jti-2", baseMs + 130_000)).toBe(false);
    expect(guard.consume("jti-4", baseSec + 300, baseMs + 130_000)).toBe(true);
    expect(guard.size()).toBe(1);
  });
});
