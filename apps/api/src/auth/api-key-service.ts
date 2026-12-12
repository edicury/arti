import { randomBytes } from "node:crypto";
import { type ArtiDb, apiKeys } from "@arti/db";
import { API_SCOPES, type ApiScope, createApiKeyId } from "@arti/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { notFound, validationError } from "../errors.js";
import { sha256Token } from "./password.js";

export const API_KEY_TOKEN_PREFIX = "arti_live_";
const API_KEY_FORMAT_REGEX = /^arti_live_[0-9a-f]{8}_[A-Za-z0-9_-]{32,}$/;
const VALID_SCOPE_SET: ReadonlySet<string> = new Set(API_SCOPES);

export interface ApiKeyServiceDeps {
  readonly db: ArtiDb;
}

export interface ApiKeySummary {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly keyPrefix: string;
  readonly scopes: readonly ApiScope[];
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

export interface CreateApiKeyInput {
  readonly userId: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly scopes: readonly ApiScope[];
  readonly expiresAt?: Date | null | undefined;
}

export interface CreateApiKeyResult {
  readonly apiKey: ApiKeySummary;
  readonly plaintextKey: string;
}

export interface ListApiKeysInput {
  readonly workspaceId: string;
}

export interface RevokeApiKeyInput {
  readonly workspaceId: string;
  readonly apiKeyId: string;
}

export interface AuthenticatedApiKey {
  readonly keyId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly scopes: readonly ApiScope[];
}

function isApiScope(value: unknown): value is ApiScope {
  return typeof value === "string" && VALID_SCOPE_SET.has(value);
}

function normalizeScopes(raw: unknown): ApiScope[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const unique = new Set<ApiScope>();
  for (const item of raw) {
    if (isApiScope(item)) {
      unique.add(item);
    }
  }
  return [...unique];
}

function toSummary(row: typeof apiKeys.$inferSelect): ApiKeySummary {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: normalizeScopes(row.scopes),
    expiresAt: row.expiresAt !== null ? row.expiresAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt !== null ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt !== null ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export class ApiKeyService {
  private readonly db: ArtiDb;

  constructor(deps: ApiKeyServiceDeps) {
    this.db = deps.db;
  }

  async createApiKey(input: CreateApiKeyInput): Promise<CreateApiKeyResult> {
    const name = input.name.trim();
    if (name.length === 0) {
      throw validationError("API key name must not be empty");
    }

    const uniqueScopes = normalizeScopes(input.scopes);
    if (uniqueScopes.length === 0 || uniqueScopes.length !== new Set(input.scopes).size) {
      throw validationError("API key must specify at least one valid scope");
    }

    const prefixHex = randomBytes(4).toString("hex");
    const secretPart = randomBytes(32).toString("base64url");
    const plaintextKey = `${API_KEY_TOKEN_PREFIX}${prefixHex}_${secretPart}`;
    const keyPrefix = `${API_KEY_TOKEN_PREFIX}${prefixHex}`;
    const keyHash = sha256Token(plaintextKey);
    const id = createApiKeyId();
    const now = new Date();
    const expiresAt = input.expiresAt ?? null;

    const inserted = await this.db
      .insert(apiKeys)
      .values({
        id,
        userId: input.userId,
        workspaceId: input.workspaceId,
        name,
        keyPrefix,
        keyHash,
        scopes: uniqueScopes,
        expiresAt,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: now,
      })
      .returning();

    const row = inserted[0];
    if (row === undefined) {
      throw new Error("Failed to insert API key");
    }

    return {
      apiKey: toSummary(row),
      plaintextKey,
    };
  }

  async listApiKeys(input: ListApiKeysInput): Promise<ApiKeySummary[]> {
    const rows = await this.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.workspaceId, input.workspaceId))
      .orderBy(desc(apiKeys.createdAt));

    return rows.map(toSummary);
  }

  async revokeApiKey(input: RevokeApiKeyInput): Promise<void> {
    const existing = await this.db
      .select({ id: apiKeys.id, revokedAt: apiKeys.revokedAt })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, input.apiKeyId), eq(apiKeys.workspaceId, input.workspaceId)))
      .limit(1);

    if (existing[0] === undefined) {
      throw notFound("API key not found");
    }

    if (existing[0].revokedAt !== null) {
      return;
    }

    await this.db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiKeys.id, input.apiKeyId),
          eq(apiKeys.workspaceId, input.workspaceId),
          isNull(apiKeys.revokedAt),
        ),
      );
  }

  async authenticateApiKey(rawKey: string): Promise<AuthenticatedApiKey | null> {
    if (!API_KEY_FORMAT_REGEX.test(rawKey)) {
      return null;
    }

    const keyHash = sha256Token(rawKey);
    const rows = await this.db.select().from(apiKeys).where(eq(apiKeys.keyHash, keyHash)).limit(1);

    const row = rows[0];
    if (row === undefined) {
      return null;
    }

    if (row.revokedAt !== null) {
      return null;
    }

    if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    // Best-effort async lastUsedAt update
    void this.db
      .update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, row.id))
      .catch(() => {
        // Ignore telemetry update failures
      });

    return {
      keyId: row.id,
      userId: row.userId,
      workspaceId: row.workspaceId,
      scopes: normalizeScopes(row.scopes),
    };
  }
}

export function createApiKeyService(deps: ApiKeyServiceDeps): ApiKeyService {
  return new ApiKeyService(deps);
}
