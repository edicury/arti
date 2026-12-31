import { randomUUID } from "node:crypto";
import {
  DEFAULT_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS,
  MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS,
} from "@arti/shared";
import { jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../errors.js";

export const ATTACHMENT_UPLOAD_TICKET_PURPOSE = "board_card_attachment_upload" as const;
export const MIN_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS = 30;
const DEFAULT_MAX_REPLAY_ENTRIES = 10_000;

export interface AttachmentUploadTicketPayload {
  readonly purpose: typeof ATTACHMENT_UPLOAD_TICKET_PURPOSE;
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly actorId: string;
  readonly maxBytes: number;
  readonly jti: string;
  readonly exp: number;
}

export interface MintAttachmentUploadTicketInput {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly actorId: string;
  readonly maxBytes: number;
}

export interface MintedAttachmentUploadTicket {
  readonly ticket: string;
  readonly expiresAt: string;
  readonly jti: string;
}

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function mintAttachmentUploadTicket(
  input: MintAttachmentUploadTicketInput,
  secret: string,
  ttlSeconds = DEFAULT_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS,
): Promise<MintedAttachmentUploadTicket> {
  if (
    !Number.isFinite(ttlSeconds) ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < MIN_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS ||
    ttlSeconds > MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS
  ) {
    throw new RangeError(
      `Attachment upload ticket TTL must be an integer between ${MIN_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS} and ${MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS} seconds`,
    );
  }

  if (
    !Number.isFinite(input.maxBytes) ||
    !Number.isInteger(input.maxBytes) ||
    input.maxBytes <= 0
  ) {
    throw new RangeError("Attachment upload ticket maxBytes must be a positive integer");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = nowSeconds + ttlSeconds;
  const jti = randomUUID();

  const ticket = await new SignJWT({
    purpose: ATTACHMENT_UPLOAD_TICKET_PURPOSE,
    workspaceId: input.workspaceId,
    boardId: input.boardId,
    cardId: input.cardId,
    actorId: input.actorId,
    maxBytes: input.maxBytes,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setJti(jti)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(expSeconds)
    .sign(encodeSecret(secret));

  return {
    ticket,
    expiresAt: new Date(expSeconds * 1000).toISOString(),
    jti,
  };
}

export async function verifyAttachmentUploadTicket(
  ticket: string,
  secret: string,
): Promise<AttachmentUploadTicketPayload> {
  try {
    const { payload } = await jwtVerify(ticket, encodeSecret(secret), {
      algorithms: ["HS256"],
    });

    const purpose = payload.purpose;
    const workspaceId = payload.workspaceId;
    const boardId = payload.boardId;
    const cardId = payload.cardId;
    const actorId = payload.actorId;
    const maxBytes = payload.maxBytes;
    const jti = payload.jti;
    const exp = payload.exp;

    if (
      purpose !== ATTACHMENT_UPLOAD_TICKET_PURPOSE ||
      typeof workspaceId !== "string" ||
      workspaceId.length === 0 ||
      typeof boardId !== "string" ||
      boardId.length === 0 ||
      typeof cardId !== "string" ||
      cardId.length === 0 ||
      typeof actorId !== "string" ||
      actorId.length === 0 ||
      typeof maxBytes !== "number" ||
      !Number.isInteger(maxBytes) ||
      maxBytes <= 0 ||
      typeof jti !== "string" ||
      jti.length === 0 ||
      typeof exp !== "number" ||
      !Number.isFinite(exp)
    ) {
      throw unauthorized("Invalid attachment upload ticket claims");
    }

    return {
      purpose: ATTACHMENT_UPLOAD_TICKET_PURPOSE,
      workspaceId,
      boardId,
      cardId,
      actorId,
      maxBytes,
      jti,
      exp,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AppError") {
      throw err;
    }
    throw unauthorized("Invalid or expired attachment upload ticket");
  }
}

export class AttachmentUploadTicketReplayGuard {
  private readonly consumed = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_REPLAY_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  private pruneExpired(nowMs: number): void {
    for (const [jti, expMs] of this.consumed) {
      if (expMs <= nowMs) {
        this.consumed.delete(jti);
      }
    }
  }

  isConsumed(jti: string, nowMs = Date.now()): boolean {
    const expMs = this.consumed.get(jti);
    if (expMs === undefined) {
      return false;
    }
    if (expMs <= nowMs) {
      this.consumed.delete(jti);
      return false;
    }
    return true;
  }

  consume(jti: string, expSeconds: number, nowMs = Date.now()): boolean {
    this.pruneExpired(nowMs);

    const existingExpMs = this.consumed.get(jti);
    if (existingExpMs !== undefined && existingExpMs > nowMs) {
      return false;
    }

    const expMs = expSeconds * 1000;
    if (expMs <= nowMs) {
      return false;
    }

    while (this.consumed.size >= this.maxEntries) {
      const oldestKey = this.consumed.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.consumed.delete(oldestKey);
    }

    this.consumed.set(jti, expMs);
    return true;
  }

  /** Makes a consumed jti usable again; call only when the upload it was reserved for failed. */
  release(jti: string): void {
    this.consumed.delete(jti);
  }

  size(): number {
    return this.consumed.size;
  }

  clear(): void {
    this.consumed.clear();
  }
}

const defaultReplayGuard = new AttachmentUploadTicketReplayGuard();

export function consumeUploadTicketJti(jti: string, expSeconds: number, nowMs?: number): boolean {
  return defaultReplayGuard.consume(jti, expSeconds, nowMs);
}
