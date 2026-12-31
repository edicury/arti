import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDeliveryGatedWorkflow } from "@arti/shared";
import { describe, expect, it } from "vitest";
import { buildDefaultRuntimeCapabilities, type FetchFn } from "./api-client.js";
import { createMcpApp } from "./app.js";
import { buildAssetUploadCommand, describeUnsupportedAssetPath } from "./asset-upload.js";
import { type McpConfig, parseMcpConfig } from "./config.js";
import { ARTI_TOOL_NAMES, RUNTIME_CAPABILITIES_URI } from "./tools.js";

const NOW = "2026-01-15T12:00:00.000Z";
const SHA = "a".repeat(64);
const ARTIFACT_ID = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
const VERSION_1_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
const VERSION_2_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V2";
const VERSION_3_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V3";
const WORKSPACE_ID = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
const FOLDER_ID = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F1";
const CHILD_FOLDER_ID = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F2";
const BOARD_ID = "brd_01HZX8K3J5M7N9P2Q4R6S8T0B1";
const CARD_ID = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C1";

const SAMPLE_BOARD_SUMMARY = {
  id: BOARD_ID,
  workspaceId: WORKSPACE_ID,
  ownerId: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  folderId: FOLDER_ID,
  title: "Phase 2 Delivery Board",
  description: "Tracks Phase 2 implementation cards",
  specArtifactId: ARTIFACT_ID,
  visibility: "private",
  slug: null,
  createdAt: NOW,
  updatedAt: NOW,
  deletedAt: null,
  cardCounts: {
    backlog: 1,
    ready: 2,
    in_progress: 1,
    needs_input: 1,
    in_review: 0,
    done: 0,
  },
  needsInputCount: 1,
} as const;

const SAMPLE_BOARD_CARD = {
  id: CARD_ID,
  boardId: BOARD_ID,
  column: "ready",
  position: 0,
  title: "Implement MCP board tools",
  description: "Add 9 board tools to HTTP and stdio MCP",
  priority: "p1",
  tags: ["mcp", "boards"],
  claimedBy: null,
  claimedAt: null,
  leaseExpiresAt: null,
  agentStatus: "idle",
  progressNote: null,
  inputRequest: {
    question: "Should claim_card default leaseSeconds to 900?",
    kind: "approval",
    options: ["Yes (900s)", "Use 1800s"],
    answer: "Yes (900s)",
    answeredBy: "Edison",
    answeredAt: NOW,
  },
  linkedArtifactIds: [ARTIFACT_ID],
  externalLinks: [],
  specPhaseId: "phase-2a",
  createdAt: NOW,
  updatedAt: NOW,
} as const;

const SAMPLE_FOLDER = {
  id: FOLDER_ID,
  workspaceId: WORKSPACE_ID,
  parentId: null,
  name: "Reports",
  slug: null,
  visibility: "private",
  createdBy: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  createdAt: NOW,
  updatedAt: NOW,
} as const;

const SAMPLE_CHILD_FOLDER = {
  id: CHILD_FOLDER_ID,
  workspaceId: WORKSPACE_ID,
  parentId: FOLDER_ID,
  name: "Q1",
  slug: null,
  visibility: "private",
  createdBy: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  createdAt: NOW,
  updatedAt: NOW,
} as const;

const SAMPLE_ARTIFACT = {
  id: ARTIFACT_ID,
  workspaceId: WORKSPACE_ID,
  ownerId: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  folderId: null,
  title: "Sales Dashboard",
  description: "Interactive sales dashboard",
  mimeType: "application/vnd.arti.react",
  entrypoint: "App.tsx",
  visibility: "private",
  tags: ["sales", "dashboard"],
  latestVersionNumber: 1,
  latestVersionId: VERSION_1_ID,
  slug: null,
  publishedVersionId: null,
  forkCount: 0,
  forkedFromArtifactId: null,
  forkedFromVersionId: null,
  deletedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
} as const;

const SAMPLE_VERSION_1 = {
  id: VERSION_1_ID,
  artifactId: ARTIFACT_ID,
  versionNumber: 1,
  parentVersionId: null,
  treeHash: SHA,
  changeSummary: "Initial commit",
  totalBytes: 128,
  fileCount: 1,
  createdBy: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  createdAt: NOW,
} as const;

const SAMPLE_VERSION_2 = {
  ...SAMPLE_VERSION_1,
  id: VERSION_2_ID,
  versionNumber: 2,
  parentVersionId: VERSION_1_ID,
  changeSummary: "Updated heading",
} as const;

const SAMPLE_VERSION_3 = {
  ...SAMPLE_VERSION_1,
  id: VERSION_3_ID,
  versionNumber: 3,
  parentVersionId: VERSION_2_ID,
  changeSummary: "Reverted to v1",
} as const;

const SAMPLE_FILE = {
  versionId: VERSION_1_ID,
  path: "App.tsx",
  blobSha256: SHA,
  sizeBytes: 128,
  mimeType: "text/typescript",
} as const;

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
  readonly body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMockFetch(options?: {
  readonly validateFails?: boolean;
  readonly inspectorScreenshotBase64?: string;
  readonly rejectBearerTokens?: readonly string[];
}): {
  readonly fetchFn: FetchFn;
  readonly calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];

  const fetchFn: FetchFn = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const authorization = headers.get("authorization");
    let body: unknown;
    if (typeof init?.body === "string" && init.body.length > 0) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }

    calls.push({ url, method, authorization, body });

    const parsedUrl = new URL(url);
    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/v1/auth/me") {
      const token = authorization?.replace(/^Bearer\s+/i, "").trim() ?? "";
      if (options?.rejectBearerTokens?.includes(token)) {
        return jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Invalid or expired OAuth access token" } },
          401,
        );
      }
      return jsonResponse({
        mode: "multi-user",
        user: {
          id: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
          email: "test@example.com",
          name: "Test User",
          workspaceId: "wks_test",
          createdAt: NOW,
        },
        scopes: ["artifacts:read", "artifacts:write"],
      });
    }

    if (method === "POST" && pathname === "/v1/artifacts") {
      const payload = (body ?? {}) as { readonly folderId?: string | null };
      return jsonResponse(
        {
          artifact: {
            ...SAMPLE_ARTIFACT,
            folderId: payload.folderId ?? null,
          },
          latestVersion: SAMPLE_VERSION_1,
          files: [SAMPLE_FILE],
        },
        201,
      );
    }

    if (method === "GET" && pathname === "/v1/artifacts") {
      return jsonResponse({
        items: [SAMPLE_ARTIFACT],
        nextCursor: null,
        hasMore: false,
      });
    }

    if (method === "GET" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
      return jsonResponse({
        artifact: SAMPLE_ARTIFACT,
        latestVersion: SAMPLE_VERSION_1,
        files: [SAMPLE_FILE],
      });
    }

    if (method === "PATCH" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
      const patch = (body ?? {}) as {
        readonly title?: string;
        readonly folderId?: string | null;
      };
      return jsonResponse({
        ...SAMPLE_ARTIFACT,
        title: patch.title ?? SAMPLE_ARTIFACT.title,
        folderId: patch.folderId !== undefined ? patch.folderId : SAMPLE_ARTIFACT.folderId,
        latestVersionNumber: 2,
        latestVersionId: VERSION_2_ID,
      });
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/versions`) {
      return jsonResponse(
        {
          version: SAMPLE_VERSION_2,
          files: [{ ...SAMPLE_FILE, versionId: VERSION_2_ID }],
        },
        201,
      );
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/restore`) {
      return jsonResponse(
        {
          version: SAMPLE_VERSION_3,
          files: [{ ...SAMPLE_FILE, versionId: VERSION_3_ID }],
        },
        201,
      );
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/publish`) {
      return jsonResponse({
        artifact: {
          ...SAMPLE_ARTIFACT,
          visibility: "public",
          slug: "sales-dashboard",
          publishedVersionId: VERSION_1_ID,
        },
        publishedVersionId: VERSION_1_ID,
        slug: "sales-dashboard",
        publicUrl: "http://localhost:5173/s/sales-dashboard",
        embedUrl: "http://localhost:5173/embed/sales-dashboard",
      });
    }

    if (method === "DELETE" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
      return new Response(null, { status: 204 });
    }

    if (method === "POST" && pathname === "/v1/folders") {
      const payload = (body ?? {}) as {
        readonly name?: string;
        readonly parentId?: string | null;
        readonly visibility?: "private" | "unlisted" | "public";
        readonly slug?: string;
      };
      return jsonResponse(
        {
          ...SAMPLE_FOLDER,
          name: payload.name ?? SAMPLE_FOLDER.name,
          parentId: payload.parentId ?? null,
          visibility: payload.visibility ?? "private",
          slug: payload.slug ?? null,
        },
        201,
      );
    }

    if (method === "GET" && pathname === "/v1/folders") {
      return jsonResponse({
        items: [
          { ...SAMPLE_FOLDER, artifactCount: 2 },
          { ...SAMPLE_CHILD_FOLDER, artifactCount: 1 },
        ],
      });
    }

    if (method === "PATCH" && pathname === `/v1/folders/${FOLDER_ID}`) {
      const patch = (body ?? {}) as {
        readonly name?: string;
        readonly parentId?: string | null;
        readonly visibility?: "private" | "unlisted" | "public";
        readonly slug?: string | null;
      };
      return jsonResponse({
        ...SAMPLE_FOLDER,
        name: patch.name ?? SAMPLE_FOLDER.name,
        parentId: patch.parentId !== undefined ? patch.parentId : SAMPLE_FOLDER.parentId,
        visibility: patch.visibility ?? SAMPLE_FOLDER.visibility,
        slug: patch.slug !== undefined ? patch.slug : SAMPLE_FOLDER.slug,
      });
    }

    if (method === "DELETE" && pathname === `/v1/folders/${FOLDER_ID}`) {
      return new Response(null, { status: 204 });
    }

    if (method === "POST" && pathname === `/v1/folders/${FOLDER_ID}/publish`) {
      const payload = (body ?? {}) as {
        readonly visibility?: "public" | "unlisted";
        readonly slug?: string;
      };
      const visibility = payload.visibility ?? "unlisted";
      const slug = payload.slug ?? "reports-2026";
      return jsonResponse({
        folder: {
          ...SAMPLE_FOLDER,
          visibility,
          slug,
        },
        slug,
        publicUrl: `http://localhost:5173/f/${slug}`,
      });
    }

    if (method === "GET" && pathname === "/v1/boards") {
      return jsonResponse({ items: [SAMPLE_BOARD_SUMMARY] });
    }

    if (method === "POST" && pathname === "/v1/boards") {
      const payload = (body ?? {}) as {
        readonly title?: string;
        readonly description?: string | null;
        readonly folderId?: string | null;
        readonly specArtifactId?: string | null;
      };
      return jsonResponse(
        {
          ...SAMPLE_BOARD_SUMMARY,
          title: payload.title ?? SAMPLE_BOARD_SUMMARY.title,
          description:
            payload.description !== undefined
              ? payload.description
              : SAMPLE_BOARD_SUMMARY.description,
          folderId: payload.folderId !== undefined ? payload.folderId : null,
          specArtifactId: payload.specArtifactId !== undefined ? payload.specArtifactId : null,
        },
        201,
      );
    }

    if (method === "GET" && pathname === `/v1/boards/${BOARD_ID}`) {
      return jsonResponse({
        board: SAMPLE_BOARD_SUMMARY,
        cards: [SAMPLE_BOARD_CARD],
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards`) {
      const payload = (body ?? {}) as {
        readonly title?: string;
        readonly column?: string;
        readonly priority?: string;
        readonly tags?: string[];
      };
      return jsonResponse(
        {
          ...SAMPLE_BOARD_CARD,
          title: payload.title ?? SAMPLE_BOARD_CARD.title,
          column: payload.column ?? "backlog",
          priority: payload.priority ?? "p2",
          tags: payload.tags ?? [],
        },
        201,
      );
    }

    if (method === "PATCH" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}`) {
      const patch = (body ?? {}) as {
        readonly title?: string;
        readonly column?: string;
        readonly progressNote?: string | null;
        readonly agentStatus?: string;
      };
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        title: patch.title ?? SAMPLE_BOARD_CARD.title,
        column: patch.column ?? SAMPLE_BOARD_CARD.column,
        progressNote:
          patch.progressNote !== undefined ? patch.progressNote : SAMPLE_BOARD_CARD.progressNote,
        agentStatus: patch.agentStatus ?? SAMPLE_BOARD_CARD.agentStatus,
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/claim`) {
      const payload = (body ?? {}) as { readonly agentName?: string };
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        column: "in_progress",
        claimedBy: payload.agentName ?? "worker-1",
        claimedAt: NOW,
        leaseExpiresAt: NOW,
        agentStatus: "working",
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/claim-next`) {
      const payload = (body ?? {}) as { readonly agentName?: string };
      return jsonResponse({
        card: {
          ...SAMPLE_BOARD_CARD,
          column: "in_progress",
          claimedBy: payload.agentName ?? "worker-1",
          claimedAt: NOW,
          leaseExpiresAt: NOW,
          agentStatus: "working",
        },
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/heartbeat`) {
      const payload = (body ?? {}) as {
        readonly agentName?: string;
        readonly progressNote?: string | null;
      };
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        column: "in_progress",
        claimedBy: payload.agentName ?? "worker-1",
        leaseExpiresAt: NOW,
        agentStatus: "working",
        progressNote: payload.progressNote ?? "Still running tests",
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/release`) {
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        column: "ready",
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
        agentStatus: "idle",
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/request-input`) {
      const payload = (body ?? {}) as {
        readonly question?: string;
        readonly kind?: string;
        readonly options?: string[];
      };
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        column: "needs_input",
        agentStatus: "waiting_input",
        inputRequest: {
          question: payload.question ?? "Need clarification",
          kind: payload.kind ?? "text",
          ...(payload.options !== undefined ? { options: payload.options } : {}),
        },
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/submit-review`) {
      const payload = (body ?? {}) as {
        readonly linkedArtifactIds?: string[];
        readonly externalLinks?: Array<{ readonly label: string; readonly url: string }>;
      };
      return jsonResponse({
        ...SAMPLE_BOARD_CARD,
        column: "in_review",
        agentStatus: "idle",
        linkedArtifactIds: payload.linkedArtifactIds ?? SAMPLE_BOARD_CARD.linkedArtifactIds,
        externalLinks: payload.externalLinks ?? [],
      });
    }

    if (method === "POST" && pathname === `/v1/boards/${BOARD_ID}/sync-spec`) {
      return jsonResponse({
        syncedCount: 2,
        createdCount: 1,
        updatedCount: 1,
        cards: [SAMPLE_BOARD_CARD],
      });
    }

    if (method === "POST" && pathname === "/v1/artifacts/validate") {
      if (options?.validateFails === true) {
        return jsonResponse(
          {
            error: {
              code: "UNPROCESSABLE_ENTITY",
              message: "Compilation failed: Unexpected token at App.tsx:3:12",
              details: {
                diagnostics: [
                  {
                    severity: "error",
                    file: "App.tsx",
                    line: 3,
                    column: 12,
                    message: "Unexpected token",
                  },
                ],
              },
            },
          },
          422,
        );
      }
      return jsonResponse({
        ok: true,
        durationMs: 14,
        diagnostics: [],
        resolvedImports: ["react", "lucide-react"],
      });
    }

    if (method === "GET" && pathname === "/v1/runtime/capabilities") {
      return jsonResponse(buildDefaultRuntimeCapabilities());
    }

    if (method === "POST" && pathname === "/inspect") {
      return jsonResponse({
        status: "ok",
        artifactId: ARTIFACT_ID,
        version: 1,
        consoleErrors: [],
        uncaughtExceptions: [],
        networkErrors: [],
        domBounds: { width: 1280, height: 720 },
        durationMs: 240,
        ...(options?.inspectorScreenshotBase64 !== undefined
          ? { screenshotBase64: options.inspectorScreenshotBase64 }
          : {}),
      });
    }

    return jsonResponse(
      { error: { code: "NOT_FOUND", message: `Unhandled mock route: ${method} ${pathname}` } },
      404,
    );
  };

  return { fetchFn, calls };
}

function makeConfig(overrides?: Partial<McpConfig>): McpConfig {
  const base = parseMcpConfig({});
  return {
    ...base,
    ...overrides,
  };
}

interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id?: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

async function mcpPost(
  app: ReturnType<typeof createMcpApp>,
  payload: Record<string, unknown>,
  headers?: Readonly<Record<string, string>>,
): Promise<{ readonly response: Response; readonly json: JsonRpcResponse | null }> {
  const response = await app.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(payload),
  });

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/json")) {
    const json = (await response.json()) as JsonRpcResponse;
    return { response, json };
  }

  return { response, json: null };
}

async function initializeSession(
  app: ReturnType<typeof createMcpApp>,
  headers?: Readonly<Record<string, string>>,
): Promise<string> {
  const { response, json } = await mcpPost(
    app,
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "arti-test-client", version: "1.0.0" },
      },
    },
    headers,
  );

  expect(response.status).toBe(200);
  expect(json?.result).toBeDefined();

  const sessionId = response.headers.get("mcp-session-id");
  expect(sessionId).toBeTruthy();

  const notify = await mcpPost(
    app,
    {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    },
    {
      ...headers,
      "Mcp-Session-Id": sessionId ?? "",
    },
  );
  expect(notify.response.status).toBe(202);

  return sessionId ?? "";
}

describe("@arti/mcp Streamable HTTP server", () => {
  it("serves GET /health and RFC 9728 /.well-known/oauth-protected-resource", async () => {
    const { fetchFn } = createMockFetch();
    const config = makeConfig();
    const app = createMcpApp({ config, fetchFn });

    const healthRes = await app.request("/health");
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: "ok", service: "mcp" });

    const metaRes = await app.request("/.well-known/oauth-protected-resource");
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      readonly resource: string;
      readonly authorization_servers: readonly string[];
      readonly bearer_methods_supported: readonly string[];
      readonly scopes_supported: readonly string[];
    };
    expect(meta.resource).toBe("http://localhost:4002/mcp");
    expect(meta.authorization_servers).toEqual(["http://localhost:4000"]);
    expect(meta.bearer_methods_supported).toEqual(["header"]);
    expect(meta.scopes_supported).toContain("artifacts:read");
    expect(meta.scopes_supported).toContain("artifacts:write");
  });

  it("blocks DNS-rebinding Origin headers with 403 and allows localhost/configured origins", async () => {
    const { fetchFn } = createMockFetch();
    const config = makeConfig({
      allowedOrigins: ["https://studio.arti.example"],
    });
    const app = createMcpApp({ config, fetchFn });

    const blocked = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "evil", version: "1.0.0" },
        },
      },
      { Origin: "https://evil.example" },
    );
    expect(blocked.response.status).toBe(403);

    const allowedLocal = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "local", version: "1.0.0" },
        },
      },
      { Origin: "http://localhost:5173" },
    );
    expect(allowedLocal.response.status).toBe(200);

    const allowedConfigured = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "studio", version: "1.0.0" },
        },
      },
      { Origin: "https://studio.arti.example" },
    );
    expect(allowedConfigured.response.status).toBe(200);
  });

  it("enforces OAuth 2.1 Bearer auth with RFC 9728 WWW-Authenticate challenge in multi-user mode", async () => {
    const { fetchFn, calls } = createMockFetch({
      rejectBearerTokens: ["expired_oauth_token_xyz"],
    });
    const config = makeConfig({ authMode: "multi-user" });
    const app = createMcpApp({ config, fetchFn });

    const suffixedMetaRes = await app.request("/.well-known/oauth-protected-resource/mcp");
    expect(suffixedMetaRes.status).toBe(200);

    const unauth = await mcpPost(app, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "client", version: "1.0.0" },
      },
    });
    expect(unauth.response.status).toBe(401);
    const wwwAuth = unauth.response.headers.get("www-authenticate");
    expect(wwwAuth).toContain(
      'Bearer resource_metadata="http://localhost:4002/.well-known/oauth-protected-resource"',
    );

    // Expired/rejected Bearer token must return 401 + error="invalid_token" so MCP clients trigger refresh_token
    const expiredRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "client", version: "1.0.0" },
        },
      },
      { Authorization: "Bearer expired_oauth_token_xyz" },
    );
    expect(expiredRes.response.status).toBe(401);
    const expiredWwwAuth = expiredRes.response.headers.get("www-authenticate");
    expect(expiredWwwAuth).toContain('error="invalid_token"');
    expect(expiredWwwAuth).toContain(
      'resource_metadata="http://localhost:4002/.well-known/oauth-protected-resource"',
    );

    const authHeaders = { Authorization: "Bearer arti_sk_test_token_123" };
    const sessionId = await initializeSession(app, authHeaders);

    const listRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_artifacts", arguments: {} },
      },
      { ...authHeaders, "Mcp-Session-Id": sessionId },
    );
    expect(listRes.response.status).toBe(200);
    expect(calls.some((c) => c.authorization === "Bearer arti_sk_test_token_123")).toBe(true);
  });

  it("lists all canonical tools with annotations and reads arti://runtime/capabilities resource", async () => {
    const { fetchFn } = createMockFetch();
    const app = createMcpApp({ config: makeConfig(), fetchFn });
    const sessionId = await initializeSession(app);

    const toolsRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      { "Mcp-Session-Id": sessionId },
    );
    expect(toolsRes.response.status).toBe(200);
    const tools = (toolsRes.json?.result?.tools ?? []) as Array<{
      readonly name: string;
      readonly annotations?: {
        readonly readOnlyHint?: boolean;
        readonly destructiveHint?: boolean;
        readonly idempotentHint?: boolean;
        readonly openWorldHint?: boolean;
      };
    }>;

    const toolNames = tools.map((t) => t.name);
    expect(toolNames).toHaveLength(ARTI_TOOL_NAMES.length);
    for (const expectedName of ARTI_TOOL_NAMES) {
      expect(toolNames).toContain(expectedName);
    }

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("export_workspace_backup")?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("import_workspace_backup")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.get("delete_artifact")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("publish_artifact")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("get_artifact")?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("delete_folder")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("publish_folder")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("get_card")?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("create_card_attachment_upload_ticket")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });

    const resourcesRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 3, method: "resources/list", params: {} },
      { "Mcp-Session-Id": sessionId },
    );
    expect(resourcesRes.response.status).toBe(200);
    const resources = (resourcesRes.json?.result?.resources ?? []) as Array<{
      readonly uri: string;
      readonly mimeType?: string;
    }>;
    expect(resources.some((r) => r.uri === RUNTIME_CAPABILITIES_URI)).toBe(true);

    const readRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 4,
        method: "resources/read",
        params: { uri: RUNTIME_CAPABILITIES_URI },
      },
      { "Mcp-Session-Id": sessionId },
    );
    expect(readRes.response.status).toBe(200);
    const contents = (readRes.json?.result?.contents ?? []) as Array<{
      readonly uri: string;
      readonly mimeType?: string;
      readonly text?: string;
    }>;
    expect(contents[0]?.uri).toBe(RUNTIME_CAPABILITIES_URI);
    expect(contents[0]?.mimeType).toBe("application/json");
    const parsedCaps = JSON.parse(contents[0]?.text ?? "{}") as {
      readonly supportedMimeTypes?: unknown[];
    };
    expect(Array.isArray(parsedCaps.supportedMimeTypes)).toBe(true);
    expect((parsedCaps.supportedMimeTypes ?? []).length).toBeGreaterThan(0);
  });

  it("executes create, update, get, list, revert, publish, delete, validate, inspect, and capabilities tools", async () => {
    const { fetchFn } = createMockFetch();
    const app = createMcpApp({ config: makeConfig(), fetchFn });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. create_artifact
    const createRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "create_artifact",
          arguments: {
            title: "Sales Dashboard",
            mimeType: "application/vnd.arti.react",
            content: "export default function App() { return <h1>Sales</h1>; }",
          },
        },
      },
      sessionHeaders,
    );
    expect(createRes.response.status).toBe(200);
    const createResult = createRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: Record<string, unknown>;
    };
    expect(createResult.isError).toBeUndefined();
    expect(createResult.content[0]?.text).toContain(`http://localhost:5173/a/${ARTIFACT_ID}`);
    expect(createResult.structuredContent?.artifactId).toBe(ARTIFACT_ID);

    // 2. update_artifact
    const updateRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "update_artifact",
          arguments: {
            artifactId: ARTIFACT_ID,
            title: "Sales Dashboard v2",
            content: "export default function App() { return <h1>Sales v2</h1>; }",
            baseVersion: 1,
          },
        },
      },
      sessionHeaders,
    );
    expect(updateRes.response.status).toBe(200);
    const updateResult = updateRes.json?.result as {
      readonly structuredContent?: { readonly version?: { readonly versionNumber?: number } };
    };
    expect(updateResult.structuredContent?.version?.versionNumber).toBe(2);

    // 3. get_artifact
    const getRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "get_artifact",
          arguments: { artifactId: ARTIFACT_ID },
        },
      },
      sessionHeaders,
    );
    expect(getRes.response.status).toBe(200);
    const getResult = getRes.json?.result as {
      readonly structuredContent?: { readonly artifact?: { readonly id?: string } };
    };
    expect(getResult.structuredContent?.artifact?.id).toBe(ARTIFACT_ID);

    // 4. list_artifacts
    const listRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "list_artifacts", arguments: { limit: 10 } },
      },
      sessionHeaders,
    );
    expect(listRes.response.status).toBe(200);
    const listResult = listRes.json?.result as {
      readonly structuredContent?: { readonly items?: unknown[] };
    };
    expect(listResult.structuredContent?.items).toHaveLength(1);

    // 5. revert_artifact
    const revertRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "revert_artifact",
          arguments: { artifactId: ARTIFACT_ID, targetVersion: 1 },
        },
      },
      sessionHeaders,
    );
    expect(revertRes.response.status).toBe(200);
    const revertResult = revertRes.json?.result as {
      readonly structuredContent?: { readonly version?: { readonly versionNumber?: number } };
    };
    expect(revertResult.structuredContent?.version?.versionNumber).toBe(3);

    // 6. publish_artifact
    const publishRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 15,
        method: "tools/call",
        params: {
          name: "publish_artifact",
          arguments: { artifactId: ARTIFACT_ID, visibility: "public", slug: "sales-dashboard" },
        },
      },
      sessionHeaders,
    );
    expect(publishRes.response.status).toBe(200);
    const publishResult = publishRes.json?.result as {
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: { readonly shareUrl?: string; readonly embedUrl?: string };
    };
    expect(publishResult.structuredContent?.shareUrl).toBe(
      "http://localhost:5173/s/sales-dashboard",
    );
    expect(publishResult.content[0]?.text).toContain("http://localhost:5173/s/sales-dashboard");

    // 7. validate_artifact (happy path)
    const validateRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 16,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            content: "export default function App() { return <div />; }",
          },
        },
      },
      sessionHeaders,
    );
    expect(validateRes.response.status).toBe(200);
    const validateResult = validateRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly valid?: boolean };
    };
    expect(validateResult.isError).toBeUndefined();
    expect(validateResult.structuredContent?.valid).toBe(true);

    // 8. inspect_artifact (unconfigured INSPECTOR_URL -> inspector_unavailable)
    const inspectRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 17,
        method: "tools/call",
        params: {
          name: "inspect_artifact",
          arguments: { artifactId: ARTIFACT_ID },
        },
      },
      sessionHeaders,
    );
    expect(inspectRes.response.status).toBe(200);
    const inspectResult = inspectRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly status?: string };
    };
    expect(inspectResult.isError).toBeUndefined();
    expect(inspectResult.structuredContent?.status).toBe("inspector_unavailable");

    // 9. list_runtime_capabilities
    const capsRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 18,
        method: "tools/call",
        params: { name: "list_runtime_capabilities", arguments: {} },
      },
      sessionHeaders,
    );
    expect(capsRes.response.status).toBe(200);
    const capsResult = capsRes.json?.result as {
      readonly structuredContent?: { readonly supportedMimeTypes?: unknown[] };
    };
    expect((capsResult.structuredContent?.supportedMimeTypes ?? []).length).toBeGreaterThan(0);

    // 10. delete_artifact
    const deleteRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 19,
        method: "tools/call",
        params: { name: "delete_artifact", arguments: { artifactId: ARTIFACT_ID } },
      },
      sessionHeaders,
    );
    expect(deleteRes.response.status).toBe(200);
    const deleteResult = deleteRes.json?.result as {
      readonly structuredContent?: { readonly deleted?: boolean };
    };
    expect(deleteResult.structuredContent?.deleted).toBe(true);

    // Session teardown: DELETE /mcp -> 204, subsequent call -> 404
    const deleteSessionRes = await app.request("/mcp", {
      method: "DELETE",
      headers: sessionHeaders,
    });
    expect(deleteSessionRes.status).toBe(204);

    const afterDeleteRes = await mcpPost(
      app,
      { jsonrpc: "2.0", id: 20, method: "tools/list", params: {} },
      sessionHeaders,
    );
    expect(afterDeleteRes.response.status).toBe(404);
  });

  it("returns actionable isError: true on upstream validation error and delegates inspect_artifact when inspectorUrl is set", async () => {
    const { fetchFn } = createMockFetch({
      validateFails: true,
      inspectorScreenshotBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk",
    });
    const app = createMcpApp({
      config: makeConfig({ inspectorUrl: "http://localhost:4003" }),
      fetchFn,
    });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    const validateErrRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 30,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            content: "export default function Broken( {",
          },
        },
      },
      sessionHeaders,
    );
    expect(validateErrRes.response.status).toBe(200);
    const validateErrResult = validateErrRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: { readonly error?: { readonly status?: number } };
    };
    expect(validateErrResult.isError).toBe(true);
    expect(validateErrResult.content[0]?.text).toContain("422");
    expect(validateErrResult.structuredContent?.error?.status).toBe(422);

    const inspectLiveRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: {
          name: "inspect_artifact",
          arguments: {
            artifactId: ARTIFACT_ID,
            includeScreenshot: true,
          },
        },
      },
      sessionHeaders,
    );
    expect(inspectLiveRes.response.status).toBe(200);
    const inspectLiveResult = inspectLiveRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly mimeType?: string }>;
      readonly structuredContent?: {
        readonly status?: string;
        readonly hasScreenshot?: boolean;
        readonly screenshotBase64?: unknown;
      };
    };
    expect(inspectLiveResult.isError).toBeUndefined();
    expect(inspectLiveResult.structuredContent?.status).toBe("ok");
    expect(inspectLiveResult.structuredContent?.hasScreenshot).toBe(true);
    expect(inspectLiveResult.structuredContent?.screenshotBase64).toBeUndefined();
    expect(inspectLiveResult.content.some((block) => block.type === "image")).toBe(true);
  });

  it("fetches and returns full VFS file contents when get_artifact is called with includeContent: true", async () => {
    const multiFiles = [
      SAMPLE_FILE,
      {
        versionId: VERSION_1_ID,
        path: "src/components/Revenue Chart.tsx",
        blobSha256: SHA,
        sizeBytes: 92,
        mimeType: "text/typescript",
      },
      {
        versionId: VERSION_1_ID,
        path: "data/metrics.json",
        blobSha256: SHA,
        sizeBytes: 36,
        mimeType: "application/json",
      },
    ] as const;

    const fileBodyByPath: Record<string, { readonly body: string; readonly contentType: string }> =
      {
        "App.tsx": {
          body: 'import { RevenueChart } from "./src/components/Revenue Chart";\nexport default function App() { return <RevenueChart />; }',
          contentType: "text/typescript; charset=utf-8",
        },
        "src/components/Revenue Chart.tsx": {
          body: "export function RevenueChart() { return <section>Revenue</section>; }",
          contentType: "text/typescript; charset=utf-8",
        },
        "data/metrics.json": {
          body: '{"revenue":125000,"currency":"USD"}',
          contentType: "application/json; charset=utf-8",
        },
      };

    const recordedUrls: string[] = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      recordedUrls.push(`${method} ${url}`);
      const parsedUrl = new URL(url);
      const pathname = parsedUrl.pathname;

      if (method === "GET" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
        return jsonResponse({
          artifact: SAMPLE_ARTIFACT,
          latestVersion: { ...SAMPLE_VERSION_1, fileCount: multiFiles.length },
          files: multiFiles,
        });
      }

      const filePrefix = `/v1/artifacts/${ARTIFACT_ID}/versions/1/files/`;
      if (method === "GET" && pathname.startsWith(filePrefix)) {
        const encodedRelPath = pathname.slice(filePrefix.length);
        const decodedRelPath = encodedRelPath
          .split("/")
          .map((seg) => decodeURIComponent(seg))
          .join("/");
        const match = fileBodyByPath[decodedRelPath];
        if (match !== undefined) {
          return new Response(match.body, {
            status: 200,
            headers: { "Content-Type": match.contentType },
          });
        }
      }

      return jsonResponse(
        { error: { code: "NOT_FOUND", message: `Unhandled mock route: ${method} ${pathname}` } },
        404,
      );
    };

    const app = createMcpApp({ config: makeConfig(), fetchFn });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // Calling without includeContent should omit contents and not fetch file blobs
    const withoutContentRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 40,
        method: "tools/call",
        params: {
          name: "get_artifact",
          arguments: { artifactId: ARTIFACT_ID },
        },
      },
      sessionHeaders,
    );
    expect(withoutContentRes.response.status).toBe(200);
    const withoutContentResult = withoutContentRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly contents?: unknown };
    };
    expect(withoutContentResult.isError).toBeUndefined();
    expect(withoutContentResult.structuredContent?.contents).toBeUndefined();
    expect(recordedUrls.some((u) => u.includes("/files/"))).toBe(false);

    // Calling with includeContent: true should fetch every VFS file preserving '/' separators
    const withContentRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 41,
        method: "tools/call",
        params: {
          name: "get_artifact",
          arguments: { artifactId: ARTIFACT_ID, includeContent: true },
        },
      },
      sessionHeaders,
    );
    expect(withContentRes.response.status).toBe(200);
    const withContentResult = withContentRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly files?: readonly { readonly path: string }[];
        readonly contents?: Record<string, string>;
      };
    };
    expect(withContentResult.isError).toBeUndefined();
    expect(withContentResult.structuredContent?.files).toHaveLength(3);
    expect(withContentResult.structuredContent?.contents).toEqual({
      "App.tsx": fileBodyByPath["App.tsx"]?.body,
      "src/components/Revenue Chart.tsx": fileBodyByPath["src/components/Revenue Chart.tsx"]?.body,
      "data/metrics.json": fileBodyByPath["data/metrics.json"]?.body,
    });

    // Verify URL path encoding preserved '/' and encoded spaces in segments
    expect(recordedUrls).toContain(
      `GET http://localhost:4000/v1/artifacts/${ARTIFACT_ID}/versions/1/files/src/components/Revenue%20Chart.tsx`,
    );
    expect(recordedUrls).toContain(
      `GET http://localhost:4000/v1/artifacts/${ARTIFACT_ID}/versions/1/files/data/metrics.json`,
    );

    // Verify text response includes formatted file contents
    const text = withContentResult.content[0]?.text ?? "";
    expect(text).toContain("--- App.tsx ---");
    expect(text).toContain("--- src/components/Revenue Chart.tsx ---");
    expect(text).toContain("export function RevenueChart()");
    expect(text).toContain("--- data/metrics.json ---");
    expect(text).toContain('{"revenue":125000,"currency":"USD"}');

    // Calling with includeContent: true and paths should fetch and return only matching paths
    recordedUrls.length = 0;
    const filteredRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 42,
        method: "tools/call",
        params: {
          name: "get_artifact",
          arguments: {
            artifactId: ARTIFACT_ID,
            includeContent: true,
            paths: ["data/metrics.json"],
          },
        },
      },
      sessionHeaders,
    );
    expect(filteredRes.response.status).toBe(200);
    const filteredResult = filteredRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly files?: readonly { readonly path: string }[];
        readonly contents?: Record<string, string>;
      };
    };
    expect(filteredResult.isError).toBeUndefined();
    expect(filteredResult.structuredContent?.files).toHaveLength(3);
    expect(filteredResult.structuredContent?.contents).toEqual({
      "data/metrics.json": fileBodyByPath["data/metrics.json"]?.body,
    });
    const fileFetchCalls = recordedUrls.filter((u) => u.includes("/files/"));
    expect(fileFetchCalls).toEqual([
      `GET http://localhost:4000/v1/artifacts/${ARTIFACT_ID}/versions/1/files/data/metrics.json`,
    ]);
    const filteredText = filteredResult.content[0]?.text ?? "";
    expect(filteredText).toContain("--- data/metrics.json ---");
    expect(filteredText).not.toContain("--- App.tsx ---");
  });

  it("executes folder tools and forwards folderId on create_artifact, update_artifact, and list_artifacts", async () => {
    const { fetchFn, calls } = createMockFetch();
    const app = createMcpApp({ config: makeConfig(), fetchFn });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. create_folder
    const createFolderRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 50,
        method: "tools/call",
        params: {
          name: "create_folder",
          arguments: { name: "Reports", visibility: "private" },
        },
      },
      sessionHeaders,
    );
    expect(createFolderRes.response.status).toBe(200);
    const createFolderResult = createFolderRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly folder?: { readonly id?: string; readonly name?: string };
      };
    };
    expect(createFolderResult.isError).toBeUndefined();
    expect(createFolderResult.structuredContent?.folder?.id).toBe(FOLDER_ID);
    expect(createFolderResult.content[0]?.text).toContain("Reports");

    // 2. list_folders
    const listFoldersRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 51,
        method: "tools/call",
        params: { name: "list_folders", arguments: {} },
      },
      sessionHeaders,
    );
    expect(listFoldersRes.response.status).toBe(200);
    const listFoldersResult = listFoldersRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly items?: unknown[];
        readonly tree?: Array<{
          readonly id: string;
          readonly children: Array<{ readonly id: string }>;
        }>;
      };
    };
    expect(listFoldersResult.isError).toBeUndefined();
    expect(listFoldersResult.structuredContent?.items).toHaveLength(2);
    expect(listFoldersResult.structuredContent?.tree).toHaveLength(1);
    expect(listFoldersResult.structuredContent?.tree?.[0]?.children[0]?.id).toBe(CHILD_FOLDER_ID);
    expect(listFoldersResult.content[0]?.text).toContain("- Reports");
    expect(listFoldersResult.content[0]?.text).toContain("  - Q1");

    // 3. update_folder validation error when no update fields provided
    const emptyUpdateRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 52,
        method: "tools/call",
        params: { name: "update_folder", arguments: { id: FOLDER_ID } },
      },
      sessionHeaders,
    );
    expect(emptyUpdateRes.response.status).toBe(200);
    const emptyUpdateResult = emptyUpdateRes.json?.result as
      | { readonly isError?: boolean }
      | undefined;
    expect(emptyUpdateResult?.isError).toBe(true);

    // 4. update_folder happy path
    const updateFolderRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 53,
        method: "tools/call",
        params: {
          name: "update_folder",
          arguments: { id: FOLDER_ID, name: "Annual Reports" },
        },
      },
      sessionHeaders,
    );
    expect(updateFolderRes.response.status).toBe(200);
    const updateFolderResult = updateFolderRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly folder?: { readonly name?: string } };
    };
    expect(updateFolderResult.isError).toBeUndefined();
    expect(updateFolderResult.structuredContent?.folder?.name).toBe("Annual Reports");

    // 5. publish_folder
    const publishFolderRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 54,
        method: "tools/call",
        params: {
          name: "publish_folder",
          arguments: { id: FOLDER_ID, visibility: "public", slug: "annual-reports" },
        },
      },
      sessionHeaders,
    );
    expect(publishFolderRes.response.status).toBe(200);
    const publishFolderResult = publishFolderRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly slug?: string;
        readonly publicUrl?: string;
        readonly visibility?: string;
      };
    };
    expect(publishFolderResult.isError).toBeUndefined();
    expect(publishFolderResult.structuredContent?.slug).toBe("annual-reports");
    expect(publishFolderResult.structuredContent?.publicUrl).toBe(
      "http://localhost:5173/f/annual-reports",
    );
    expect(publishFolderResult.structuredContent?.visibility).toBe("public");
    expect(publishFolderResult.content[0]?.text).toContain(
      "http://localhost:5173/f/annual-reports",
    );

    // 6. create_artifact with folderId
    const createArtRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 55,
        method: "tools/call",
        params: {
          name: "create_artifact",
          arguments: {
            title: "Foldered Report",
            mimeType: "text/markdown",
            content: "# Report",
            folderId: FOLDER_ID,
          },
        },
      },
      sessionHeaders,
    );
    expect(createArtRes.response.status).toBe(200);
    const createArtResult = createArtRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly artifact?: { readonly folderId?: string | null } };
    };
    expect(createArtResult.isError).toBeUndefined();
    expect(createArtResult.structuredContent?.artifact?.folderId).toBe(FOLDER_ID);

    // 7. update_artifact with only folderId (moving to root via null)
    const updateArtRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 56,
        method: "tools/call",
        params: {
          name: "update_artifact",
          arguments: { artifactId: ARTIFACT_ID, folderId: null },
        },
      },
      sessionHeaders,
    );
    expect(updateArtRes.response.status).toBe(200);
    const updateArtResult = updateArtRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly artifact?: { readonly folderId?: string | null } };
    };
    expect(updateArtResult.isError).toBeUndefined();
    expect(updateArtResult.structuredContent?.artifact?.folderId).toBeNull();

    // 8. list_artifacts with folderId and "root"
    const listArtRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 57,
        method: "tools/call",
        params: { name: "list_artifacts", arguments: { folderId: FOLDER_ID } },
      },
      sessionHeaders,
    );
    expect(listArtRes.response.status).toBe(200);
    expect(calls.some((c) => c.url.includes(`/v1/artifacts?folderId=${FOLDER_ID}`))).toBe(true);

    const listRootRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 58,
        method: "tools/call",
        params: { name: "list_artifacts", arguments: { folderId: "root" } },
      },
      sessionHeaders,
    );
    expect(listRootRes.response.status).toBe(200);
    expect(calls.some((c) => c.url.includes("/v1/artifacts?folderId=root"))).toBe(true);

    // 9. delete_folder
    const deleteFolderRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 59,
        method: "tools/call",
        params: { name: "delete_folder", arguments: { id: FOLDER_ID } },
      },
      sessionHeaders,
    );
    expect(deleteFolderRes.response.status).toBe(200);
    const deleteFolderResult = deleteFolderRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly folderId?: string; readonly deleted?: boolean };
    };
    expect(deleteFolderResult.isError).toBeUndefined();
    expect(deleteFolderResult.structuredContent?.folderId).toBe(FOLDER_ID);
    expect(deleteFolderResult.structuredContent?.deleted).toBe(true);
  });

  it("executes all 9 board MCP tools end-to-end", async () => {
    const { fetchFn, calls } = createMockFetch();
    const app = createMcpApp({
      config: makeConfig({ webOrigin: "http://localhost:5173" }),
      fetchFn,
    });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. list_boards
    const listRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 70,
        method: "tools/call",
        params: { name: "list_boards", arguments: { folderId: FOLDER_ID } },
      },
      sessionHeaders,
    );
    expect(listRes.response.status).toBe(200);
    const listResult = listRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: {
        readonly items?: Array<{
          readonly id: string;
          readonly needsInputCount: number;
          readonly studioUrl: string;
        }>;
      };
    };
    expect(listResult.isError).toBeUndefined();
    expect(listResult.structuredContent?.items?.[0]?.id).toBe(BOARD_ID);
    expect(listResult.structuredContent?.items?.[0]?.needsInputCount).toBe(1);
    expect(listResult.structuredContent?.items?.[0]?.studioUrl).toBe(
      `http://localhost:5173/b/${BOARD_ID}`,
    );
    expect(calls.some((c) => c.url.includes(`/v1/boards?folderId=${FOLDER_ID}`))).toBe(true);

    // 2. create_board
    const createBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 71,
        method: "tools/call",
        params: {
          name: "create_board",
          arguments: {
            title: "Sprint 12",
            folderId: FOLDER_ID,
            specArtifactId: ARTIFACT_ID,
          },
        },
      },
      sessionHeaders,
    );
    expect(createBoardRes.response.status).toBe(200);
    const createBoardResult = createBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: {
        readonly board?: { readonly title: string };
        readonly studioUrl?: string;
      };
    };
    expect(createBoardResult.isError).toBeUndefined();
    expect(createBoardResult.structuredContent?.board?.title).toBe("Sprint 12");
    expect(createBoardResult.structuredContent?.studioUrl).toBe(
      `http://localhost:5173/b/${BOARD_ID}`,
    );

    // 3. get_board (verifies query forwarding and inputRequest.answer visibility)
    const getBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 72,
        method: "tools/call",
        params: {
          name: "get_board",
          arguments: {
            boardId: BOARD_ID,
            column: "ready",
            needsInputOnly: false,
          },
        },
      },
      sessionHeaders,
    );
    expect(getBoardRes.response.status).toBe(200);
    const getBoardResult = getBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly content?: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly cards?: Array<{
          readonly inputRequest?: { readonly answer?: string } | null;
        }>;
      };
    };
    expect(getBoardResult.isError).toBeUndefined();
    expect(getBoardResult.structuredContent?.cards?.[0]?.inputRequest?.answer).toBe("Yes (900s)");
    const getBoardText = getBoardResult.content?.[0]?.text ?? "";
    expect(getBoardText).toContain("Tags: mcp, boards");
    expect(getBoardText).toContain(`Linked artifacts: ${ARTIFACT_ID}`);
    expect(getBoardText).toContain(
      "Input request (approval): Should claim_card default leaseSeconds to 900?",
    );
    expect(getBoardText).toContain("Input options: Yes (900s) | Use 1800s");
    expect(getBoardText).toContain("Input answer: Yes (900s)");
    expect(getBoardText).toContain("Description:");
    expect(getBoardText).toContain("Add 9 board tools to HTTP and stdio MCP");
    expect(
      calls.some((c) => c.url.includes(`/v1/boards/${BOARD_ID}?column=ready&needsInputOnly=false`)),
    ).toBe(true);

    // 4. create_card
    const createCardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 73,
        method: "tools/call",
        params: {
          name: "create_card",
          arguments: {
            boardId: BOARD_ID,
            title: "Write unit tests",
            column: "ready",
            priority: "p1",
            tags: ["testing"],
          },
        },
      },
      sessionHeaders,
    );
    expect(createCardRes.response.status).toBe(200);
    const createCardResult = createCardRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly card?: { readonly title: string } };
    };
    expect(createCardResult.isError).toBeUndefined();
    expect(createCardResult.structuredContent?.card?.title).toBe("Write unit tests");

    // 5. claim_card (without cardId -> claim-next, and with cardId -> specific claim)
    const claimNextRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 74,
        method: "tools/call",
        params: {
          name: "claim_card",
          arguments: { boardId: BOARD_ID, agentName: "codex-worker", leaseSeconds: 900 },
        },
      },
      sessionHeaders,
    );
    expect(claimNextRes.response.status).toBe(200);
    const claimNextResult = claimNextRes.json?.result as {
      readonly isError?: boolean;
      readonly content?: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly claimed?: boolean;
        readonly card?: { readonly claimedBy?: string | null };
      };
    };
    expect(claimNextResult.isError).toBeUndefined();
    expect(claimNextResult.structuredContent?.claimed).toBe(true);
    expect(claimNextResult.structuredContent?.card?.claimedBy).toBe("codex-worker");
    const claimText = claimNextResult.content?.[0]?.text ?? "";
    expect(claimText).toContain("Tags: mcp, boards");
    expect(claimText).toContain(`Linked artifacts: ${ARTIFACT_ID}`);
    expect(claimText).toContain("Description:");
    expect(claimText).toContain("Add 9 board tools to HTTP and stdio MCP");
    expect(claimText).toContain("Input answer: Yes (900s)");
    expect(calls.some((c) => c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/claim-next`))).toBe(true);

    const claimSpecificRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 75,
        method: "tools/call",
        params: {
          name: "claim_card",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, agentName: "codex-worker" },
        },
      },
      sessionHeaders,
    );
    expect(claimSpecificRes.response.status).toBe(200);
    expect(calls.some((c) => c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/claim`))).toBe(
      true,
    );

    // 6. update_card (heartbeat + release)
    const heartbeatRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 76,
        method: "tools/call",
        params: {
          name: "update_card",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            heartbeat: true,
            agentName: "codex-worker",
            leaseSeconds: 600,
            progressNote: "Running test suite",
          },
        },
      },
      sessionHeaders,
    );
    expect(heartbeatRes.response.status).toBe(200);
    expect(
      calls.some((c) => c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/heartbeat`)),
    ).toBe(true);

    const releaseRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 77,
        method: "tools/call",
        params: {
          name: "update_card",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            release: true,
            agentName: "codex-worker",
          },
        },
      },
      sessionHeaders,
    );
    expect(releaseRes.response.status).toBe(200);
    expect(
      calls.some((c) => c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/release`)),
    ).toBe(true);

    // 7. request_input
    const requestInputRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 78,
        method: "tools/call",
        params: {
          name: "request_input",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            question: "Pick auth strategy",
            kind: "choice",
            options: ["OAuth", "API Key"],
            actorName: "codex-worker",
          },
        },
      },
      sessionHeaders,
    );
    expect(requestInputRes.response.status).toBe(200);
    const reqInputCall = calls.find((c) =>
      c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/request-input`),
    );
    expect(reqInputCall?.body).toMatchObject({
      question: "Pick auth strategy",
      kind: "choice",
      options: ["OAuth", "API Key"],
      agentName: "codex-worker",
    });

    // 8. submit_for_review
    const submitReviewRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 79,
        method: "tools/call",
        params: {
          name: "submit_for_review",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            summary: "Implemented all 9 MCP board tools",
            linkedArtifactIds: [ARTIFACT_ID],
            externalLinks: [{ label: "PR #42", url: "https://github.com/org/repo/pull/42" }],
            actorName: "codex-worker",
          },
        },
      },
      sessionHeaders,
    );
    expect(submitReviewRes.response.status).toBe(200);
    const submitCall = calls.find((c) =>
      c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/submit-review`),
    );
    expect(submitCall?.body).toMatchObject({
      summary: "Implemented all 9 MCP board tools",
      linkedArtifactIds: [ARTIFACT_ID],
      externalLinks: [{ label: "PR #42", url: "https://github.com/org/repo/pull/42" }],
      agentName: "codex-worker",
    });

    // 9. sync_board_from_spec
    const syncRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 80,
        method: "tools/call",
        params: {
          name: "sync_board_from_spec",
          arguments: { boardId: BOARD_ID, specArtifactId: ARTIFACT_ID },
        },
      },
      sessionHeaders,
    );
    expect(syncRes.response.status).toBe(200);
    const syncResult = syncRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: {
        readonly syncedCount?: number;
        readonly createdCount?: number;
        readonly updatedCount?: number;
      };
    };
    expect(syncResult.isError).toBeUndefined();
    expect(syncResult.structuredContent?.syncedCount).toBe(2);
    expect(calls.some((c) => c.url.endsWith(`/v1/boards/${BOARD_ID}/sync-spec`))).toBe(true);
  });

  it("executes export_workspace_backup and import_workspace_backup in local and multi-user modes", async () => {
    const sampleZipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x01, 0x02, 0x03]);
    const sampleImportResponse = {
      conflictPolicy: "merge" as const,
      sourceWorkspace: {
        id: WORKSPACE_ID,
        name: "Local Workspace",
        slug: "local-workspace",
      },
      summary: {
        foldersCreated: 1,
        foldersSkipped: 0,
        foldersMerged: 0,
        artifactsCreated: 2,
        artifactsSkipped: 0,
        artifactsMerged: 1,
        versionsCreated: 3,
        filesRestored: 4,
        boardsCreated: 1,
        boardsSkipped: 0,
        boardsMerged: 0,
        cardsCreated: 2,
        cardsMerged: 0,
        eventsCreated: 5,
      },
      idMaps: {
        folders: {},
        artifacts: {},
        versions: {},
        boards: {},
        cards: {},
      },
      warnings: [],
    };

    const recordedCalls: Array<{
      url: string;
      method: string;
      authorization: string | null;
      contentType: string | null;
      bodyBytes: Uint8Array;
    }> = [];

    const backupFetch: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      let bodyBytes = new Uint8Array();
      if (init?.body instanceof Uint8Array) {
        bodyBytes = new Uint8Array(init.body);
      } else if (init?.body instanceof ArrayBuffer) {
        bodyBytes = new Uint8Array(init.body);
      }
      recordedCalls.push({
        url,
        method,
        authorization: headers.get("authorization"),
        contentType: headers.get("content-type"),
        bodyBytes,
      });

      const parsed = new URL(url);
      if (method === "GET" && parsed.pathname === "/v1/auth/me") {
        return jsonResponse({
          mode: "multi-user",
          user: {
            id: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
            email: "test@example.com",
            name: "Test User",
            workspaceId: WORKSPACE_ID,
            createdAt: NOW,
          },
          scopes: ["artifacts:read", "artifacts:write"],
        });
      }
      if (method === "GET" && parsed.pathname === "/v1/backup/export") {
        return new Response(sampleZipBytes, {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="arti-backup-local.zip"',
          },
        });
      }
      if (method === "POST" && parsed.pathname === "/v1/backup/import") {
        const policy = parsed.searchParams.get("conflictPolicy") ?? "skip";
        return jsonResponse({
          ...sampleImportResponse,
          conflictPolicy: policy,
        });
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    };

    // --- Local mode ---
    const localApp = createMcpApp({
      config: makeConfig({ authMode: "local", artiApiKey: "arti_local_key" }),
      fetchFn: backupFetch,
    });
    const localSessionId = await initializeSession(localApp);
    const localHeaders = { "Mcp-Session-Id": localSessionId };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arti-mcp-http-backup-"));

    try {
      // 1. export_workspace_backup to local outputPath
      const outPath = path.join(tmpDir, "sub", "backup.zip");
      const exportFileRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 90,
          method: "tools/call",
          params: {
            name: "export_workspace_backup",
            arguments: { outputPath: outPath, versions: "all", includeDeleted: true },
          },
        },
        localHeaders,
      );
      expect(exportFileRes.response.status).toBe(200);
      const exportFileResult = exportFileRes.json?.result as {
        readonly isError?: boolean;
        readonly structuredContent?: {
          readonly savedPath?: string;
          readonly filename?: string;
          readonly sizeBytes?: number;
          readonly downloadUrl?: string;
          readonly archiveBase64?: string;
        };
      };
      expect(exportFileResult.isError).toBeUndefined();
      expect(exportFileResult.structuredContent?.savedPath).toBe(path.resolve(outPath));
      expect(exportFileResult.structuredContent?.filename).toBe("arti-backup-local.zip");
      expect(exportFileResult.structuredContent?.sizeBytes).toBe(sampleZipBytes.byteLength);
      expect(exportFileResult.structuredContent?.downloadUrl).toBe(
        "http://localhost:4000/v1/backup/export?versions=all&includeDeleted=true",
      );
      expect(exportFileResult.structuredContent?.archiveBase64).toBeUndefined();
      expect(new Uint8Array(fs.readFileSync(outPath))).toEqual(sampleZipBytes);

      // 2. export_workspace_backup without outputPath -> downloadUrl + archiveBase64
      const exportInlineRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 91,
          method: "tools/call",
          params: {
            name: "export_workspace_backup",
            arguments: {},
          },
        },
        localHeaders,
      );
      expect(exportInlineRes.response.status).toBe(200);
      const exportInlineResult = exportInlineRes.json?.result as {
        readonly isError?: boolean;
        readonly structuredContent?: {
          readonly filename?: string;
          readonly downloadUrl?: string;
          readonly archiveBase64?: string;
        };
      };
      expect(exportInlineResult.isError).toBeUndefined();
      expect(exportInlineResult.structuredContent?.filename).toBe("arti-backup-local.zip");
      expect(exportInlineResult.structuredContent?.downloadUrl).toBe(
        "http://localhost:4000/v1/backup/export?versions=latest",
      );
      expect(exportInlineResult.structuredContent?.archiveBase64).toBe(
        Buffer.from(sampleZipBytes).toString("base64"),
      );

      // 3. import_workspace_backup from local filePath with conflictPolicy: "merge"
      const importFileRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 92,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: { filePath: outPath, conflictPolicy: "merge" },
          },
        },
        localHeaders,
      );
      expect(importFileRes.response.status).toBe(200);
      const importFileResult = importFileRes.json?.result as {
        readonly isError?: boolean;
        readonly structuredContent?: { readonly conflictPolicy?: string };
      };
      expect(importFileResult.isError).toBeUndefined();
      expect(importFileResult.structuredContent?.conflictPolicy).toBe("merge");
      const lastLocalImportCall = recordedCalls[recordedCalls.length - 1];
      expect(lastLocalImportCall?.url).toBe(
        "http://localhost:4000/v1/backup/import?conflictPolicy=merge",
      );
      expect(lastLocalImportCall?.contentType).toBe("application/zip");
      expect(lastLocalImportCall?.authorization).toBe("Bearer arti_local_key");
      expect(lastLocalImportCall?.bodyBytes).toEqual(sampleZipBytes);

      // 4. import_workspace_backup from archiveBase64 to remote targetApiUrl + targetApiKey
      const importRemoteRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 93,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: {
              archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
              conflictPolicy: "merge",
              targetApiUrl: "https://arti.oudapp.io/",
              targetApiKey: "arti_prod_token",
            },
          },
        },
        localHeaders,
      );
      expect(importRemoteRes.response.status).toBe(200);
      const remoteCall = recordedCalls[recordedCalls.length - 1];
      expect(remoteCall?.url).toBe("https://arti.oudapp.io/v1/backup/import?conflictPolicy=merge");
      expect(remoteCall?.authorization).toBe("Bearer arti_prod_token");

      // 5. import_workspace_backup to different origin without targetApiKey does NOT leak auth
      const importRemoteNoKeyRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 94,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: {
              archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
              targetApiUrl: "https://untrusted.example.com",
            },
          },
        },
        localHeaders,
      );
      expect(importRemoteNoKeyRes.response.status).toBe(200);
      const remoteNoKeyCall = recordedCalls[recordedCalls.length - 1];
      expect(remoteNoKeyCall?.url).toBe("https://untrusted.example.com/v1/backup/import");
      expect(remoteNoKeyCall?.authorization).toBeNull();

      // 6. Validation error when neither or both filePath and archiveBase64 are provided
      const neitherRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 95,
          method: "tools/call",
          params: { name: "import_workspace_backup", arguments: {} },
        },
        localHeaders,
      );
      expect((neitherRes.json?.result as { isError?: boolean })?.isError).toBe(true);

      const bothRes = await mcpPost(
        localApp,
        {
          jsonrpc: "2.0",
          id: 96,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: {
              filePath: outPath,
              archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
            },
          },
        },
        localHeaders,
      );
      expect((bothRes.json?.result as { isError?: boolean })?.isError).toBe(true);

      // --- Multi-user mode ---
      const multiApp = createMcpApp({
        config: makeConfig({ authMode: "multi-user" }),
        fetchFn: backupFetch,
      });
      const authHeaders = { Authorization: "Bearer arti_user_oauth_token" };
      const multiSessionId = await initializeSession(multiApp, authHeaders);
      const multiHeaders = { ...authHeaders, "Mcp-Session-Id": multiSessionId };

      // 7. multi-user rejects outputPath on export_workspace_backup
      const multiExportReject = await mcpPost(
        multiApp,
        {
          jsonrpc: "2.0",
          id: 97,
          method: "tools/call",
          params: {
            name: "export_workspace_backup",
            arguments: { outputPath: outPath },
          },
        },
        multiHeaders,
      );
      const multiExportRejectResult = multiExportReject.json?.result as {
        readonly isError?: boolean;
        readonly content?: Array<{ readonly text?: string }>;
      };
      expect(multiExportRejectResult.isError).toBe(true);
      expect(multiExportRejectResult.content?.[0]?.text).toContain("local mode");

      // 8. multi-user rejects filePath on import_workspace_backup
      const multiImportReject = await mcpPost(
        multiApp,
        {
          jsonrpc: "2.0",
          id: 98,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: { filePath: outPath },
          },
        },
        multiHeaders,
      );
      const multiImportRejectResult = multiImportReject.json?.result as {
        readonly isError?: boolean;
        readonly content?: Array<{ readonly text?: string }>;
      };
      expect(multiImportRejectResult.isError).toBe(true);
      expect(multiImportRejectResult.content?.[0]?.text).toContain("local mode");

      // 9. multi-user allows archiveBase64 import and does not leak user token to foreign targetApiUrl
      const multiImportOk = await mcpPost(
        multiApp,
        {
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: "import_workspace_backup",
            arguments: {
              archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
              conflictPolicy: "merge",
              targetApiUrl: "https://foreign.example.com",
            },
          },
        },
        multiHeaders,
      );
      expect((multiImportOk.json?.result as { isError?: boolean })?.isError).toBeUndefined();
      const foreignCall = recordedCalls[recordedCalls.length - 1];
      expect(foreignCall?.url).toBe(
        "https://foreign.example.com/v1/backup/import?conflictPolicy=merge",
      );
      expect(foreignCall?.authorization).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports board card attachment tools with strict remote MCP guardrails", async () => {
    const ATT_PNG_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A1";
    const ATT_TXT_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A2";
    const ATT_PDF_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A3";
    const ATT_BIG_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A4";
    const ATT_NEW_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A5";

    const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    const PNG_BASE64 = Buffer.from(PNG_BYTES).toString("base64");
    const TXT_CONTENT = "# Release Notes\nAll checks passed.\n";
    const TXT_BYTES = new TextEncoder().encode(TXT_CONTENT);
    const TXT_BASE64 = Buffer.from(TXT_BYTES).toString("base64");

    const attachments = [
      {
        id: ATT_PNG_ID,
        cardId: CARD_ID,
        filename: "screenshot.png",
        detectedMimeType: "image/png",
        sizeBytes: PNG_BYTES.byteLength,
        sha256: "b".repeat(64),
        createdBy: "Edison",
        createdAt: NOW,
      },
      {
        id: ATT_TXT_ID,
        cardId: CARD_ID,
        filename: "notes.md",
        detectedMimeType: "text/markdown",
        sizeBytes: TXT_BYTES.byteLength,
        sha256: "c".repeat(64),
        createdBy: "worker-1",
        createdAt: NOW,
      },
      {
        id: ATT_PDF_ID,
        cardId: CARD_ID,
        filename: "spec.pdf",
        detectedMimeType: "application/pdf",
        sizeBytes: 4096,
        sha256: "d".repeat(64),
        createdBy: "Edison",
        createdAt: NOW,
      },
      {
        id: ATT_BIG_ID,
        cardId: CARD_ID,
        filename: "huge-capture.png",
        detectedMimeType: "image/png",
        sizeBytes: 8 * 1024 * 1024,
        sha256: "e".repeat(64),
        createdBy: "Edison",
        createdAt: NOW,
      },
    ];

    const recordedCalls: Array<{
      readonly url: string;
      readonly method: string;
      readonly idempotencyKey: string | null;
      readonly uploadedFilename?: string;
      readonly uploadedMimeType?: string;
      readonly uploadedBytes?: Uint8Array;
      readonly uploadedFormIdempotencyKey?: string | null;
    }> = [];

    const attachmentFetch: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const parsed = new URL(url);

      if (
        method === "POST" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments`
      ) {
        const formData = init?.body as FormData;
        expect(formData).toBeInstanceOf(FormData);
        const fileEntry = formData.get("file") as File;
        const uploadedBytes = new Uint8Array(await fileEntry.arrayBuffer());
        const formKey = formData.get("idempotencyKey");
        recordedCalls.push({
          url,
          method,
          idempotencyKey: headers.get("idempotency-key"),
          uploadedFilename: fileEntry.name,
          uploadedMimeType: fileEntry.type,
          uploadedBytes,
          uploadedFormIdempotencyKey: typeof formKey === "string" ? formKey : null,
        });
        return jsonResponse(
          {
            id: ATT_NEW_ID,
            cardId: CARD_ID,
            filename: fileEntry.name,
            detectedMimeType: fileEntry.type || "application/octet-stream",
            sizeBytes: uploadedBytes.byteLength,
            sha256: "f".repeat(64),
            createdBy: "codex-worker",
            createdAt: NOW,
          },
          201,
        );
      }

      recordedCalls.push({
        url,
        method,
        idempotencyKey: headers.get("idempotency-key"),
      });

      if (method === "GET" && parsed.pathname === `/v1/boards/${BOARD_ID}`) {
        return jsonResponse({
          board: SAMPLE_BOARD_SUMMARY,
          cards: [
            {
              ...SAMPLE_BOARD_CARD,
              blocked: false,
              blockedReason: null,
              blockedByCardIds: [],
              attachmentCount: 4,
            },
          ],
        });
      }

      if (
        method === "GET" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments`
      ) {
        const limit = Number(parsed.searchParams.get("limit") ?? "50");
        const offset = Number(parsed.searchParams.get("offset") ?? "0");
        return jsonResponse({
          attachments: attachments.slice(offset, offset + limit),
          total: attachments.length,
          limit,
          offset,
        });
      }

      if (
        method === "GET" &&
        parsed.pathname ===
          `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/${ATT_PNG_ID}/download`
      ) {
        return new Response(PNG_BYTES, {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Content-Disposition": 'attachment; filename="screenshot.png"',
          },
        });
      }

      if (
        method === "GET" &&
        parsed.pathname ===
          `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/${ATT_TXT_ID}/download`
      ) {
        return new Response(TXT_BYTES, {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="notes.md"',
          },
        });
      }

      if (
        method === "DELETE" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/${ATT_PNG_ID}`
      ) {
        return new Response(null, { status: 204 });
      }

      return jsonResponse(
        { error: { code: "NOT_FOUND", message: `Unhandled: ${method} ${parsed.pathname}` } },
        404,
      );
    };

    const app = createMcpApp({ config: makeConfig(), fetchFn: attachmentFetch });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. get_board surfaces attachmentCount and never includes base64/bytes
    const getBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 200,
        method: "tools/call",
        params: { name: "get_board", arguments: { boardId: BOARD_ID } },
      },
      sessionHeaders,
    );
    expect(getBoardRes.response.status).toBe(200);
    const getBoardResult = getBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly cards?: Array<{ readonly attachmentCount?: number }>;
      };
    };
    expect(getBoardResult.isError).toBeUndefined();
    expect(getBoardResult.content[0]?.text).toContain("| 4 attachment(s)");
    expect(getBoardResult.content[0]?.text).not.toContain(PNG_BASE64);
    expect(getBoardResult.structuredContent?.cards?.[0]?.attachmentCount).toBe(4);
    expect(JSON.stringify(getBoardResult)).not.toContain(PNG_BASE64);

    // 2. list_card_attachments returns metadata only and forwards pagination
    const listRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 201,
        method: "tools/call",
        params: {
          name: "list_card_attachments",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, limit: 2, offset: 0 },
        },
      },
      sessionHeaders,
    );
    expect(listRes.response.status).toBe(200);
    const listResult = listRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly attachments?: Array<{ readonly id: string; readonly filename: string }>;
        readonly total?: number;
        readonly limit?: number;
        readonly offset?: number;
      };
    };
    expect(listResult.isError).toBeUndefined();
    expect(listResult.content[0]?.text).toContain("screenshot.png");
    expect(listResult.content[0]?.text).toContain("notes.md");
    expect(listResult.content[0]?.text).toContain("b".repeat(64));
    expect(listResult.content[0]?.text).toContain("c".repeat(64));
    expect(listResult.structuredContent?.total).toBe(4);
    expect(listResult.structuredContent?.limit).toBe(2);
    expect(listResult.structuredContent?.offset).toBe(0);
    expect(listResult.structuredContent?.attachments).toHaveLength(2);
    expect(JSON.stringify(listResult)).not.toContain(PNG_BASE64);

    // 3. get_card_attachment in metadata mode does not download bytes
    const callsBeforeMeta = recordedCalls.length;
    const metaRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 202,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            attachmentId: ATT_PNG_ID,
            mode: "metadata",
          },
        },
      },
      sessionHeaders,
    );
    expect(metaRes.response.status).toBe(200);
    const metaResult = metaRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly mode?: string;
        readonly attachment?: { readonly id: string };
      };
    };
    expect(metaResult.isError).toBeUndefined();
    expect(metaResult.content).toHaveLength(1);
    expect(metaResult.content[0]?.type).toBe("text");
    expect(metaResult.content[0]?.text).toContain(`SHA-256: ${"b".repeat(64)}`);
    expect(metaResult.structuredContent?.mode).toBe("metadata");
    expect(metaResult.structuredContent?.attachment?.id).toBe(ATT_PNG_ID);
    expect(recordedCalls.slice(callsBeforeMeta).some((c) => c.url.endsWith("/download"))).toBe(
      false,
    );

    // 4. get_card_attachment for PNG (default content mode) returns native MCP image block
    const pngRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 203,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, attachmentId: ATT_PNG_ID },
        },
      },
      sessionHeaders,
    );
    expect(pngRes.response.status).toBe(200);
    const pngResult = pngRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{
        readonly type: string;
        readonly data?: string;
        readonly mimeType?: string;
        readonly text?: string;
      }>;
      readonly structuredContent?: {
        readonly contentIncluded?: boolean;
        readonly contentKind?: string;
      };
    };
    expect(pngResult.isError).toBeUndefined();
    expect(pngResult.content[0]).toEqual({
      type: "image",
      data: PNG_BASE64,
      mimeType: "image/png",
    });
    expect(pngResult.content[1]?.type).toBe("text");
    expect(pngResult.content[1]?.text).toContain("screenshot.png");
    expect(pngResult.structuredContent?.contentIncluded).toBe(true);
    expect(pngResult.structuredContent?.contentKind).toBe("image");
    expect(JSON.stringify(pngResult.structuredContent)).not.toContain(PNG_BASE64);

    // 5. get_card_attachment for text/markdown returns bounded UTF-8 text
    const txtRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 204,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            attachmentId: ATT_TXT_ID,
            mode: "content",
          },
        },
      },
      sessionHeaders,
    );
    expect(txtRes.response.status).toBe(200);
    const txtResult = txtRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: { readonly contentKind?: string; readonly text?: string };
    };
    expect(txtResult.isError).toBeUndefined();
    expect(txtResult.content).toHaveLength(2);
    expect(txtResult.content[1]?.text).toBe(TXT_CONTENT);
    expect(txtResult.structuredContent?.contentKind).toBe("text");
    expect(txtResult.structuredContent?.text).toBe(TXT_CONTENT);

    // 6. get_card_attachment for PDF omits inline bytes and returns download guidance
    const callsBeforePdf = recordedCalls.length;
    const pdfRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 205,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, attachmentId: ATT_PDF_ID },
        },
      },
      sessionHeaders,
    );
    const pdfResult = pdfRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: { readonly contentOmitted?: boolean; readonly reason?: string };
    };
    expect(pdfResult.isError).toBeUndefined();
    expect(pdfResult.structuredContent?.contentOmitted).toBe(true);
    expect(pdfResult.structuredContent?.reason).toBe("unsupported_inline_mime_type");
    expect(pdfResult.content[0]?.text).toContain("Arti Studio");
    expect(recordedCalls.slice(callsBeforePdf).some((c) => c.url.endsWith("/download"))).toBe(
      false,
    );

    // 7. get_card_attachment for oversized image (> 5 MiB) omits inline bytes without downloading
    const callsBeforeBig = recordedCalls.length;
    const bigRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 206,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, attachmentId: ATT_BIG_ID },
        },
      },
      sessionHeaders,
    );
    const bigResult = bigRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: { readonly contentOmitted?: boolean; readonly reason?: string };
    };
    expect(bigResult.isError).toBeUndefined();
    expect(bigResult.structuredContent?.contentOmitted).toBe(true);
    expect(bigResult.structuredContent?.reason).toBe("exceeds_inline_limit");
    expect(bigResult.content[0]?.text).toContain("5 MiB");
    expect(recordedCalls.slice(callsBeforeBig).some((c) => c.url.endsWith("/download"))).toBe(
      false,
    );

    // 8. get_card_attachment for unknown attachmentId returns NOT_FOUND
    const missingRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 207,
        method: "tools/call",
        params: {
          name: "get_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            attachmentId: "att_01HZX8K3J5M7N9P2Q4R6S8T999",
          },
        },
      },
      sessionHeaders,
    );
    const missingResult = missingRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: {
        readonly error?: { readonly code?: string; readonly status?: number };
      };
    };
    expect(missingResult.isError).toBe(true);
    expect(missingResult.structuredContent?.error?.status).toBe(404);
    expect(missingResult.structuredContent?.error?.code).toBe("NOT_FOUND");

    // 9. add_card_attachment PNG + text roundtrip via multipart FormData
    const addPngRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 208,
        method: "tools/call",
        params: {
          name: "add_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            filename: "after-fix.png",
            mimeType: "image/png",
            contentBase64: PNG_BASE64,
            idempotencyKey: "upload-png-1",
          },
        },
      },
      sessionHeaders,
    );
    const addPngResult = addPngRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: {
        readonly attachment?: { readonly id: string; readonly filename: string };
      };
    };
    expect(addPngResult.isError).toBeUndefined();
    expect(addPngResult.structuredContent?.attachment?.id).toBe(ATT_NEW_ID);
    expect(addPngResult.structuredContent?.attachment?.filename).toBe("after-fix.png");
    const lastPngUpload = recordedCalls[recordedCalls.length - 1];
    expect(lastPngUpload?.method).toBe("POST");
    expect(lastPngUpload?.uploadedFilename).toBe("after-fix.png");
    expect(lastPngUpload?.uploadedMimeType).toBe("image/png");
    expect(lastPngUpload?.uploadedBytes).toEqual(PNG_BYTES);
    expect(lastPngUpload?.idempotencyKey).toBe("upload-png-1");
    expect(lastPngUpload?.uploadedFormIdempotencyKey).toBe("upload-png-1");

    const addTxtRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 209,
        method: "tools/call",
        params: {
          name: "add_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            filename: "summary.md",
            mimeType: "text/markdown",
            contentBase64: TXT_BASE64,
          },
        },
      },
      sessionHeaders,
    );
    expect((addTxtRes.json?.result as { isError?: boolean })?.isError).toBeUndefined();
    expect(recordedCalls[recordedCalls.length - 1]?.uploadedBytes).toEqual(TXT_BYTES);

    // 10. add_card_attachment rejects oversized base64, invalid base64, and path-like filenames BEFORE API call
    const callsBeforeRejects = recordedCalls.length;
    const oversizedBase64 = "A".repeat(Math.ceil((5 * 1024 * 1024) / 3) * 4 + 4);
    const oversizedRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 210,
        method: "tools/call",
        params: {
          name: "add_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            filename: "too-big.png",
            mimeType: "image/png",
            contentBase64: oversizedBase64,
          },
        },
      },
      sessionHeaders,
    );
    const oversizedResult = oversizedRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
    };
    expect(oversizedResult.isError).toBe(true);
    expect(oversizedResult.content[0]?.text).toContain("5 MiB");
    expect(oversizedResult.content[0]?.text).toContain("20 MiB");

    const invalidBase64Res = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 211,
        method: "tools/call",
        params: {
          name: "add_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            filename: "bad.txt",
            mimeType: "text/plain",
            contentBase64: "not valid base64!!!",
          },
        },
      },
      sessionHeaders,
    );
    const invalidBase64Result = invalidBase64Res.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
    };
    expect(invalidBase64Result.isError).toBe(true);
    expect(invalidBase64Result.content[0]?.text).toContain("Invalid base64");

    const pathFilenameRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 212,
        method: "tools/call",
        params: {
          name: "add_card_attachment",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            filename: "../etc/passwd",
            mimeType: "text/plain",
            contentBase64: TXT_BASE64,
          },
        },
      },
      sessionHeaders,
    );
    const pathFilenameResult = pathFilenameRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
    };
    expect(pathFilenameResult.isError).toBe(true);
    expect(pathFilenameResult.content[0]?.text).toContain("Local file paths");
    expect(recordedCalls.length).toBe(callsBeforeRejects);

    // 11. remove_card_attachment calls DELETE and returns confirmation
    const removeRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 213,
        method: "tools/call",
        params: {
          name: "remove_card_attachment",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, attachmentId: ATT_PNG_ID },
        },
      },
      sessionHeaders,
    );
    const removeResult = removeRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly removed?: boolean; readonly attachmentId?: string };
    };
    expect(removeResult.isError).toBeUndefined();
    expect(removeResult.structuredContent?.removed).toBe(true);
    expect(removeResult.structuredContent?.attachmentId).toBe(ATT_PNG_ID);
    expect(
      recordedCalls.some(
        (c) =>
          c.method === "DELETE" &&
          c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/${ATT_PNG_ID}`),
      ),
    ).toBe(true);
  });

  it("supports get_card, create_card_attachment_upload_ticket, and get_board includeDescriptions", async () => {
    const BLOCKER_CARD_ID = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C2";
    const ATT_ID = "att_01HZX8K3J5M7N9P2Q4R6S8T0A9";
    const FULL_SHA = "e".repeat(64);
    const UPLOAD_URL =
      "http://localhost:4000/v1/boards/upload-tickets/upl_ticket_single_use_abc123";
    const EXPIRES_AT = "2026-01-15T12:02:00.000Z";

    const richCard = {
      ...SAMPLE_BOARD_CARD,
      description: "Full multi-line spec\nLine 2 with acceptance criteria",
      claimedBy: "worker-alpha",
      claimedAt: NOW,
      leaseExpiresAt: EXPIRES_AT,
      agentStatus: "working",
      progressNote: "Implementing upload ticket flow",
      blocked: true,
      blockedReason: "Waiting on API route",
      blockedByCardIds: [BLOCKER_CARD_ID],
      externalLinks: [{ label: "Tracking PR", url: "https://github.com/arti/arti/pull/42" }],
      attachmentCount: 1,
    };

    const sampleAttachment = {
      id: ATT_ID,
      cardId: CARD_ID,
      filename: "architecture.png",
      detectedMimeType: "image/png",
      sizeBytes: 2048,
      sha256: FULL_SHA,
      createdBy: "Edison",
      createdAt: NOW,
    };

    const sampleEvents = Array.from({ length: 18 }, (_, index) => ({
      id: `evt_01HZX8K3J5M7N9P2Q4R6S8T${String(index).padStart(3, "0")}`,
      cardId: CARD_ID,
      actorType: index % 2 === 0 ? "agent" : "human",
      actorName: index % 2 === 0 ? "worker-alpha" : "Edison",
      kind: index === 17 ? "comment" : "status_change",
      body: `Event summary #${index + 1}`,
      createdAt: `2026-01-15T12:${String(index).padStart(2, "0")}:00.000Z`,
    }));

    const recordedCalls: Array<{
      readonly url: string;
      readonly method: string;
      readonly body: unknown;
    }> = [];

    const customFetch: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      let body: unknown;
      if (typeof init?.body === "string" && init.body.length > 0) {
        body = JSON.parse(init.body);
      }
      recordedCalls.push({ url, method, body });
      const parsed = new URL(url);

      if (method === "GET" && parsed.pathname === `/v1/boards/${BOARD_ID}`) {
        return jsonResponse({
          board: SAMPLE_BOARD_SUMMARY,
          cards: [richCard],
        });
      }

      if (method === "GET" && parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}`) {
        return jsonResponse({
          card: richCard,
          events: sampleEvents,
        });
      }

      if (
        method === "GET" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments`
      ) {
        return jsonResponse({
          attachments: [sampleAttachment],
          total: 1,
          limit: 20,
          offset: 0,
        });
      }

      if (
        method === "POST" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/upload-ticket`
      ) {
        const reqBody = (body ?? {}) as {
          readonly maxBytes?: number;
          readonly ttlSeconds?: number;
        };
        return jsonResponse(
          {
            ticket: "upl_ticket_single_use_abc123",
            uploadUrl: UPLOAD_URL,
            expiresAt: EXPIRES_AT,
            boardId: BOARD_ID,
            cardId: CARD_ID,
            maxBytes: reqBody.maxBytes ?? 20 * 1024 * 1024,
            allowedMimeTypes: ["image/png", "image/jpeg", "application/pdf", "text/plain"],
          },
          201,
        );
      }

      return jsonResponse(
        { error: { code: "NOT_FOUND", message: `Unhandled: ${method} ${parsed.pathname}` } },
        404,
      );
    };

    const app = createMcpApp({ config: makeConfig(), fetchFn: customFetch });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. get_card returns full description, metadata, full attachment SHA-256, and last 15 events
    const getCardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 300,
        method: "tools/call",
        params: { name: "get_card", arguments: { boardId: BOARD_ID, cardId: CARD_ID } },
      },
      sessionHeaders,
    );
    expect(getCardRes.response.status).toBe(200);
    const getCardResult = getCardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly card?: { readonly id: string };
        readonly attachments?: Array<{ readonly id: string; readonly sha256: string }>;
        readonly events?: Array<{ readonly id: string }>;
        readonly studioUrl?: string;
      };
    };
    expect(getCardResult.isError).toBeUndefined();
    const cardText = getCardResult.content[0]?.text ?? "";
    expect(cardText).toContain(`Card "${richCard.title}" (${CARD_ID}) [BLOCKED]`);
    expect(cardText).toContain("Claimed by: worker-alpha");
    expect(cardText).toContain("Progress: Implementing upload ticket flow");
    expect(cardText).toContain("Blocked reason: Waiting on API route");
    expect(cardText).toContain(`Blocked by: ${BLOCKER_CARD_ID}`);
    expect(cardText).toContain("Tags: mcp, boards");
    expect(cardText).toContain(`Linked artifacts: ${ARTIFACT_ID}`);
    expect(cardText).toContain(
      "External links: Tracking PR (https://github.com/arti/arti/pull/42)",
    );
    expect(cardText).toContain(
      "Input request (approval): Should claim_card default leaseSeconds to 900?",
    );
    expect(cardText).toContain("Input options: Yes (900s) | Use 1800s");
    expect(cardText).toContain("Input answer: Yes (900s)");
    expect(cardText).toContain("Description:");
    expect(cardText).toContain("Full multi-line spec");
    expect(cardText).toContain("Line 2 with acceptance criteria");
    expect(cardText).toContain("architecture.png");
    expect(cardText).toContain(ATT_ID);
    expect(cardText).toContain(FULL_SHA);
    expect(cardText).toContain("Recent events (15 of 18):");
    expect(cardText).toContain("Event summary #18");
    expect(cardText).toContain("Event summary #4");
    expect(cardText).not.toContain("Event summary #1\n");
    expect(cardText).toContain(`Board: http://localhost:5173/b/${BOARD_ID}`);
    expect(getCardResult.structuredContent?.card?.id).toBe(CARD_ID);
    expect(getCardResult.structuredContent?.attachments).toHaveLength(1);
    expect(getCardResult.structuredContent?.events).toHaveLength(18);
    expect(getCardResult.structuredContent?.studioUrl).toBe(`http://localhost:5173/b/${BOARD_ID}`);

    // 2. create_card_attachment_upload_ticket returns uploadUrl, expiresAt, maxBytes, and curl command
    const ticketRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 301,
        method: "tools/call",
        params: {
          name: "create_card_attachment_upload_ticket",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            maxBytes: 10 * 1024 * 1024,
            ttlSeconds: 180,
          },
        },
      },
      sessionHeaders,
    );
    expect(ticketRes.response.status).toBe(200);
    const ticketResult = ticketRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: {
        readonly ticket?: string;
        readonly uploadUrl?: string;
        readonly expiresAt?: string;
        readonly maxBytes?: number;
        readonly allowedMimeTypes?: readonly string[];
      };
    };
    expect(ticketResult.isError).toBeUndefined();
    const ticketText = ticketResult.content[0]?.text ?? "";
    expect(ticketText).toContain(`Upload URL: ${UPLOAD_URL}`);
    expect(ticketText).toContain(`Expires at: ${EXPIRES_AT} (single-use)`);
    expect(ticketText).toContain(`Max bytes: ${10 * 1024 * 1024}`);
    expect(ticketText).toContain(
      "Allowed MIME types: image/png, image/jpeg, application/pdf, text/plain",
    );
    expect(ticketText).toContain(`curl -sf -X POST "${UPLOAD_URL}" -F "file=@/path/to/file.png"`);
    expect(ticketResult.structuredContent?.uploadUrl).toBe(UPLOAD_URL);
    expect(ticketResult.structuredContent?.maxBytes).toBe(10 * 1024 * 1024);
    expect(
      recordedCalls.some(
        (c) =>
          c.method === "POST" &&
          c.url.endsWith(`/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments/upload-ticket`) &&
          JSON.stringify(c.body) ===
            JSON.stringify({ maxBytes: 10 * 1024 * 1024, ttlSeconds: 180 }),
      ),
    ).toBe(true);

    // 3. get_board with includeDescriptions: false omits Description: while keeping compact metadata
    const compactBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 302,
        method: "tools/call",
        params: {
          name: "get_board",
          arguments: { boardId: BOARD_ID, includeDescriptions: false },
        },
      },
      sessionHeaders,
    );
    expect(compactBoardRes.response.status).toBe(200);
    const compactBoardResult = compactBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
    };
    expect(compactBoardResult.isError).toBeUndefined();
    const compactText = compactBoardResult.content[0]?.text ?? "";
    expect(compactText).not.toContain("Description:");
    expect(compactText).not.toContain("Full multi-line spec");
    expect(compactText).toContain("Tags: mcp, boards");
    expect(compactText).toContain(`Linked artifacts: ${ARTIFACT_ID}`);
    expect(compactText).toContain(
      "External links: Tracking PR (https://github.com/arti/arti/pull/42)",
    );
    expect(compactText).toContain("| 1 attachment(s)");
    expect(compactText).toContain("Progress: Implementing upload ticket flow");
    expect(compactText).toContain("Input answer: Yes (900s)");

    // 4. get_board with default includeDescriptions keeps Description:
    const fullBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 303,
        method: "tools/call",
        params: {
          name: "get_board",
          arguments: { boardId: BOARD_ID },
        },
      },
      sessionHeaders,
    );
    expect(fullBoardRes.response.status).toBe(200);
    const fullBoardResult = fullBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly type: string; readonly text?: string }>;
    };
    expect(fullBoardResult.isError).toBeUndefined();
    expect(fullBoardResult.content[0]?.text).toContain("Description:");
    expect(fullBoardResult.content[0]?.text).toContain("Full multi-line spec");
  });

  it("handles canonical /v1/artifacts/validate { ok, durationMs, resolvedImports }, compiler diagnostics, transport errors, malformed payloads, and inspector_unavailable guidance", async () => {
    let mode: "ok_vfs" | "invalid_code" | "transport_error" | "malformed_body" = "ok_vfs";
    let lastValidateBody: unknown = null;

    const customFetch: FetchFn = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname === "/v1/artifacts/validate") {
        lastValidateBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        if (mode === "transport_error") {
          throw new TypeError("fetch failed: ECONNREFUSED");
        }
        if (mode === "malformed_body") {
          return jsonResponse({ unexpected: true }, 200);
        }
        if (mode === "invalid_code") {
          return jsonResponse(
            {
              ok: false,
              durationMs: 8,
              diagnostics: [
                {
                  file: "App.tsx",
                  line: 3,
                  column: 12,
                  severity: "error",
                  message: "Unexpected token",
                  snippet: "export default function Broken( {",
                },
              ],
            },
            200,
          );
        }
        return jsonResponse(
          {
            ok: true,
            durationMs: 19,
            diagnostics: [],
            resolvedImports: ["lucide-react", "react", "react-dom"],
          },
          200,
        );
      }

      if (url.pathname === `/v1/artifacts/${ARTIFACT_ID}/inspect`) {
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: "INSPECTOR_UNAVAILABLE: Headless inspector service is not configured",
            },
          },
          503,
        );
      }

      return jsonResponse({ error: { code: "NOT_FOUND", message: "Unhandled route" } }, 404);
    };

    const app = createMcpApp({ config: makeConfig(), fetchFn: customFetch });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. Canonical multi-file spec VFS with API { ok: true, durationMs, resolvedImports }
    const specFiles = {
      "App.tsx": 'import { FileText } from "lucide-react"; export default () => <FileText />;',
      "spec-meta.json": '{"title":"Spec"}',
      "spec/overview.md": "# Overview",
      "components/SpecTemplate.tsx": "export const SpecTemplate = () => null;",
    };
    const okRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 401,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            entrypoint: "App.tsx",
            files: specFiles,
          },
        },
      },
      sessionHeaders,
    );
    expect(okRes.response.status).toBe(200);
    const okResult = okRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly valid?: boolean;
        readonly ok?: boolean;
        readonly compileMs?: number;
        readonly resolvedImports?: readonly string[];
      };
    };
    expect(okResult.isError).toBeUndefined();
    expect(okResult.structuredContent?.valid).toBe(true);
    expect(okResult.structuredContent?.ok).toBe(true);
    expect(okResult.structuredContent?.compileMs).toBe(19);
    expect(okResult.structuredContent?.resolvedImports).toEqual([
      "lucide-react",
      "react",
      "react-dom",
    ]);
    expect(okResult.content[0]?.text).toContain("Validation passed in 19ms");
    expect(okResult.content[0]?.text).toContain("Resolved imports: lucide-react, react, react-dom");
    expect(lastValidateBody).toEqual({
      mimeType: "application/vnd.arti.react",
      entrypoint: "App.tsx",
      files: specFiles,
    });

    // 2. Invalid code returns isError: true with actionable diagnostics + snippet
    mode = "invalid_code";
    const invalidRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 402,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            content: "export default function Broken( {",
          },
        },
      },
      sessionHeaders,
    );
    const invalidResult = invalidRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly valid?: boolean;
        readonly diagnostics?: Array<{ readonly file?: string; readonly message?: string }>;
      };
    };
    expect(invalidResult.isError).toBe(true);
    expect(invalidResult.structuredContent?.valid).toBe(false);
    expect(invalidResult.structuredContent?.diagnostics?.length).toBe(1);
    expect(invalidResult.content[0]?.text).toContain("[ERROR] App.tsx:3:12: Unexpected token");
    expect(invalidResult.content[0]?.text).toContain("export default function Broken( {");

    // 3. Transport failure returns clear TRANSPORT_ERROR instead of zero-diagnostic validation failure
    mode = "transport_error";
    const transportRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 403,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            content: "export default () => <div />;",
          },
        },
      },
      sessionHeaders,
    );
    const transportResult = transportRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: { readonly error?: { readonly code?: string } };
    };
    expect(transportResult.isError).toBe(true);
    expect(transportResult.structuredContent?.error?.code).toBe("TRANSPORT_ERROR");
    expect(transportResult.content[0]?.text).toContain("TRANSPORT_ERROR");
    expect(transportResult.content[0]?.text).toContain("not an artifact validation error");

    // 4. Malformed upstream payload returns INVALID_UPSTREAM_RESPONSE instead of 0-diagnostic failure
    mode = "malformed_body";
    const malformedRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 404,
        method: "tools/call",
        params: {
          name: "validate_artifact",
          arguments: {
            mimeType: "application/vnd.arti.react",
            content: "export default () => <div />;",
          },
        },
      },
      sessionHeaders,
    );
    const malformedResult = malformedRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly error?: { readonly code?: string } };
    };
    expect(malformedResult.isError).toBe(true);
    expect(malformedResult.structuredContent?.error?.code).toBe("INVALID_UPSTREAM_RESPONSE");

    // 5. inspect_artifact returns inspector_unavailable with workbenchUrl + manualAlternative
    const inspectRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 405,
        method: "tools/call",
        params: {
          name: "inspect_artifact",
          arguments: { artifactId: ARTIFACT_ID, version: 2 },
        },
      },
      sessionHeaders,
    );
    const inspectResult = inspectRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly status?: string;
        readonly workbenchUrl?: string;
        readonly manualAlternative?: string;
      };
    };
    expect(inspectResult.isError).toBeUndefined();
    expect(inspectResult.structuredContent?.status).toBe("inspector_unavailable");
    expect(inspectResult.structuredContent?.workbenchUrl).toBe(
      `http://localhost:5173/a/${ARTIFACT_ID}?v=2`,
    );
    expect(inspectResult.structuredContent?.manualAlternative).toContain("validate_artifact");
    expect(inspectResult.content[0]?.text).toContain("Manual verification:");
  });

  it("exposes custom board workflow, card transitions/approvals/evidence, sends X-Arti-Client: mcp, and formats denied-transition errors", async () => {
    const workflow = createDeliveryGatedWorkflow();
    const customBoard = {
      ...SAMPLE_BOARD_SUMMARY,
      workflow,
      cardCounts: {
        backlog: 0,
        ready: 1,
        in_progress: 0,
        needs_input: 0,
        in_review: 0,
        ready_to_merge: 1,
        deploying: 0,
        done: 0,
      },
      needsInputCount: 0,
    };
    const workflowCard = {
      ...SAMPLE_BOARD_CARD,
      column: "ready_to_merge",
      revision: 3,
      workflowEvidence: {
        commitSha: "abc1234",
        ciStatus: "passed" as const,
        reviewStatus: "approved" as const,
        prUrl: "https://github.com/org/repo/pull/42",
      },
    };
    const approvals = [
      {
        id: "apr_01HZX8K3J5M7N9P2Q4R6S8T0A1",
        boardId: BOARD_ID,
        cardId: CARD_ID,
        fromLaneId: "in_review",
        toLaneId: "ready_to_merge",
        scope: "transition" as const,
        decision: "approved" as const,
        approverType: "human" as const,
        approverId: "usr_01",
        approverName: "Edison",
        cardRevision: 3,
        commitSha: "abc1234",
        evidence: null,
        stale: false,
        staleReason: null,
        createdAt: NOW,
      },
      {
        id: "apr_01HZX8K3J5M7N9P2Q4R6S8T0A2",
        boardId: BOARD_ID,
        cardId: CARD_ID,
        fromLaneId: "ready_to_merge",
        toLaneId: "deploying",
        scope: "merge" as const,
        decision: "approved" as const,
        approverType: "human" as const,
        approverId: "usr_01",
        approverName: "Edison",
        cardRevision: 2,
        commitSha: "old9999",
        evidence: null,
        stale: true,
        staleReason: "Commit SHA changed from old9999 to abc1234",
        createdAt: NOW,
      },
    ];
    const availableTransitions = [
      {
        toLaneId: "deploying",
        toLaneLabel: "Deploying",
        toLaneRole: "deployment" as const,
        actorPolicy: "both" as const,
        requiresApproval: true,
        requiredChecks: ["human_approval", "ci_green", "review_approved"] as const,
        operationalAction: "merge" as const,
        label: "Merge & Start Deploy",
        canActAsHuman: true,
        canActAsAgent: false,
        humanBlockedReasons: [],
        agentBlockedReasons: ["Human approval for this transition is stale"],
        approvalStatus: "stale" as const,
      },
      {
        toLaneId: "in_review",
        toLaneLabel: "In Review",
        toLaneRole: "review" as const,
        actorPolicy: "both" as const,
        requiresApproval: false,
        requiredChecks: [] as const,
        operationalAction: "none" as const,
        label: "Return to Review",
        canActAsHuman: true,
        canActAsAgent: true,
        humanBlockedReasons: [],
        agentBlockedReasons: [],
        approvalStatus: "not_required" as const,
      },
    ];

    const recordedCalls: Array<{
      readonly method: string;
      readonly pathname: string;
      readonly clientHeader: string | null;
      readonly body: unknown;
    }> = [];

    const customFetch: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const parsed = new URL(url);
      const body =
        typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined;
      recordedCalls.push({
        method,
        pathname: parsed.pathname,
        clientHeader: headers.get("x-arti-client"),
        body,
      });

      if (method === "POST" && parsed.pathname === "/v1/boards") {
        return jsonResponse(customBoard, 201);
      }
      if (method === "GET" && parsed.pathname === `/v1/boards/${BOARD_ID}`) {
        return jsonResponse({ board: customBoard, cards: [workflowCard] });
      }
      if (method === "GET" && parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}`) {
        return jsonResponse({
          card: workflowCard,
          events: [],
          approvals,
          availableTransitions,
        });
      }
      if (
        method === "GET" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/attachments`
      ) {
        return jsonResponse({ attachments: [], total: 0, limit: 200, offset: 0 });
      }
      if (method === "PATCH" && parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}`) {
        const patch = (body ?? {}) as {
          readonly column?: string;
          readonly workflowEvidence?: unknown;
        };
        if (patch.column === "done") {
          return jsonResponse(
            {
              error: {
                code: "FORBIDDEN",
                message: 'Transition from "ready_to_merge" to "done" requires human approval',
                details: {
                  fromLaneId: "ready_to_merge",
                  toLaneId: "done",
                  approvalStatus: "missing",
                  reasons: [
                    'Transition from "ready_to_merge" to "done" is restricted to human_only',
                    "Missing active human approval for revision 3",
                  ],
                  allowedTransitions: [
                    {
                      to: "deploying",
                      actorPolicy: "both",
                      requiresApproval: true,
                      requiredChecks: ["human_approval", "ci_green"],
                    },
                  ],
                },
              },
            },
            403,
          );
        }
        return jsonResponse({
          ...workflowCard,
          column: patch.column ?? workflowCard.column,
          workflowEvidence: patch.workflowEvidence ?? workflowCard.workflowEvidence,
        });
      }
      if (
        method === "POST" &&
        parsed.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/submit-review`
      ) {
        const req = (body ?? {}) as { readonly workflowEvidence?: unknown };
        return jsonResponse({
          ...workflowCard,
          column: "in_review",
          workflowEvidence: req.workflowEvidence ?? workflowCard.workflowEvidence,
        });
      }

      return jsonResponse({ error: { code: "NOT_FOUND", message: "Unhandled route" } }, 404);
    };

    const app = createMcpApp({ config: makeConfig(), fetchFn: customFetch });
    const sessionId = await initializeSession(app);
    const sessionHeaders = { "Mcp-Session-Id": sessionId };

    // 1. create_board forwards workflowPresetId
    const createBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 501,
        method: "tools/call",
        params: {
          name: "create_board",
          arguments: { title: "Delivery Board", workflowPresetId: "delivery_gated" },
        },
      },
      sessionHeaders,
    );
    expect(createBoardRes.response.status).toBe(200);
    expect(
      recordedCalls.some(
        (c) =>
          c.method === "POST" &&
          c.pathname === "/v1/boards" &&
          c.clientHeader === "mcp" &&
          (c.body as { workflowPresetId?: string })?.workflowPresetId === "delivery_gated",
      ),
    ).toBe(true);

    // 2. get_board exposes custom workflow lanes, transitions, operationalPolicy, and dynamic counts
    const getBoardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 502,
        method: "tools/call",
        params: { name: "get_board", arguments: { boardId: BOARD_ID } },
      },
      sessionHeaders,
    );
    const getBoardResult = getBoardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly workflow?: { readonly presetId?: string; readonly lanes?: unknown[] };
      };
    };
    expect(getBoardResult.isError).toBeUndefined();
    const boardText = getBoardResult.content[0]?.text ?? "";
    expect(boardText).toContain("ready_to_merge=1");
    expect(boardText).toContain("deploying=0");
    expect(boardText).toContain("Workflow: preset=delivery_gated");
    expect(boardText).toContain('ready_to_merge ("Ready to Merge") [role: merge_ready]');
    expect(boardText).toContain("ready_to_merge -> deploying");
    expect(boardText).toContain("merge: mode=agent_with_gates");
    expect(boardText).toContain("deploy: mode=human_only");
    expect(getBoardResult.structuredContent?.workflow?.presetId).toBe("delivery_gated");
    expect(getBoardResult.structuredContent?.workflow?.lanes).toHaveLength(8);

    // 3. get_card exposes revision, workflowEvidence, approvals (active & stale), and availableTransitions
    const getCardRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 503,
        method: "tools/call",
        params: { name: "get_card", arguments: { boardId: BOARD_ID, cardId: CARD_ID } },
      },
      sessionHeaders,
    );
    const getCardResult = getCardRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
      readonly structuredContent?: {
        readonly card?: {
          readonly revision?: number;
          readonly workflowEvidence?: { commitSha?: string };
        };
        readonly approvals?: unknown[];
        readonly availableTransitions?: unknown[];
      };
    };
    expect(getCardResult.isError).toBeUndefined();
    const cardText = getCardResult.content[0]?.text ?? "";
    expect(cardText).toContain("Revision: 3");
    expect(cardText).toContain(
      "Workflow evidence: commitSha=abc1234, ciStatus=passed, reviewStatus=approved",
    );
    expect(cardText).toContain("[ACTIVE] in_review -> ready_to_merge");
    expect(cardText).toContain("[STALE] ready_to_merge -> deploying");
    expect(cardText).toContain("Commit SHA changed from old9999 to abc1234");
    expect(cardText).toContain(
      '-> deploying ("Deploying") [actor: both, agentCanAct: no, approval: stale',
    );
    expect(cardText).toContain("Agent blocked: Human approval for this transition is stale");
    expect(getCardResult.structuredContent?.card?.revision).toBe(3);
    expect(getCardResult.structuredContent?.card?.workflowEvidence?.commitSha).toBe("abc1234");
    expect(getCardResult.structuredContent?.approvals).toHaveLength(2);
    expect(getCardResult.structuredContent?.availableTransitions).toHaveLength(2);

    // 4. update_card moves card to custom lane with workflowEvidence
    const moveRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 504,
        method: "tools/call",
        params: {
          name: "update_card",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            column: "deploying",
            workflowEvidence: {
              commitSha: "abc1234",
              ciStatus: "passed",
              reviewStatus: "approved",
              deploymentEnvironment: "staging",
            },
          },
        },
      },
      sessionHeaders,
    );
    const moveResult = moveRes.json?.result as {
      readonly isError?: boolean;
      readonly structuredContent?: { readonly card?: { readonly column?: string } };
    };
    expect(moveResult.isError).toBeUndefined();
    expect(moveResult.structuredContent?.card?.column).toBe("deploying");

    // 5. submit_for_review forwards workflowEvidence
    const submitRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 505,
        method: "tools/call",
        params: {
          name: "submit_for_review",
          arguments: {
            boardId: BOARD_ID,
            cardId: CARD_ID,
            summary: "Ready for review",
            workflowEvidence: { commitSha: "def5678", ciStatus: "passed" },
          },
        },
      },
      sessionHeaders,
    );
    const submitResult = submitRes.json?.result as { isError?: boolean } | undefined;
    expect(submitResult?.isError).toBeUndefined();
    expect(
      recordedCalls.some(
        (c) =>
          c.method === "POST" &&
          c.pathname === `/v1/boards/${BOARD_ID}/cards/${CARD_ID}/submit-review` &&
          (c.body as { workflowEvidence?: { commitSha?: string } })?.workflowEvidence?.commitSha ===
            "def5678",
      ),
    ).toBe(true);

    // 6. Denied transition returns actionable error with reasons, approvalStatus, and allowedTransitions
    const deniedRes = await mcpPost(
      app,
      {
        jsonrpc: "2.0",
        id: 506,
        method: "tools/call",
        params: {
          name: "update_card",
          arguments: { boardId: BOARD_ID, cardId: CARD_ID, column: "done" },
        },
      },
      sessionHeaders,
    );
    const deniedResult = deniedRes.json?.result as {
      readonly isError?: boolean;
      readonly content: Array<{ readonly text?: string }>;
    };
    expect(deniedResult.isError).toBe(true);
    const deniedText = deniedResult.content[0]?.text ?? "";
    expect(deniedText).toContain("Blocked reasons:");
    expect(deniedText).toContain("restricted to human_only");
    expect(deniedText).toContain("Approval status: missing");
    expect(deniedText).toContain("Allowed transitions from current lane:");
    expect(deniedText).toContain(
      "-> deploying [actor: both, requiresApproval, checks: human_approval,ci_green]",
    );
    expect(deniedText).toContain("Inspect availableTransitions via get_card");
    expect(deniedText).not.toContain("Verify your token has the required scope");
    expect(recordedCalls.every((c) => c.clientHeader === "mcp")).toBe(true);
  });
});

/** Runs the command in a real shell with a stub curl and returns the arguments curl received. */
function parseCurlArgs(command: string): string[] {
  const output = execFileSync("/bin/sh", ["-c", `curl() { printf '%s\\0' "$@"; }\n${command}`], {
    encoding: "utf8",
  });
  return output.split("\0").slice(0, -1);
}

describe("buildAssetUploadCommand", () => {
  const url = "http://localhost:4000/v1/artifacts/art_1/assets/upload?ticket=a.b.c";

  it("builds one -F per path", () => {
    expect(buildAssetUploadCommand(url, ["assets/hero.avif", "assets/logo.png"])).toBe(
      `curl -sSf -X POST '${url}' -F 'assets/hero.avif=@./hero.avif' -F 'assets/logo.png=@./logo.png'`,
    );
  });

  it("keeps shell and curl metacharacters literal", () => {
    const command = buildAssetUploadCommand(url, [
      "assets/my hero.png",
      "assets/it's $(touch pwned) `id`.png",
      "assets/a;type-x,b.png",
      'assets/say "hi".png',
    ]);
    expect(parseCurlArgs(command)).toEqual([
      "-sSf",
      "-X",
      "POST",
      url,
      "-F",
      "assets/my hero.png=@./my hero.png",
      "-F",
      "assets/it's $(touch pwned) `id`.png=@./it's $(touch pwned) `id`.png",
      "-F",
      'assets/a;type-x,b.png=@"./a;type-x,b.png"',
      "-F",
      'assets/say "hi".png=@"./say \\"hi\\".png"',
    ]);
  });

  it("uses full local paths when basenames collide", () => {
    expect(parseCurlArgs(buildAssetUploadCommand(url, ["a/x.png", "b/x.png"]))).toEqual(
      expect.arrayContaining(["a/x.png=@./a/x.png", "b/x.png=@./b/x.png"]),
    );
  });

  it("reports paths that curl cannot send as a field name", () => {
    expect(describeUnsupportedAssetPath("assets/a=b.png")).toContain("rename");
    expect(describeUnsupportedAssetPath("assets/a%22b.png")).toContain("rename");
    expect(describeUnsupportedAssetPath("assets/a;b, c.png")).toBeNull();
    expect(describeUnsupportedAssetPath("src/App.tsx")).toBeNull();
  });
});

describe("artifact image assets", () => {
  const uploadUrl = `http://localhost:4000/v1/artifacts/${ARTIFACT_ID}/assets/upload?ticket=a.b.c`;
  const files = [
    SAMPLE_FILE,
    { ...SAMPLE_FILE, path: "assets/hero.avif", sizeBytes: 2048, mimeType: "image/avif" },
  ];

  interface ToolResult {
    readonly isError?: boolean;
    readonly content: Array<{ readonly text?: string }>;
    readonly structuredContent?: Record<string, unknown>;
  }

  async function setup() {
    const requests: Array<{ readonly path: string; readonly body: unknown }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const { pathname } = new URL(String(input));
      requests.push({
        path: pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (pathname === `/v1/artifacts/${ARTIFACT_ID}/assets/upload-ticket`) {
        const { paths } = JSON.parse(String(init?.body)) as { paths: string[] };
        return jsonResponse(
          {
            ticket: "a.b.c",
            uploadUrl,
            expiresAt: NOW,
            artifactId: ARTIFACT_ID,
            paths,
            maxBytes: 25 * 1024 * 1024,
            maxAssetBytes: 10 * 1024 * 1024,
            allowedMimeTypes: ["image/png", "image/avif"],
          },
          201,
        );
      }
      if (pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
        return jsonResponse({ artifact: SAMPLE_ARTIFACT, latestVersion: SAMPLE_VERSION_1, files });
      }
      if (pathname.endsWith("/files/App.tsx")) return new Response("source");
      if (pathname === "/v1/artifacts/validate") {
        return jsonResponse({ ok: true, durationMs: 1, diagnostics: [] });
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: pathname } }, 404);
    };
    const app = createMcpApp({ config: makeConfig(), fetchFn });
    const headers = { "Mcp-Session-Id": await initializeSession(app) };
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const { json } = await mcpPost(
        app,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } },
        headers,
      );
      return json?.result as unknown as ToolResult;
    };
    return { callTool, requests };
  }

  it("mints an upload ticket and returns a ready-to-run curl command", async () => {
    const { callTool, requests } = await setup();
    const result = await callTool("create_artifact_asset_upload_ticket", {
      artifactId: ARTIFACT_ID,
      paths: ["assets/hero.avif"],
      changeSummary: "Add hero",
      ttlSeconds: 60,
    });

    expect(result.isError).toBeUndefined();
    const command = `curl -sSf -X POST '${uploadUrl}' -F 'assets/hero.avif=@./hero.avif'`;
    const text = result.content[0]?.text ?? "";
    expect(text).toContain(command);
    expect(text).toContain(`Expires at: ${NOW} (single-use)`);
    expect(text).toContain("10 MiB per file, 25 MiB for the whole upload");
    expect(text).toContain("Do NOT read the files or repeat their content");
    expect(result.structuredContent).toMatchObject({ uploadUrl, uploadCommand: command });
    expect(requests.find((r) => r.path.endsWith("/upload-ticket"))?.body).toEqual({
      paths: ["assets/hero.avif"],
      changeSummary: "Add hero",
      ttlSeconds: 60,
    });
  });

  it("rejects invalid paths and paths curl cannot send, without minting a ticket", async () => {
    const { callTool, requests } = await setup();
    for (const path of ["assets/a=b.png", "../up.png"]) {
      const result = await callTool("create_artifact_asset_upload_ticket", {
        artifactId: ARTIFACT_ID,
        paths: [path],
      });
      expect(result.isError).toBe(true);
    }
    expect(requests.some((r) => r.path.endsWith("/upload-ticket"))).toBe(false);
  });

  it("lists assets in get_artifact without downloading them as text", async () => {
    const { callTool, requests } = await setup();
    const all = await callTool("get_artifact", { artifactId: ARTIFACT_ID, includeContent: true });
    expect(all.structuredContent?.contents).toEqual({ "App.tsx": "source" });
    expect(all.structuredContent?.files).toHaveLength(2);
    expect(all.structuredContent?.notes).toBeUndefined();
    expect(all.content[0]?.text).toContain("- assets/hero.avif (image/avif, 2 KiB)");

    const requested = await callTool("get_artifact", {
      artifactId: ARTIFACT_ID,
      includeContent: true,
      paths: ["assets/hero.avif"],
    });
    expect(requested.structuredContent?.contents).toEqual({});
    expect(requested.structuredContent?.notes).toEqual([
      "assets/hero.avif is a binary asset (image/avif, 2 KiB); its content is not returned as text.",
    ]);
    expect(requested.content[0]?.text).toContain("is a binary asset");
    expect(requests.some((r) => r.path.includes("/files/assets"))).toBe(false);
  });

  it("passes assetPaths to validation", async () => {
    const { callTool, requests } = await setup();
    const input = {
      mimeType: "application/vnd.arti.react",
      content: 'import hero from "./assets/hero.avif";',
      assetPaths: ["assets/hero.avif"],
    };
    await callTool("validate_artifact", input);
    expect(requests.at(-1)).toEqual({ path: "/v1/artifacts/validate", body: input });
  });
});
