import { randomUUID } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { ApiEnv } from "./auth.js";

export const REQUEST_ID_HEADER = "X-Request-Id" as const;
const MAX_REQUEST_ID_LENGTH = 128;

export const requestIdMiddleware: MiddlewareHandler<ApiEnv> = async (c, next) => {
  const incoming = c.req.header(REQUEST_ID_HEADER)?.trim();
  const requestId =
    incoming !== undefined && incoming.length > 0 && incoming.length <= MAX_REQUEST_ID_LENGTH
      ? incoming
      : randomUUID();

  c.set("requestId", requestId);
  await next();
  c.header(REQUEST_ID_HEADER, requestId);
};
