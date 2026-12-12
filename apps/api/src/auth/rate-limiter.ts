import { rateLimited } from "../errors.js";

export interface LoginRateLimiterOptions {
  readonly maxAttempts?: number | undefined;
  readonly windowMs?: number | undefined;
  readonly baseLockoutMs?: number | undefined;
  readonly maxLockoutMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export interface RateLimitKeys {
  readonly email?: string | undefined;
  readonly ipAddress?: string | undefined;
}

interface BucketState {
  attempts: number[];
  lockedUntil: number;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_BASE_LOCKOUT_MS = 30 * 1000;
const DEFAULT_MAX_LOCKOUT_MS = 15 * 60 * 1000;

export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly baseLockoutMs: number;
  private readonly maxLockoutMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, BucketState>();

  constructor(options: LoginRateLimiterOptions = {}) {
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.baseLockoutMs = options.baseLockoutMs ?? DEFAULT_BASE_LOCKOUT_MS;
    this.maxLockoutMs = options.maxLockoutMs ?? DEFAULT_MAX_LOCKOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private buildKeys(keys: RateLimitKeys): string[] {
    const result: string[] = [];
    if (keys.email !== undefined && keys.email.trim().length > 0) {
      result.push(`email:${keys.email.trim().toLowerCase()}`);
    }
    if (keys.ipAddress !== undefined && keys.ipAddress.trim().length > 0) {
      result.push(`ip:${keys.ipAddress.trim()}`);
    }
    return result;
  }

  private prune(bucket: BucketState, currentTime: number): void {
    const cutoff = currentTime - this.windowMs;
    bucket.attempts = bucket.attempts.filter((ts) => ts > cutoff);
  }

  check(keys: RateLimitKeys): void {
    const currentTime = this.now();
    for (const key of this.buildKeys(keys)) {
      const bucket = this.buckets.get(key);
      if (bucket === undefined) {
        continue;
      }
      this.prune(bucket, currentTime);

      if (bucket.lockedUntil > currentTime) {
        const retryAfterSeconds = Math.max(1, Math.ceil((bucket.lockedUntil - currentTime) / 1000));
        throw rateLimited("Too many failed login attempts. Please try again later.", {
          retryAfterSeconds,
        });
      }

      if (bucket.attempts.length >= this.maxAttempts) {
        const oldest = bucket.attempts[0] ?? currentTime;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldest + this.windowMs - currentTime) / 1000),
        );
        throw rateLimited("Too many failed login attempts. Please try again later.", {
          retryAfterSeconds,
        });
      }

      if (bucket.attempts.length === 0 && bucket.lockedUntil <= currentTime) {
        this.buckets.delete(key);
      }
    }
  }

  recordFailure(keys: RateLimitKeys): void {
    const currentTime = this.now();
    for (const key of this.buildKeys(keys)) {
      let bucket = this.buckets.get(key);
      if (bucket === undefined) {
        bucket = { attempts: [], lockedUntil: 0 };
        this.buckets.set(key, bucket);
      }
      this.prune(bucket, currentTime);
      bucket.attempts.push(currentTime);

      if (bucket.attempts.length >= this.maxAttempts) {
        const overflow = bucket.attempts.length - this.maxAttempts;
        const lockoutMs = Math.min(this.maxLockoutMs, this.baseLockoutMs * 2 ** overflow);
        bucket.lockedUntil = Math.max(bucket.lockedUntil, currentTime + lockoutMs);
      }
    }
  }

  recordSuccess(keys: RateLimitKeys): void {
    if (keys.email !== undefined && keys.email.trim().length > 0) {
      this.buckets.delete(`email:${keys.email.trim().toLowerCase()}`);
    }
  }

  reset(): void {
    this.buckets.clear();
  }
}

export function createLoginRateLimiter(options?: LoginRateLimiterOptions): LoginRateLimiter {
  return new LoginRateLimiter(options);
}
