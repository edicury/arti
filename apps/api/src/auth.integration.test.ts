import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type {
  ApiError,
  ArtifactDetailResponse,
  ArtifactListResponse,
  AuthMeResponse,
  AuthSessionResponse,
  CreateApiKeyResponse,
  ListApiKeysResponse,
  OAuthDcrResponse,
  OAuthTokenResponse,
  PreviewTokenResponse,
  PublicConfigResponse,
  ShareLink,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { decodeJwt, SignJWT } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "./app.js";
import type {
  AuthorizationServerMetadata,
  OAuthFetchFn,
  ProtectedResourceMetadata,
} from "./auth/oauth-service.js";
import { mintPreviewToken } from "./auth/preview-token.js";
import { type ApiConfig, parseApiConfig } from "./config.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly storage: LocalFsStorageAdapter;
  readonly config: ApiConfig;
  readonly app: ReturnType<typeof createApp>;
}

const activeHarnesses: TestHarness[] = [];

async function createTestHarness(options?: {
  configOverrides?: Partial<ApiConfig>;
  fetchFn?: OAuthFetchFn;
}): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-auth-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const baseConfig = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
    API_ORIGIN: "http://localhost:4000",
    PREVIEW_ORIGIN: "http://localhost:4001",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-bytes-long",
  });
  const config: ApiConfig = { ...baseConfig, ...options?.configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
    fetchFn: options?.fetchFn,
  });

  const harness: TestHarness = { dbClient, storageDir, storage, config, app };
  activeHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const harness = activeHarnesses.pop();
    if (harness !== undefined) {
      await harness.dbClient.close();
      await rm(harness.storageDir, { recursive: true, force: true });
    }
  }
});

function jsonRequest(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...init.headers,
  };
  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
  };
  if (init.body !== undefined) {
    requestInit.body = JSON.stringify(init.body);
  }
  return new Request(`http://localhost:4000${path}`, requestInit);
}

function extractRefreshCookie(res: Response): { rawHeader: string; cookiePair: string } {
  const rawHeader = res.headers.get("set-cookie");
  expect(rawHeader).toBeTruthy();
  const headerStr = rawHeader ?? "";
  const match = /((?:__Host-)?arti_refresh)=([^;]+)/.exec(headerStr);
  expect(match?.[1]).toBeTruthy();
  return {
    rawHeader: headerStr,
    cookiePair: `${match?.[1] ?? ""}=${match?.[2] ?? ""}`,
  };
}

function computeS256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}

function sampleArtifactPayload(title: string) {
  return {
    title,
    mimeType: "text/markdown" as const,
    files: {
      "README.md": `# ${title}\n\nHello from Arti.`,
    },
  };
}

describe("Phase 03 Auth, API Keys, and OAuth 2.1 integration", () => {
  describe("AUTH_MODE=local", () => {
    it("supports zero-login workflow, returns local user from /v1/auth/me, and hides register/login", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "local" },
      });

      const configRes = await app.request("/v1/config");
      expect(configRes.status).toBe(200);
      const pubConfig = (await configRes.json()) as PublicConfigResponse;
      expect(pubConfig).toEqual({
        authMode: "local",
        registrationEnabled: true,
        previewOrigin: "http://localhost:4001",
        previewIsolation: false,
      });

      const meRes = await app.request("/v1/auth/me");
      expect(meRes.status).toBe(200);
      const me = (await meRes.json()) as AuthMeResponse;
      expect(me.mode).toBe("local");
      expect(me.user.id).toBe("local_owner");
      expect(me.user.workspaceId).toBe("wks_local");
      expect(me.scopes).toContain("artifacts:read");
      expect(me.scopes).toContain("artifacts:write");

      const createRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: sampleArtifactPayload("Local Note"),
        }),
      );
      expect(createRes.status).toBe(201);

      const listRes = await app.request("/v1/artifacts");
      expect(listRes.status).toBe(200);
      const list = (await listRes.json()) as ArtifactListResponse;
      expect(list.items).toHaveLength(1);

      const registerRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email: "a@example.com", name: "Alice", password: "password123" },
        }),
      );
      expect(registerRes.status).toBe(404);

      const loginRes = await app.request(
        jsonRequest("/v1/auth/login", {
          method: "POST",
          body: { email: "a@example.com", password: "password123" },
        }),
      );
      expect(loginRes.status).toBe(404);
    });

    it("enforces static ARTI_API_KEY when configured in local mode", async () => {
      const staticKey = "super-secret-local-api-key";
      const { app } = await createTestHarness({
        configOverrides: { authMode: "local", artiApiKey: staticKey },
      });

      const missingRes = await app.request("/v1/artifacts");
      expect(missingRes.status).toBe(401);

      const wrongRes = await app.request("/v1/artifacts", {
        headers: { Authorization: "Bearer wrong-key" },
      });
      expect(wrongRes.status).toBe(401);

      const validRes = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${staticKey}` },
      });
      expect(validRes.status).toBe(200);
    });
  });

  describe("AUTH_MODE=multi-user sessions & refresh rotation", () => {
    it("registers, logs in, resolves /v1/auth/me, rotates refresh tokens, and revokes family on replay", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const unauthRes = await app.request("/v1/artifacts");
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.headers.get("WWW-Authenticate")).toBe(
        'Bearer resource_metadata="http://localhost:4000/.well-known/oauth-protected-resource"',
      );

      const registerRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: {
            email: "alice@example.com",
            name: "Alice",
            password: "secure-password-123",
          },
        }),
      );
      expect(registerRes.status).toBe(201);
      const regCookie = extractRefreshCookie(registerRes);
      expect(regCookie.rawHeader).toContain("HttpOnly");
      expect(regCookie.rawHeader).toContain("SameSite=Lax");
      expect(regCookie.rawHeader).toContain("Path=/;");
      expect(regCookie.rawHeader).not.toContain("Secure");

      const registered = (await registerRes.json()) as AuthSessionResponse;
      expect(registered.accessToken).toBeTruthy();
      expect(registered.user.email).toBe("alice@example.com");

      const loginRes = await app.request(
        jsonRequest("/v1/auth/login", {
          method: "POST",
          body: {
            email: "alice@example.com",
            password: "secure-password-123",
          },
        }),
      );
      expect(loginRes.status).toBe(200);
      const loginCookie1 = extractRefreshCookie(loginRes);
      const loggedIn = (await loginRes.json()) as AuthSessionResponse;

      const meRes = await app.request("/v1/auth/me", {
        headers: { Authorization: `Bearer ${loggedIn.accessToken}` },
      });
      expect(meRes.status).toBe(200);
      const me = (await meRes.json()) as AuthMeResponse;
      expect(me.mode).toBe("multi-user");
      expect(me.user.id).toBe(registered.user.id);
      expect(me.user.workspaceId).toBe(registered.user.workspaceId);

      // Rotate refresh token: token1 -> token2
      const refresh1Res = await app.request("/v1/auth/refresh", {
        method: "POST",
        headers: { Cookie: loginCookie1.cookiePair },
      });
      expect(refresh1Res.status).toBe(200);
      const loginCookie2 = extractRefreshCookie(refresh1Res);
      expect(loginCookie2.cookiePair).not.toBe(loginCookie1.cookiePair);

      // Replay old token1 -> 401 and revokes entire session family
      const replayRes = await app.request("/v1/auth/refresh", {
        method: "POST",
        headers: { Cookie: loginCookie1.cookiePair },
      });
      expect(replayRes.status).toBe(401);

      // Presenting the previously valid token2 MUST now also fail with 401
      const afterReplayRes = await app.request("/v1/auth/refresh", {
        method: "POST",
        headers: { Cookie: loginCookie2.cookiePair },
      });
      expect(afterReplayRes.status).toBe(401);
    });

    it("adds Secure attribute to refresh cookie in production and clears on logout", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user", nodeEnv: "production" },
      });

      const registerRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: {
            email: "prod@example.com",
            name: "Prod User",
            password: "secure-password-123",
          },
        }),
      );
      expect(registerRes.status).toBe(201);
      const cookie = extractRefreshCookie(registerRes);
      expect(cookie.rawHeader).toContain("HttpOnly");
      expect(cookie.rawHeader).toContain("SameSite=Lax");
      // Browsers accept a __Host- cookie only with Secure, Path=/ and no Domain.
      expect(cookie.rawHeader).toMatch(/^__Host-arti_refresh=/);
      expect(cookie.rawHeader).toContain("Path=/;");
      expect(cookie.rawHeader).not.toContain("Domain");
      expect(cookie.rawHeader).toContain("Secure");

      const logoutRes = await app.request("/v1/auth/logout", {
        method: "POST",
        headers: { Cookie: cookie.cookiePair },
      });
      expect(logoutRes.status).toBe(204);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");

      const refreshAfterLogout = await app.request("/v1/auth/refresh", {
        method: "POST",
        headers: { Cookie: cookie.cookiePair },
      });
      expect(refreshAfterLogout.status).toBe(401);
    });
  });

  describe("Scoped API keys", () => {
    it("enforces scopes and immediately invalidates revoked keys", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const registerRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: {
            email: "keys@example.com",
            name: "Key Owner",
            password: "secure-password-123",
          },
        }),
      );
      expect(registerRes.status).toBe(201);
      const session = (await registerRes.json()) as AuthSessionResponse;

      const createKeyRes = await app.request(
        jsonRequest("/v1/api-keys", {
          method: "POST",
          headers: { Authorization: `Bearer ${session.accessToken}` },
          body: {
            name: "Read-only CI key",
            scopes: ["artifacts:read"],
          },
        }),
      );
      expect(createKeyRes.status).toBe(201);
      const createdKey = (await createKeyRes.json()) as CreateApiKeyResponse;
      expect(createdKey.plaintextKey.startsWith("arti_live_")).toBe(true);
      expect(createdKey.apiKey.scopes).toEqual(["artifacts:read"]);

      const listKeysRes = await app.request("/v1/api-keys", {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      expect(listKeysRes.status).toBe(200);
      const listedKeys = (await listKeysRes.json()) as ListApiKeysResponse;
      expect(listedKeys.items).toHaveLength(1);
      expect(listedKeys.items[0]?.id).toBe(createdKey.apiKey.id);

      // Read-only key can list artifacts (200)
      const readRes = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${createdKey.plaintextKey}` },
      });
      expect(readRes.status).toBe(200);

      // Read-only key cannot create artifacts (403 FORBIDDEN)
      const writeRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${createdKey.plaintextKey}` },
          body: sampleArtifactPayload("Blocked Artifact"),
        }),
      );
      expect(writeRes.status).toBe(403);
      const writeErr = (await writeRes.json()) as ApiError;
      expect(writeErr.error.code).toBe("FORBIDDEN");

      // Read-only key cannot manage API keys (403 FORBIDDEN)
      const manageRes = await app.request("/v1/api-keys", {
        headers: { Authorization: `Bearer ${createdKey.plaintextKey}` },
      });
      expect(manageRes.status).toBe(403);

      // Revoke key
      const revokeRes = await app.request(`/v1/api-keys/${createdKey.apiKey.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      expect(revokeRes.status).toBe(204);

      // Immediately rejected with 401
      const afterRevokeRes = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${createdKey.plaintextKey}` },
      });
      expect(afterRevokeRes.status).toBe(401);
    });
  });

  describe("Cross-user tenant isolation", () => {
    it("prevents User B from reading, updating, deleting, or viewing versions of User A's private artifact", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const regA = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email: "usera@example.com", name: "User A", password: "password-a-123" },
        }),
      );
      const userA = (await regA.json()) as AuthSessionResponse;

      const regB = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email: "userb@example.com", name: "User B", password: "password-b-123" },
        }),
      );
      const userB = (await regB.json()) as AuthSessionResponse;

      const createRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${userA.accessToken}` },
          body: sampleArtifactPayload("User A Secret"),
        }),
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as ArtifactDetailResponse;
      const artifactId = created.artifact.id;

      // User B sees empty list
      const listB = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      });
      expect(listB.status).toBe(200);
      expect(((await listB.json()) as ArtifactListResponse).items).toHaveLength(0);

      // User B gets 404 on GET, PATCH, DELETE, versions
      const getB = await app.request(`/v1/artifacts/${artifactId}`, {
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      });
      expect(getB.status).toBe(404);

      const patchB = await app.request(
        jsonRequest(`/v1/artifacts/${artifactId}`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${userB.accessToken}` },
          body: { title: "Hijacked" },
        }),
      );
      expect(patchB.status).toBe(404);

      const deleteB = await app.request(`/v1/artifacts/${artifactId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      });
      expect(deleteB.status).toBe(404);

      const versionsB = await app.request(`/v1/artifacts/${artifactId}/versions`, {
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      });
      expect(versionsB.status).toBe(404);

      // Public share link created by User A remains anonymously readable
      const shareRes = await app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/shares`, {
          method: "POST",
          headers: { Authorization: `Bearer ${userA.accessToken}` },
          body: { slug: "public-a-share" },
        }),
      );
      expect(shareRes.status).toBe(201);
      const share = (await shareRes.json()) as ShareLink;

      const publicRes = await app.request(`/v1/public/shares/${share.slug}`);
      expect(publicRes.status).toBe(200);
    });
  });

  describe("OAuth 2.1 Resource Server, DCR, PKCE S256, and CIMD", () => {
    it("serves RFC 9728 & RFC 8414 metadata, enforces PKCE S256, and issues usable Bearer tokens", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const prmRes = await app.request("/.well-known/oauth-protected-resource");
      expect(prmRes.status).toBe(200);
      const prm = (await prmRes.json()) as ProtectedResourceMetadata;
      expect(prm.resource).toBe("http://localhost:4000");
      expect(prm.authorization_servers).toEqual(["http://localhost:4000"]);
      expect(prm.bearer_methods_supported).toEqual(["header"]);

      const asmRes = await app.request("/.well-known/oauth-authorization-server");
      expect(asmRes.status).toBe(200);
      const asm = (await asmRes.json()) as AuthorizationServerMetadata;
      expect(asm.issuer).toBe("http://localhost:4000");
      expect(asm.code_challenge_methods_supported).toEqual(["S256"]);
      expect(asm.client_id_metadata_document_supported).toBe(true);

      // Register a user
      const regRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: { email: "oauth@example.com", name: "OAuth User", password: "oauth-password-123" },
        }),
      );
      const user = (await regRes.json()) as AuthSessionResponse;

      // Dynamic Client Registration (RFC 7591)
      const redirectUri = "https://client.example.com/callback";
      const dcrRes = await app.request(
        jsonRequest("/oauth/register", {
          method: "POST",
          body: {
            client_name: "Test MCP Agent",
            redirect_uris: [redirectUri],
          },
        }),
      );
      expect(dcrRes.status).toBe(201);
      const dcr = (await dcrRes.json()) as OAuthDcrResponse;
      expect(dcr.client_id).toBeTruthy();

      const codeVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-extra-entropy-12345";
      const codeChallenge = computeS256Challenge(codeVerifier);

      // Reject plain PKCE
      const plainParams = new URLSearchParams({
        response_type: "code",
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        scope: "artifacts:read",
        code_challenge: codeVerifier,
        code_challenge_method: "plain",
      });
      const plainRes = await app.request(`/oauth/authorize?${plainParams.toString()}`);
      expect(plainRes.status).toBe(400);

      // Valid S256 consent preview
      const validParams = new URLSearchParams({
        response_type: "code",
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        scope: "artifacts:read",
        state: "state-123",
        resource: "http://localhost:4000",
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      const previewRes = await app.request(`/oauth/authorize?${validParams.toString()}`);
      expect(previewRes.status).toBe(200);

      // Unauthenticated POST /oauth/authorize -> 401 with WWW-Authenticate
      const unauthApproveRes = await app.request(
        jsonRequest("/oauth/authorize", {
          method: "POST",
          body: {
            client_id: dcr.client_id,
            redirect_uri: redirectUri,
            scope: "artifacts:read",
            state: "state-123",
            resource: "http://localhost:4000",
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
          },
        }),
      );
      expect(unauthApproveRes.status).toBe(401);
      expect(unauthApproveRes.headers.get("WWW-Authenticate")).toBe(
        'Bearer resource_metadata="http://localhost:4000/.well-known/oauth-protected-resource"',
      );

      // Authenticated POST /oauth/authorize -> 200 JSON { code, state, redirectTo }
      const approveRes = await app.request(
        jsonRequest("/oauth/authorize", {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: {
            client_id: dcr.client_id,
            redirect_uri: redirectUri,
            scope: "artifacts:read",
            state: "state-123",
            resource: "http://localhost:4000",
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
          },
        }),
      );
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as {
        code: string;
        state: string | null;
        redirectTo: string;
      };
      expect(approved.code).toBeTruthy();
      expect(approved.state).toBe("state-123");
      expect(approved.redirectTo).toContain(`code=${encodeURIComponent(approved.code)}`);

      // Reject wrong code_verifier
      const wrongVerifierBody = new URLSearchParams({
        grant_type: "authorization_code",
        code: approved.code,
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        resource: "http://localhost:4000",
        code_verifier: "completely-wrong-verifier",
      });
      const wrongTokenRes = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: wrongVerifierBody.toString(),
      });
      expect(wrongTokenRes.status).toBe(400);
      const wrongTokenErr = (await wrongTokenRes.json()) as {
        readonly error: string;
        readonly error_description?: string;
      };
      expect(wrongTokenErr.error).toBe("invalid_grant");

      // Exchange code with valid PKCE verifier (form-urlencoded)
      const tokenBody = new URLSearchParams({
        grant_type: "authorization_code",
        code: approved.code,
        client_id: dcr.client_id,
        redirect_uri: redirectUri,
        resource: "http://localhost:4000",
        code_verifier: codeVerifier,
      });
      const tokenRes = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenBody.toString(),
      });
      expect(tokenRes.status).toBe(200);
      const tokens = (await tokenRes.json()) as OAuthTokenResponse;
      expect(tokens.token_type).toBe("Bearer");
      expect(tokens.access_token).toBeTruthy();

      // Use OAuth Bearer token to access /v1/artifacts (read allowed, write forbidden)
      const listRes = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      expect(listRes.status).toBe(200);

      const writeRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${tokens.access_token}` },
          body: sampleArtifactPayload("Should Be Forbidden"),
        }),
      );
      expect(writeRes.status).toBe(403);

      // Revoke OAuth token
      const revokeRes = await app.request("/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: tokens.access_token }).toString(),
      });
      expect(revokeRes.status).toBe(200);

      const afterRevokeRes = await app.request("/v1/artifacts", {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      expect(afterRevokeRes.status).toBe(401);
    });

    it("rotates OAuth refresh tokens with optional/Basic client_id, grace window, RFC 6749 errors, and MCP resource", async () => {
      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const regRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: {
            email: "refresh@example.com",
            name: "Refresh User",
            password: "oauth-password-123",
          },
        }),
      );
      const regBody = (await regRes.json()) as AuthSessionResponse;

      const dcrRes = await app.request(
        jsonRequest("/oauth/register", {
          method: "POST",
          body: {
            client_name: "MCP Refresh Client",
            redirect_uris: ["http://localhost:9999/cb"],
            grant_types: ["authorization_code", "refresh_token"],
          },
        }),
      );
      const dcr = (await dcrRes.json()) as { readonly client_id: string };

      const codeVerifier = "refresh-pkce-verifier-string-0123456789abcdef";
      const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
      const mcpResource = "http://localhost:4002/mcp";

      const approveRes = await app.request(
        jsonRequest("/oauth/authorize", {
          method: "POST",
          headers: { Authorization: `Bearer ${regBody.accessToken}` },
          body: {
            response_type: "code",
            client_id: dcr.client_id,
            redirect_uri: "http://localhost:9999/cb",
            scope: "artifacts:read artifacts:write",
            resource: mcpResource,
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
          },
        }),
      );
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as { readonly code: string };

      const tokenRes = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: approved.code,
          client_id: dcr.client_id,
          redirect_uri: "http://localhost:9999/cb",
          resource: mcpResource,
          code_verifier: codeVerifier,
        }).toString(),
      });
      expect(tokenRes.status).toBe(200);
      const tokens1 = (await tokenRes.json()) as OAuthTokenResponse;
      const refresh1 = tokens1.refresh_token ?? "";
      expect(refresh1.length).toBeGreaterThan(0);

      // Token bound to MCP resource (http://localhost:4002/mcp) works on /v1/auth/me and /v1/artifacts
      const meRes = await app.request("/v1/auth/me", {
        headers: { Authorization: `Bearer ${tokens1.access_token}` },
      });
      expect(meRes.status).toBe(200);

      // 1) Refresh with client_id omitted (valid RFC 6749 public client behavior)
      const refresh1Res = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refresh1,
        }).toString(),
      });
      expect(refresh1Res.status).toBe(200);
      const tokens2 = (await refresh1Res.json()) as OAuthTokenResponse;
      const refresh2 = tokens2.refresh_token ?? "";
      expect(tokens2.access_token).not.toBe(tokens1.access_token);
      expect(refresh2.length).toBeGreaterThan(0);
      expect(refresh2).not.toBe(refresh1);

      // 2) Concurrent/grace-window retry with tokens1.refresh_token returns tokens2 cleanly
      const graceRetryRes = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refresh1,
          client_id: dcr.client_id,
        }).toString(),
      });
      expect(graceRetryRes.status).toBe(200);
      const graceTokens = (await graceRetryRes.json()) as OAuthTokenResponse;
      expect(graceTokens.access_token).toBe(tokens2.access_token);
      expect(graceTokens.refresh_token).toBe(refresh2);

      // 3) Refresh with client_id via Authorization: Basic header
      const basicAuth = Buffer.from(`${dcr.client_id}:`, "utf8").toString("base64");
      const refresh2Res = await app.request("/oauth/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${basicAuth}`,
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refresh2,
        }).toString(),
      });
      expect(refresh2Res.status).toBe(200);
      const tokens3 = (await refresh2Res.json()) as OAuthTokenResponse;
      expect(tokens3.access_token).not.toBe(tokens2.access_token);

      // 4) Unknown refresh token returns RFC 6749 §5.2 400 { error: "invalid_grant" }
      const badRefreshRes = await app.request("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: "non-existent-refresh-token",
        }).toString(),
      });
      expect(badRefreshRes.status).toBe(400);
      const badRefreshBody = (await badRefreshRes.json()) as { readonly error: string };
      expect(badRefreshBody.error).toBe("invalid_grant");
    });

    it("resolves mocked HTTPS CIMD metadata and rejects non-HTTPS or loopback SSRF URLs", async () => {
      const cimdClientId = "https://agent.example.com/oauth/client.json";
      const cimdRedirectUri = "https://agent.example.com/callback";

      const mockFetch: OAuthFetchFn = async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === cimdClientId) {
          return new Response(
            JSON.stringify({
              client_id: cimdClientId,
              client_name: "Mocked CIMD Agent",
              redirect_uris: [cimdRedirectUri],
              grant_types: ["authorization_code", "refresh_token"],
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          );
        }
        return new Response("Not Found", { status: 404 });
      };

      const { app } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
        fetchFn: mockFetch,
      });

      const challenge = computeS256Challenge("cimd-pkce-verifier-12345678901234567890");

      // Valid HTTPS CIMD resolves cleanly
      const validCimdParams = new URLSearchParams({
        response_type: "code",
        client_id: cimdClientId,
        redirect_uri: cimdRedirectUri,
        scope: "artifacts:read",
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      const validCimdRes = await app.request(`/oauth/authorize?${validCimdParams.toString()}`);
      expect(validCimdRes.status).toBe(200);
      const cimdConsent = (await validCimdRes.json()) as {
        client_id: string;
        client_name: string;
      };
      expect(cimdConsent.client_id).toBe(cimdClientId);
      expect(cimdConsent.client_name).toBe("Mocked CIMD Agent");

      // Non-HTTPS CIMD rejected
      const httpParams = new URLSearchParams({
        response_type: "code",
        client_id: "http://agent.example.com/oauth/client.json",
        redirect_uri: cimdRedirectUri,
        scope: "artifacts:read",
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      const httpRes = await app.request(`/oauth/authorize?${httpParams.toString()}`);
      expect(httpRes.status).toBe(400);

      // Loopback IP SSRF rejected
      const loopbackParams = new URLSearchParams({
        response_type: "code",
        client_id: "https://127.0.0.1/oauth/client.json",
        redirect_uri: cimdRedirectUri,
        scope: "artifacts:read",
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      const loopbackRes = await app.request(`/oauth/authorize?${loopbackParams.toString()}`);
      expect(loopbackRes.status).toBe(400);
    });
  });

  describe("Signed preview capability tokens", () => {
    it("mints scoped preview tokens, serves matching artifact/version, blocks cross-version/cross-artifact (403) and mutations (401)", async () => {
      const { app, config } = await createTestHarness({
        configOverrides: { authMode: "multi-user" },
      });

      const regRes = await app.request(
        jsonRequest("/v1/auth/register", {
          method: "POST",
          body: {
            email: "preview@example.com",
            name: "Preview Owner",
            password: "preview-password-123",
          },
        }),
      );
      expect(regRes.status).toBe(201);
      const user = (await regRes.json()) as AuthSessionResponse;

      // Create Artifact A (v1)
      const createARes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: sampleArtifactPayload("Artifact A"),
        }),
      );
      expect(createARes.status).toBe(201);
      const artifactA = (await createARes.json()) as ArtifactDetailResponse;

      // Create Artifact A v2
      const createAv2Res = await app.request(
        jsonRequest(`/v1/artifacts/${artifactA.artifact.id}/versions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: {
            files: {
              "README.md": "# Artifact A v2\n\nUpdated content.",
            },
          },
        }),
      );
      expect(createAv2Res.status).toBe(201);

      // Create Artifact B (v1)
      const createBRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: sampleArtifactPayload("Artifact B"),
        }),
      );
      expect(createBRes.status).toBe(201);
      const artifactB = (await createBRes.json()) as ArtifactDetailResponse;

      // Mint a preview token strictly for Artifact A v1
      const mintRes = await app.request(
        jsonRequest(`/v1/artifacts/${artifactA.artifact.id}/preview-token`, {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: { version: 1 },
        }),
      );
      expect(mintRes.status).toBe(200);
      expect(mintRes.headers.get("cache-control")).toBe("no-store");
      const minted = (await mintRes.json()) as PreviewTokenResponse;
      expect(minted.artifactId).toBe(artifactA.artifact.id);
      expect(minted.versionNumber).toBe(1);
      expect(minted.token).toBeTruthy();
      expect(minted.previewUrl).toBe(
        `http://localhost:4001/p/${artifactA.artifact.id}/1?token=${minted.token}`,
      );
      const decodedMinted = decodeJwt(minted.token);
      expect((decodedMinted.exp as number) - (decodedMinted.iat as number)).toBeLessThanOrEqual(
        300,
      );

      // Minting without explicit version resolves "latest" to exact integer version 2
      const mintLatestRes = await app.request(
        jsonRequest(`/v1/artifacts/${artifactA.artifact.id}/preview-token`, {
          method: "POST",
          headers: { Authorization: `Bearer ${user.accessToken}` },
          body: {},
        }),
      );
      expect(mintLatestRes.status).toBe(200);
      const mintedLatest = (await mintLatestRes.json()) as PreviewTokenResponse;
      expect(mintedLatest.versionNumber).toBe(2);
      expect(mintedLatest.previewUrl).toBe(
        `http://localhost:4001/p/${artifactA.artifact.id}/2?token=${mintedLatest.token}`,
      );

      // Token works for Artifact A v1 via Authorization header
      const manifestRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(manifestRes.status).toBe(200);
      const manifest = (await manifestRes.json()) as {
        artifact: { id: string };
        version: { versionNumber: number };
        files: Array<{ path: string }>;
      };
      expect(manifest.artifact.id).toBe(artifactA.artifact.id);
      expect(manifest.version.versionNumber).toBe(1);
      expect(manifest.files.map((f) => f.path)).toEqual(["README.md"]);

      // Token works for Artifact A v1 file fetch via ?token= query param
      const fileRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1/files/README.md?token=${encodeURIComponent(minted.token)}`,
      );
      expect(fileRes.status).toBe(200);
      expect(await fileRes.text()).toContain("# Artifact A");

      // Token for A v1 returns 403 for A v2 (manifest & file)
      const wrongVersionRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/2`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(wrongVersionRes.status).toBe(403);

      const wrongVersionLatestRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/latest`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(wrongVersionLatestRes.status).toBe(403);

      const wrongVersionFileRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/2/files/README.md`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(wrongVersionFileRes.status).toBe(403);

      // Token for A v1 returns 403 for Artifact B v1 (manifest & file)
      const wrongArtifactRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactB.artifact.id}/versions/1`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(wrongArtifactRes.status).toBe(403);

      const wrongArtifactFileRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactB.artifact.id}/versions/1/files/README.md`,
        {
          headers: { Authorization: `Bearer ${minted.token}` },
        },
      );
      expect(wrongArtifactFileRes.status).toBe(403);

      // Token returns 401 if presented to mutation endpoint POST /v1/artifacts
      const mutationRes = await app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { Authorization: `Bearer ${minted.token}` },
          body: sampleArtifactPayload("Should Be Rejected"),
        }),
      );
      expect(mutationRes.status).toBe(401);

      // Missing token or regular user access token returns 401 on internal preview route
      const noTokenRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1`,
      );
      expect(noTokenRes.status).toBe(401);

      const accessTokenOnPreviewRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1`,
        {
          headers: { Authorization: `Bearer ${user.accessToken}` },
        },
      );
      expect(accessTokenOnPreviewRes.status).toBe(401);

      // Expired preview token returns 401
      const nowSeconds = Math.floor(Date.now() / 1000);
      const expiredPreviewToken = await new SignJWT({
        purpose: "preview",
        artifactId: artifactA.artifact.id,
        versionNumber: 1,
        workspaceId: user.user.workspaceId,
      })
        .setProtectedHeader({ alg: "HS256", typ: "JWT" })
        .setIssuedAt(nowSeconds - 600)
        .setExpirationTime(nowSeconds - 60)
        .sign(new TextEncoder().encode(config.jwtSecret));
      const expiredPreviewRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1`,
        {
          headers: { Authorization: `Bearer ${expiredPreviewToken}` },
        },
      );
      expect(expiredPreviewRes.status).toBe(401);

      // Wrong-workspace preview token cannot read Artifact A (404 workspace isolation)
      const wrongWorkspaceToken = await mintPreviewToken(
        {
          artifactId: artifactA.artifact.id,
          versionNumber: 1,
          workspaceId: "ws_other_workspace_id",
        },
        config.jwtSecret,
      );
      const wrongWorkspaceRes = await app.request(
        `/v1/internal/preview/artifacts/${artifactA.artifact.id}/versions/1`,
        {
          headers: { Authorization: `Bearer ${wrongWorkspaceToken.token}` },
        },
      );
      expect(wrongWorkspaceRes.status).toBe(404);
    });
  });
});
