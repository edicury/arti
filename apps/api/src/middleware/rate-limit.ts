import type { Context, MiddlewareHandler } from "hono";
import { rateLimited, toErrorEnvelope } from "../errors.js";
import type { ApiEnv } from "./auth.js";

export interface RateLimitConsumeResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAtMs: number;
}

export interface RateLimitStore {
  consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitConsumeResult> | RateLimitConsumeResult;
}

interface WindowEntry {
  count: number;
  resetAtMs: number;
}

export interface InMemoryRateLimitStoreOptions {
  readonly now?: (() => number) | undefined;
}

export class InMemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, WindowEntry>();
  private readonly now: () => number;

  constructor(options?: InMemoryRateLimitStoreOptions) {
    this.now = options?.now ?? (() => Date.now());
  }

  consume(key: string, limit: number, windowMs: number): RateLimitConsumeResult {
    const currentMs = this.now();
    const existing = this.buckets.get(key);

    if (existing === undefined || currentMs >= existing.resetAtMs) {
      const resetAtMs = currentMs + windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      if (this.buckets.size > 10_000) {
        this.pruneExpired(currentMs);
      }
      return {
        allowed: limit > 0,
        limit,
        remaining: Math.max(0, limit - 1),
        resetAtMs,
      };
    }

    if (existing.count >= limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAtMs: existing.resetAtMs,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - existing.count),
      resetAtMs: existing.resetAtMs,
    };
  }

  private pruneExpired(currentMs: number): void {
    for (const [k, entry] of this.buckets.entries()) {
      if (currentMs >= entry.resetAtMs) {
        this.buckets.delete(k);
      }
    }
  }
}

export interface RateLimitMiddlewareOptions {
  readonly store: RateLimitStore;
  readonly limit: number;
  readonly windowMs: number;
  readonly keyGenerator?: ((c: Context<ApiEnv>) => string) | undefined;
}

function defaultKeyGenerator(c: Context<ApiEnv>): string {
  const actorId = c.get("actorId");
  if (typeof actorId === "string" && actorId.length > 0) {
    return `actor:${actorId}`;
  }
  const forwardedFor = c.req.header("x-forwarded-for");
  if (forwardedFor !== undefined && forwardedFor.trim().length > 0) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp !== undefined && firstIp.length > 0) {
      return `ip:${firstIp}`;
    }
  }
  const realIp = c.req.header("x-real-ip")?.trim();
  if (realIp !== undefined && realIp.length > 0) {
    return `ip:${realIp}`;
  }
  return "ip:anonymous";
}

export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions,
): MiddlewareHandler<ApiEnv> {
  const { store, limit, windowMs } = options;
  const keyGenerator = options.keyGenerator ?? defaultKeyGenerator;

  return async (c, next) => {
    const key = keyGenerator(c);
    const result = await store.consume(key, limit, windowMs);
    const resetEpochSeconds = Math.ceil(result.resetAtMs / 1000);

    c.header("X-RateLimit-Limit", String(result.limit));
    c.header("X-RateLimit-Remaining", String(Math.max(0, result.remaining)));
    c.header("X-RateLimit-Reset", String(resetEpochSeconds));

    if (!result.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((result.resetAtMs - Date.now()) / 1000));
      c.header("Retry-After", String(retryAfterSeconds));
      const envelope = toErrorEnvelope(rateLimited("Rate limit exceeded"), c.get("requestId"));
      return c.json(envelope.body, 429);
    }

    await next();
  };
}
