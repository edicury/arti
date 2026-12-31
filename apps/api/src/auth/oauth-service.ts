import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { type ArtiDb, oauthAuthCodes, oauthClients, oauthTokens } from "@arti/db";
import {
  ALL_API_SCOPES,
  API_SCOPES,
  type ApiScope,
  createOAuthClientId,
  createOAuthTokenId,
} from "@arti/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { ApiConfig } from "../config.js";
import { badRequest } from "../errors.js";
import { sha256Token, timingSafeEqualStr } from "./password.js";

const AUTH_CODE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_ROTATION_GRACE_MS = 15 * 1000;
const CIMD_CACHE_TTL_MS = 60 * 60 * 1000;

export type OAuthTokenErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unsupported_grant_type";

export class OAuthTokenError extends Error {
  readonly oauthError: OAuthTokenErrorCode;
  readonly status: 400 | 401;

  constructor(oauthError: OAuthTokenErrorCode, description: string, status: 400 | 401 = 400) {
    super(description);
    this.name = "OAuthTokenError";
    this.oauthError = oauthError;
    this.status = status;
  }
}

const SUPPORTED_GRANT_TYPES = ["authorization_code", "refresh_token"] as const;
const VALID_GRANT_TYPE_SET: ReadonlySet<string> = new Set(SUPPORTED_GRANT_TYPES);
const VALID_SCOPE_SET: ReadonlySet<string> = new Set(API_SCOPES);

export type OAuthFetchFn = typeof globalThis.fetch;

export interface OAuthServiceDeps {
  readonly db: ArtiDb;
  readonly config: ApiConfig;
  readonly fetchFn?: OAuthFetchFn | undefined;
}

export interface ProtectedResourceMetadata {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly scopes_supported: readonly ApiScope[];
  readonly bearer_methods_supported: readonly ["header"];
}

export interface AuthorizationServerMetadata {
  readonly issuer: string;
  readonly authorization_endpoint: string;
  readonly token_endpoint: string;
  readonly registration_endpoint: string;
  readonly revocation_endpoint: string;
  readonly response_types_supported: readonly ["code"];
  readonly grant_types_supported: readonly ["authorization_code", "refresh_token"];
  readonly token_endpoint_auth_methods_supported: readonly ["none"];
  readonly code_challenge_methods_supported: readonly ["S256"];
  readonly scopes_supported: readonly ApiScope[];
  readonly client_id_metadata_document_supported: true;
}

export interface OAuthClientRecord {
  readonly clientId: string;
  readonly registrationType: "dcr" | "cimd";
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly string[];
  readonly metadataCachedUntil: string | null;
  readonly createdAt: string;
}

export interface RegisterDcrClientInput {
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes?: readonly string[] | undefined;
}

export interface CreateAuthorizationCodeInput {
  readonly clientId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly redirectUri: string;
  readonly scope: string;
  readonly resource?: string | undefined;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
}

export interface ExchangeCodeForTokensInput {
  readonly code: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
  readonly resource?: string | undefined;
}

export interface RefreshOAuthTokenInput {
  readonly refreshToken: string;
  readonly clientId?: string | undefined;
}

export interface RevokeTokenInput {
  readonly token: string;
}

export interface OAuthTokenResponse {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
}

export interface AuthenticatedOAuthToken {
  readonly tokenId: string;
  readonly clientId: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly scopes: readonly ApiScope[];
  readonly resource: string | null;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function isApiScope(value: string): value is ApiScope {
  return VALID_SCOPE_SET.has(value);
}

function parseScopeString(rawScope: string): ApiScope[] {
  const tokens = rawScope
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    throw badRequest("At least one valid OAuth scope is required");
  }

  const scopes = new Set<ApiScope>();
  for (const token of tokens) {
    if (!isApiScope(token)) {
      throw badRequest(`Unsupported OAuth scope: ${token}`);
    }
    scopes.add(token);
  }
  return [...scopes];
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;

  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a >= 224) {
    return true;
  }
  return false;
}

function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase();
  if (ip === "::1" || ip === "::" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") {
    return true;
  }
  if (ip.startsWith("fc") || ip.startsWith("fd")) {
    return true;
  }
  if (
    ip.startsWith("fe8") ||
    ip.startsWith("fe9") ||
    ip.startsWith("fea") ||
    ip.startsWith("feb")
  ) {
    return true;
  }
  if (ip.startsWith("ff")) {
    return true;
  }
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (isIP(mapped) === 4) {
      return isPrivateIpv4(mapped);
    }
    // Reject hex-encoded IPv4-mapped IPv6 literals to prevent bypasses
    return true;
  }
  return false;
}

export function assertSafeCimdUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw badRequest("Invalid CIMD client_id URL");
  }

  if (parsed.protocol !== "https:") {
    throw badRequest("CIMD client_id must use the https:// scheme");
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw badRequest("CIMD client_id must not contain embedded credentials");
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    rawHost.length === 0 ||
    rawHost === "localhost" ||
    rawHost.endsWith(".localhost") ||
    rawHost.endsWith(".local") ||
    rawHost.endsWith(".internal")
  ) {
    throw badRequest("CIMD client_id host is not allowed");
  }

  const ipVersion = isIP(rawHost);
  if (ipVersion === 4 && isPrivateIpv4(rawHost)) {
    throw badRequest("CIMD client_id must not point to a private or loopback IPv4 address");
  }
  if (ipVersion === 6 && isPrivateIpv6(rawHost)) {
    throw badRequest("CIMD client_id must not point to a private or loopback IPv6 address");
  }

  return parsed;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function toClientRecord(row: typeof oauthClients.$inferSelect): OAuthClientRecord {
  const regType = row.registrationType === "cimd" ? "cimd" : "dcr";
  return {
    clientId: row.clientId,
    registrationType: regType,
    clientName: row.clientName,
    redirectUris: toStringArray(row.redirectUris),
    grantTypes: toStringArray(row.grantTypes),
    metadataCachedUntil:
      row.metadataCachedUntil !== null ? row.metadataCachedUntil.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function validateRedirectUris(uris: readonly string[]): string[] {
  if (uris.length === 0) {
    throw badRequest("At least one redirect_uri is required");
  }
  const normalized: string[] = [];
  for (const uri of uris) {
    try {
      const parsed = new URL(uri);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw badRequest(`Unsupported redirect_uri protocol: ${uri}`);
      }
      normalized.push(uri);
    } catch (err) {
      if (err instanceof Error && err.name === "AppError") {
        throw err;
      }
      throw badRequest(`Invalid redirect_uri: ${uri}`);
    }
  }
  return normalized;
}

const LOOPBACK_REDIRECT_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Exact match, except that http loopback URIs may use any port (RFC 8252 section 7.3):
 * native clients such as Claude Code bind an ephemeral port for each login.
 */
export function isRegisteredRedirectUri(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) {
    return true;
  }
  const requestedKey = loopbackUriWithoutPort(requested);
  return (
    requestedKey !== null && registered.some((uri) => loopbackUriWithoutPort(uri) === requestedKey)
  );
}

function loopbackUriWithoutPort(uri: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "http:" ||
    !LOOPBACK_REDIRECT_HOSTS.has(parsed.hostname) ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    uri.includes("#")
  ) {
    return null;
  }
  parsed.port = "";
  return parsed.href;
}

function computePkceS256Challenge(codeVerifier: string): string {
  return createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
}

function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export class OAuthService {
  private readonly db: ArtiDb;
  private readonly config: ApiConfig;
  private readonly fetchFn: OAuthFetchFn;
  private readonly rotatedRefreshCache = new Map<
    string,
    {
      readonly clientId: string;
      readonly response: OAuthTokenResponse;
      readonly expiresAtMs: number;
    }
  >();

  constructor(deps: OAuthServiceDeps) {
    this.db = deps.db;
    this.config = deps.config;
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
  }

  private pruneRotatedRefreshCache(nowMs: number): void {
    for (const [key, entry] of this.rotatedRefreshCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.rotatedRefreshCache.delete(key);
      }
    }
  }

  getProtectedResourceMetadata(): ProtectedResourceMetadata {
    const origin = normalizeOrigin(this.config.apiOrigin);
    return {
      resource: origin,
      authorization_servers: [origin],
      scopes_supported: [...ALL_API_SCOPES],
      bearer_methods_supported: ["header"],
    };
  }

  getAuthorizationServerMetadata(): AuthorizationServerMetadata {
    const origin = normalizeOrigin(this.config.apiOrigin);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [...ALL_API_SCOPES],
      client_id_metadata_document_supported: true,
    };
  }

  async registerDcrClient(input: RegisterDcrClientInput): Promise<OAuthClientRecord> {
    const clientName = input.clientName.trim();
    if (clientName.length === 0) {
      throw badRequest("client_name must not be empty");
    }

    const redirectUris = validateRedirectUris(input.redirectUris);
    const requestedGrantTypes = input.grantTypes ?? [...SUPPORTED_GRANT_TYPES];
    if (requestedGrantTypes.length === 0) {
      throw badRequest("At least one grant_type is required");
    }
    for (const grantType of requestedGrantTypes) {
      if (!VALID_GRANT_TYPE_SET.has(grantType)) {
        throw badRequest(`Unsupported grant_type: ${grantType}`);
      }
    }

    const clientId = createOAuthClientId();
    const now = new Date();

    const inserted = await this.db
      .insert(oauthClients)
      .values({
        clientId,
        registrationType: "dcr",
        clientName,
        redirectUris,
        grantTypes: [...requestedGrantTypes],
        metadataCachedUntil: null,
        createdAt: now,
      })
      .returning();

    const row = inserted[0];
    if (row === undefined) {
      throw new Error("Failed to register OAuth client");
    }

    return toClientRecord(row);
  }

  async resolveClient(clientId: string): Promise<OAuthClientRecord> {
    const trimmed = clientId.trim();
    if (trimmed.length === 0) {
      throw badRequest("client_id is required");
    }

    const existingRows = await this.db
      .select()
      .from(oauthClients)
      .where(eq(oauthClients.clientId, trimmed))
      .limit(1);

    const existing = existingRows[0];
    if (existing !== undefined) {
      if (existing.registrationType === "dcr") {
        return toClientRecord(existing);
      }
      if (
        existing.registrationType === "cimd" &&
        existing.metadataCachedUntil !== null &&
        existing.metadataCachedUntil.getTime() > Date.now()
      ) {
        return toClientRecord(existing);
      }
    }

    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return this.fetchAndCacheCimdClient(trimmed);
    }

    throw badRequest("Unknown OAuth client_id");
  }

  private async fetchAndCacheCimdClient(clientIdUrl: string): Promise<OAuthClientRecord> {
    assertSafeCimdUrl(clientIdUrl);

    let response: Response;
    try {
      response = await this.fetchFn(clientIdUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        redirect: "error",
      });
    } catch {
      throw badRequest("Failed to fetch CIMD client metadata document");
    }

    if (!response.ok) {
      throw badRequest(`CIMD client metadata fetch failed with status ${response.status}`);
    }

    let rawMetadata: unknown;
    try {
      rawMetadata = await response.json();
    } catch {
      throw badRequest("CIMD client metadata document is not valid JSON");
    }

    if (rawMetadata === null || typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
      throw badRequest("CIMD client metadata must be a JSON object");
    }

    const metadata = rawMetadata as Record<string, unknown>;
    if (metadata.client_id !== clientIdUrl) {
      throw badRequest("CIMD metadata client_id must match the document URL");
    }

    const clientName = typeof metadata.client_name === "string" ? metadata.client_name.trim() : "";
    if (clientName.length === 0) {
      throw badRequest("CIMD metadata must include a non-empty client_name");
    }

    const redirectUris = validateRedirectUris(toStringArray(metadata.redirect_uris));
    const rawGrantTypes = toStringArray(metadata.grant_types);
    const grantTypes = rawGrantTypes.length > 0 ? rawGrantTypes : [...SUPPORTED_GRANT_TYPES];
    for (const grantType of grantTypes) {
      if (!VALID_GRANT_TYPE_SET.has(grantType)) {
        throw badRequest(`Unsupported CIMD grant_type: ${grantType}`);
      }
    }

    const cachedUntil = new Date(Date.now() + CIMD_CACHE_TTL_MS);
    const now = new Date();

    const upserted = await this.db
      .insert(oauthClients)
      .values({
        clientId: clientIdUrl,
        registrationType: "cimd",
        clientName,
        redirectUris,
        grantTypes,
        metadataCachedUntil: cachedUntil,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: oauthClients.clientId,
        set: {
          clientName,
          redirectUris,
          grantTypes,
          metadataCachedUntil: cachedUntil,
        },
      })
      .returning();

    const row = upserted[0];
    if (row === undefined) {
      throw new Error("Failed to cache CIMD client metadata");
    }

    return toClientRecord(row);
  }

  async createAuthorizationCode(
    input: CreateAuthorizationCodeInput,
  ): Promise<{ readonly code: string; readonly expiresIn: number }> {
    if (input.codeChallengeMethod !== "S256") {
      throw badRequest("PKCE S256 code_challenge_method is required");
    }
    if (input.codeChallenge.trim().length === 0) {
      throw badRequest("PKCE code_challenge is required");
    }

    const client = await this.resolveClient(input.clientId);
    if (!isRegisteredRedirectUri(client.redirectUris, input.redirectUri)) {
      throw badRequest("redirect_uri does not match any registered client redirect URI");
    }

    const scopes = parseScopeString(input.scope);
    const rawCode = generateOpaqueToken();
    const codeHash = sha256Token(rawCode);
    const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS);

    await this.db.insert(oauthAuthCodes).values({
      codeHash,
      clientId: client.clientId,
      userId: input.userId,
      workspaceId: input.workspaceId,
      redirectUri: input.redirectUri,
      scope: scopes.join(" "),
      resource: input.resource !== undefined ? normalizeOrigin(input.resource) : null,
      codeChallenge: input.codeChallenge,
      codeChallengeMethod: "S256",
      expiresAt,
      consumedAt: null,
    });

    return {
      code: rawCode,
      expiresIn: Math.floor(AUTH_CODE_TTL_MS / 1000),
    };
  }

  private async issueTokenPair(params: {
    clientId: string;
    userId: string;
    workspaceId: string;
    scope: string;
    resource: string | null;
  }): Promise<OAuthTokenResponse> {
    const rawAccessToken = generateOpaqueToken();
    const rawRefreshToken = generateOpaqueToken();
    const now = Date.now();
    const accessExpiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000);
    const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS);

    await this.db.insert(oauthTokens).values([
      {
        id: createOAuthTokenId(),
        tokenHash: sha256Token(rawAccessToken),
        tokenType: "access",
        clientId: params.clientId,
        userId: params.userId,
        workspaceId: params.workspaceId,
        scope: params.scope,
        resource: params.resource,
        expiresAt: accessExpiresAt,
        revokedAt: null,
      },
      {
        id: createOAuthTokenId(),
        tokenHash: sha256Token(rawRefreshToken),
        tokenType: "refresh",
        clientId: params.clientId,
        userId: params.userId,
        workspaceId: params.workspaceId,
        scope: params.scope,
        resource: params.resource,
        expiresAt: refreshExpiresAt,
        revokedAt: null,
      },
    ]);

    return {
      access_token: rawAccessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: rawRefreshToken,
      scope: params.scope,
    };
  }

  async exchangeCodeForTokens(input: ExchangeCodeForTokensInput): Promise<OAuthTokenResponse> {
    if (input.code.length === 0 || input.codeVerifier.length === 0) {
      throw new OAuthTokenError(
        "invalid_request",
        "Authorization code and code_verifier are required",
      );
    }

    const codeHash = sha256Token(input.code);
    const rows = await this.db
      .select()
      .from(oauthAuthCodes)
      .where(eq(oauthAuthCodes.codeHash, codeHash))
      .limit(1);

    const authCode = rows[0];
    if (authCode === undefined) {
      throw new OAuthTokenError("invalid_grant", "Invalid authorization code");
    }

    if (authCode.consumedAt !== null) {
      throw new OAuthTokenError("invalid_grant", "Authorization code has already been used");
    }

    if (authCode.expiresAt.getTime() <= Date.now()) {
      throw new OAuthTokenError("invalid_grant", "Authorization code has expired");
    }

    if (authCode.clientId !== input.clientId) {
      throw new OAuthTokenError("invalid_client", "client_id does not match authorization code");
    }

    if (authCode.redirectUri !== input.redirectUri) {
      throw new OAuthTokenError("invalid_grant", "redirect_uri does not match authorization code");
    }

    const expectedResource = authCode.resource;
    const providedResource = input.resource !== undefined ? normalizeOrigin(input.resource) : null;
    if (expectedResource !== providedResource) {
      throw new OAuthTokenError("invalid_grant", "resource does not match authorization code");
    }

    const computedChallenge = computePkceS256Challenge(input.codeVerifier);
    if (!timingSafeEqualStr(computedChallenge, authCode.codeChallenge)) {
      throw new OAuthTokenError("invalid_grant", "Invalid PKCE code_verifier");
    }

    const consumed = await this.db
      .update(oauthAuthCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(oauthAuthCodes.codeHash, codeHash), isNull(oauthAuthCodes.consumedAt)))
      .returning({ codeHash: oauthAuthCodes.codeHash });

    if (consumed[0] === undefined) {
      throw new OAuthTokenError("invalid_grant", "Authorization code has already been used");
    }

    return this.issueTokenPair({
      clientId: authCode.clientId,
      userId: authCode.userId,
      workspaceId: authCode.workspaceId,
      scope: authCode.scope,
      resource: authCode.resource,
    });
  }

  async refreshOAuthToken(input: RefreshOAuthTokenInput): Promise<OAuthTokenResponse> {
    if (input.refreshToken.length === 0) {
      throw new OAuthTokenError("invalid_request", "refresh_token is required");
    }

    const providedClientId = input.clientId?.trim() ?? "";
    const tokenHash = sha256Token(input.refreshToken);
    const nowMs = Date.now();
    this.pruneRotatedRefreshCache(nowMs);

    const cached = this.rotatedRefreshCache.get(tokenHash);
    if (cached !== undefined && cached.expiresAtMs > nowMs) {
      if (providedClientId.length > 0 && cached.clientId !== providedClientId) {
        throw new OAuthTokenError("invalid_client", "client_id does not match refresh token");
      }
      return cached.response;
    }

    const rows = await this.db
      .select()
      .from(oauthTokens)
      .where(and(eq(oauthTokens.tokenHash, tokenHash), eq(oauthTokens.tokenType, "refresh")))
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      throw new OAuthTokenError("invalid_grant", "Invalid refresh token");
    }

    if (providedClientId.length > 0 && row.clientId !== providedClientId) {
      throw new OAuthTokenError("invalid_client", "client_id does not match refresh token");
    }

    if (row.revokedAt !== null) {
      throw new OAuthTokenError("invalid_grant", "Refresh token has been revoked");
    }

    if (row.expiresAt.getTime() <= nowMs) {
      throw new OAuthTokenError("invalid_grant", "Refresh token has expired");
    }

    const revoked = await this.db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(oauthTokens.id, row.id), isNull(oauthTokens.revokedAt)))
      .returning({ id: oauthTokens.id });

    if (revoked[0] === undefined) {
      const racedCached = this.rotatedRefreshCache.get(tokenHash);
      if (racedCached !== undefined && racedCached.expiresAtMs > Date.now()) {
        return racedCached.response;
      }
      throw new OAuthTokenError("invalid_grant", "Refresh token has already been rotated");
    }

    const response = await this.issueTokenPair({
      clientId: row.clientId,
      userId: row.userId,
      workspaceId: row.workspaceId,
      scope: row.scope,
      resource: row.resource,
    });

    this.rotatedRefreshCache.set(tokenHash, {
      clientId: row.clientId,
      response,
      expiresAtMs: Date.now() + REFRESH_ROTATION_GRACE_MS,
    });

    return response;
  }

  async revokeToken(input: RevokeTokenInput): Promise<void> {
    if (input.token.length === 0) {
      return;
    }

    const tokenHash = sha256Token(input.token);
    await this.db
      .update(oauthTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(oauthTokens.tokenHash, tokenHash), isNull(oauthTokens.revokedAt)));
  }

  async authenticateOAuthToken(rawToken: string): Promise<AuthenticatedOAuthToken | null> {
    if (rawToken.length === 0) {
      return null;
    }

    const tokenHash = sha256Token(rawToken);
    const rows = await this.db
      .select()
      .from(oauthTokens)
      .where(and(eq(oauthTokens.tokenHash, tokenHash), eq(oauthTokens.tokenType, "access")))
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      return null;
    }

    if (row.revokedAt !== null) {
      return null;
    }

    if (row.expiresAt.getTime() <= Date.now()) {
      return null;
    }

    const apiOrigin = normalizeOrigin(this.config.apiOrigin);
    const mcpOrigin = normalizeOrigin(this.config.mcpOrigin);
    const allowedResources = new Set([apiOrigin, mcpOrigin, `${mcpOrigin}/mcp`]);
    if (row.resource !== null && !allowedResources.has(normalizeOrigin(row.resource))) {
      return null;
    }

    const scopes = row.scope
      .split(/\s+/)
      .filter((token): token is ApiScope => token.length > 0 && isApiScope(token));

    return {
      tokenId: row.id,
      clientId: row.clientId,
      userId: row.userId,
      workspaceId: row.workspaceId,
      scopes,
      resource: row.resource,
    };
  }
}

export function createOAuthService(deps: OAuthServiceDeps): OAuthService {
  return new OAuthService(deps);
}
