import { createHash } from "node:crypto";
import { type ArtiDb, idempotencyKeys } from "@arti/db";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { conflict } from "../errors.js";
import type { ApiEnv } from "./auth.js";

export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key" as const;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function hashRequest(method: string, path: string, rawBody: string): string {
  return createHash("sha256").update(`${method}\n${path}\n${rawBody}`).digest("hex");
}

const BOARD_ATTACHMENT_UPLOAD_PATH_RE =
  /^\/v1\/boards\/[^/]+\/cards\/[^/]+\/attachments(?:\/upload)?\/?$/;

const ARTIFACT_ASSET_UPLOAD_PATH_RE = /^\/v1\/artifacts\/[^/]+\/assets(?:\/upload)?$/;

export function createIdempotencyMiddleware(db: ArtiDb): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (c.req.method !== "POST") {
      await next();
      return;
    }

    // Board attachment uploads enforce content-hash-aware idempotency and bounded
    // streaming inside BoardAttachmentService rather than hashing raw multipart bodies.
    if (BOARD_ATTACHMENT_UPLOAD_PATH_RE.test(c.req.path)) {
      await next();
      return;
    }

    // Asset uploads are binary and large; they must not be buffered here as text.
    if (ARTIFACT_ASSET_UPLOAD_PATH_RE.test(c.req.path)) {
      await next();
      return;
    }

    const rawKey = c.req.header(IDEMPOTENCY_KEY_HEADER)?.trim();
    if (rawKey === undefined || rawKey.length === 0) {
      await next();
      return;
    }

    const workspaceId = c.get("workspaceId");
    if (workspaceId.length === 0) {
      await next();
      return;
    }
    const scopedKey = `${workspaceId}:${rawKey}`;
    const rawBody = await c.req.raw.clone().text();
    const requestHash = hashRequest(c.req.method, c.req.path, rawBody);
    const now = new Date();

    const existingRows = await db
      .select()
      .from(idempotencyKeys)
      .where(eq(idempotencyKeys.key, scopedKey))
      .limit(1);

    const existing = existingRows[0];
    if (existing !== undefined) {
      if (existing.expiresAt.getTime() > now.getTime()) {
        if (existing.requestHash.trim() !== requestHash) {
          throw conflict("Idempotency-Key was already used with a different request payload", {
            idempotencyKey: rawKey,
          });
        }

        c.header("Idempotency-Replayed", "true");
        return c.json(existing.responseBody, existing.statusCode as ContentfulStatusCode);
      }

      await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, scopedKey));
    }

    await next();

    const status = c.res.status;
    const contentType = c.res.headers.get("content-type") ?? "";
    if (status >= 200 && status < 500 && contentType.includes("application/json")) {
      let responseBody: unknown;
      try {
        responseBody = await c.res.clone().json();
      } catch {
        return;
      }

      const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
      await db
        .insert(idempotencyKeys)
        .values({
          key: scopedKey,
          workspaceId,
          requestHash,
          statusCode: status,
          responseBody,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: idempotencyKeys.key,
          set: {
            requestHash,
            statusCode: status,
            responseBody,
            expiresAt,
          },
        });
    }
  };
}
