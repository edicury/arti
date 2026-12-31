import { gzipSync } from "node:zlib";
import {
  isValidPreviewOriginUrl,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  MCP_APP_UI_TOOL_NAMES,
  mcpAppArtifactPayloadSchema,
} from "@arti/shared";
import { describe, expect, it } from "vitest";
import type { FetchFn } from "./api-client.js";
import { createMcpApp } from "./app.js";
import type { McpConfig } from "./config.js";
import { ARTI_TOOL_NAMES } from "./tools.js";
import { buildMcpAppViewerHtml } from "./ui/viewer-html.js";

const PREVIEW_ORIGIN = "https://preview.arti.example.com";
const API_ORIGIN = "https://api.arti.example.com";
const WEB_ORIGIN = "https://arti.example.com";
const MCP_ORIGIN = "https://mcp.arti.example.com";

const NOW = "2026-01-15T12:00:00.000Z";
const EXPIRES_AT = "2026-01-15T12:15:00.000Z";
const SHA = "b".repeat(64);
const ARTIFACT_ID = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
const VERSION_1_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
const VERSION_2_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V2";
const VERSION_3_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V3";
const WORKSPACE_ID = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
const PREVIEW_TOKEN_SECRET = "eyJhbGciOiJIUzI1NiJ9.c2NvcGVkX3ByZXZpZXdfdG9rZW4.sig_test_123";

const SAMPLE_ARTIFACT = {
  id: ARTIFACT_ID,
  workspaceId: WORKSPACE_ID,
  ownerId: "usr_01HZX8K3J5M7N9P2Q4R6S8T0US",
  title: "Quarterly Revenue Chart",
  description: "Interactive quarterly revenue visualization",
  mimeType: "application/vnd.arti.react",
  entrypoint: "App.tsx",
  visibility: "private",
  tags: ["finance", "chart"],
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
  changeSummary: "Updated chart",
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

function createTestConfig(): McpConfig {
  return {
    mcpPort: 4002,
    mcpOrigin: MCP_ORIGIN,
    apiOrigin: API_ORIGIN,
    webOrigin: WEB_ORIGIN,
    previewOrigin: PREVIEW_ORIGIN,
    authMode: "local",
    artiApiKey: "arti_test_key",
    inspectorUrl: undefined,
    allowedOrigins: undefined,
  };
}

function createMockFetch(options?: {
  readonly failPreviewToken?: boolean;
  readonly previewTokenRequests?: Array<{ readonly pathname: string; readonly body: unknown }>;
}): FetchFn {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = new URL(url).pathname;
    let body: unknown;
    if (typeof init?.body === "string" && init.body.length > 0) {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/preview-token`) {
      options?.previewTokenRequests?.push({ pathname, body });
      if (options?.failPreviewToken) {
        return new Response(
          JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Mint failed" } }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      const reqVersion = (body as { readonly version?: number | string } | undefined)?.version;
      const versionNumber = typeof reqVersion === "number" ? reqVersion : 1;
      return new Response(
        JSON.stringify({
          token: PREVIEW_TOKEN_SECRET,
          expiresAt: EXPIRES_AT,
          previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/${versionNumber}?token=${PREVIEW_TOKEN_SECRET}`,
          artifactId: ARTIFACT_ID,
          versionNumber,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && pathname === "/v1/artifacts") {
      return new Response(
        JSON.stringify({
          artifact: SAMPLE_ARTIFACT,
          latestVersion: SAMPLE_VERSION_1,
          files: [SAMPLE_FILE],
        }),
        {
          status: 201,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (method === "GET" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
      return new Response(
        JSON.stringify({
          artifact: SAMPLE_ARTIFACT,
          latestVersion: SAMPLE_VERSION_1,
          files: [SAMPLE_FILE],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "PATCH" && pathname === `/v1/artifacts/${ARTIFACT_ID}`) {
      const patch = (body ?? {}) as { readonly title?: string };
      return new Response(
        JSON.stringify({
          ...SAMPLE_ARTIFACT,
          title: patch.title ?? SAMPLE_ARTIFACT.title,
          latestVersionNumber: 2,
          latestVersionId: VERSION_2_ID,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/versions`) {
      return new Response(
        JSON.stringify({
          version: SAMPLE_VERSION_2,
          files: [{ ...SAMPLE_FILE, versionId: VERSION_2_ID }],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/restore`) {
      return new Response(
        JSON.stringify({
          version: SAMPLE_VERSION_3,
          files: [{ ...SAMPLE_FILE, versionId: VERSION_3_ID }],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (method === "POST" && pathname === `/v1/artifacts/${ARTIFACT_ID}/publish`) {
      return new Response(
        JSON.stringify({
          artifact: {
            ...SAMPLE_ARTIFACT,
            visibility: "public",
            slug: "quarterly-revenue",
            publishedVersionId: VERSION_1_ID,
          },
          publishedVersionId: VERSION_1_ID,
          slug: "quarterly-revenue",
          publicUrl: `${WEB_ORIGIN}/s/quarterly-revenue`,
          embedUrl: `${WEB_ORIGIN}/embed/quarterly-revenue`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };
}

interface JsonRpcResponse {
  readonly jsonrpc: string;
  readonly id?: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

interface ToolCallRpcResult {
  readonly isError?: boolean;
  readonly content?: Array<{ readonly type: string; readonly text?: string }>;
  readonly structuredContent?: Record<string, unknown>;
  readonly _meta?: {
    readonly artiPreview?: {
      readonly previewUrl?: string;
      readonly expiresAt?: string;
      readonly artifactId?: string;
      readonly versionNumber?: number;
      readonly previewOrigin?: string;
    };
  };
}

async function postMcpRpc(
  app: ReturnType<typeof createMcpApp>,
  payload: Record<string, unknown>,
  sessionId?: string,
): Promise<{
  readonly response: Response;
  readonly body: JsonRpcResponse;
  readonly sessionId: string | null;
}> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Origin: WEB_ORIGIN,
  };
  if (sessionId !== undefined) {
    headers["mcp-session-id"] = sessionId;
  }

  const response = await app.request("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  const returnedSessionId = response.headers.get("mcp-session-id");
  const rawText = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  let parsed: JsonRpcResponse;
  if (contentType.includes("text/event-stream")) {
    const dataLine = rawText.split("\n").find((line) => line.startsWith("data: "));
    parsed = JSON.parse((dataLine ?? "data: {}").slice("data: ".length)) as JsonRpcResponse;
  } else {
    parsed = rawText.length > 0 ? (JSON.parse(rawText) as JsonRpcResponse) : { jsonrpc: "2.0" };
  }

  return { response, body: parsed, sessionId: returnedSessionId };
}

async function initializeSession(app: ReturnType<typeof createMcpApp>): Promise<string> {
  const init = await postMcpRpc(app, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "mcp-apps-host-test", version: "1.0.0" },
    },
  });
  expect(init.response.status).toBe(200);
  expect(init.body.error).toBeUndefined();
  expect(init.sessionId).toBeTruthy();

  const sessionId = init.sessionId as string;
  const notify = await postMcpRpc(
    app,
    {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    },
    sessionId,
  );
  expect(notify.response.status).toBe(202);
  return sessionId;
}

function assertNoTokenLeakInModelFields(result: ToolCallRpcResult): void {
  const serializedContent = JSON.stringify(result.content ?? []);
  const serializedStructured = JSON.stringify(result.structuredContent ?? {});
  for (const serialized of [serializedContent, serializedStructured]) {
    expect(serialized).not.toContain("?token=");
    expect(serialized).not.toContain(PREVIEW_TOKEN_SECRET);
    expect(serialized).not.toContain(`/p/${ARTIFACT_ID}/v/`);
  }
}

describe("Phase 11 — MCP Apps inline UI", () => {
  it("lists ui://arti/viewer in resources/list with mcp-app MIME type and strict _meta.ui.csp", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch(),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 2, method: "resources/list", params: {} },
      sessionId,
    );

    expect(res.response.status).toBe(200);
    expect(res.body.error).toBeUndefined();

    const resources = (res.body.result?.resources ?? []) as Array<{
      readonly uri: string;
      readonly mimeType?: string;
      readonly _meta?: {
        readonly ui?: {
          readonly csp?: {
            readonly frameDomains?: string[];
            readonly connectDomains?: string[];
            readonly resourceDomains?: string[];
          };
        };
      };
    }>;

    const viewer = resources.find((r) => r.uri === MCP_APP_RESOURCE_URI);
    expect(viewer).toBeDefined();
    expect(viewer?.mimeType).toBe(MCP_APP_MIME_TYPE);

    const csp = viewer?._meta?.ui?.csp;
    expect(csp).toEqual({
      frameDomains: [PREVIEW_ORIGIN],
      connectDomains: [API_ORIGIN],
      resourceDomains: [],
    });

    const serializedCsp = JSON.stringify(csp);
    expect(serializedCsp).not.toContain("*");
    expect(serializedCsp).not.toContain("unsafe-eval");
  });

  it("reads self-contained ui://arti/viewer HTML under 150 KiB gzipped with SEP-1865 bridge hooks and hardened sandbox", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch(),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "resources/read",
        params: { uri: MCP_APP_RESOURCE_URI },
      },
      sessionId,
    );

    expect(res.response.status).toBe(200);
    expect(res.body.error).toBeUndefined();

    const contents = (res.body.result?.contents ?? []) as Array<{
      readonly uri: string;
      readonly mimeType?: string;
      readonly text?: string;
    }>;
    expect(contents).toHaveLength(1);
    expect(contents[0]?.uri).toBe(MCP_APP_RESOURCE_URI);
    expect(contents[0]?.mimeType).toBe(MCP_APP_MIME_TYPE);

    const html = contents[0]?.text ?? "";
    expect(html.length).toBeGreaterThan(200);

    // Zero external <script src="http..."> or <link href="http..."> tags
    expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i);
    expect(html).not.toMatch(/<link\b[^>]*\bhref\s*=\s*["']https?:\/\//i);

    // Bundle size budget: < 150 KiB gzipped
    const gzippedBytes = gzipSync(Buffer.from(html, "utf8")).byteLength;
    expect(gzippedBytes).toBeLessThan(150 * 1024);

    // Required SEP-1865 MCP Apps JSON-RPC methods & iframe sandbox
    expect(html).toContain("ui/initialize");
    expect(html).toContain("ui/notifications/tool-result");
    expect(html).toContain("ui/size-changed");
    expect(html).toContain("ui/open-link");
    expect(html).toMatch(/sandbox["']?\s*[,=]\s*["']allow-scripts allow-forms["']/);
    expect(html).not.toContain("allow-same-origin");
    expect(html).toMatch(/referrerpolicy["']?\s*[,=]\s*["']no-referrer["']/);
  });

  it("attaches _meta.ui.resourceUri to all 5 UI tools, marks mint_preview_token app-visible-only, and excludes non-UI tools", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch(),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 4, method: "tools/list", params: {} },
      sessionId,
    );

    expect(res.response.status).toBe(200);
    expect(res.body.error).toBeUndefined();

    const tools = (res.body.result?.tools ?? []) as Array<{
      readonly name: string;
      readonly annotations?: { readonly readOnlyHint?: boolean };
      readonly _meta?: {
        readonly ui?: {
          readonly resourceUri?: string;
          readonly visibility?: readonly string[];
        };
      };
    }>;

    expect(tools).toHaveLength(ARTI_TOOL_NAMES.length);

    const uiToolSet = new Set<string>(MCP_APP_UI_TOOL_NAMES);
    for (const tool of tools) {
      if (uiToolSet.has(tool.name)) {
        expect(tool._meta?.ui?.resourceUri).toBe(MCP_APP_RESOURCE_URI);
      } else if (tool.name === "mint_preview_token") {
        expect(tool._meta?.ui?.visibility).toEqual(["app"]);
        expect(tool.annotations?.readOnlyHint).toBe(true);
      } else {
        expect(tool._meta?.ui).toBeUndefined();
      }
    }

    const deleteTool = tools.find((t) => t.name === "delete_artifact");
    expect(deleteTool).toBeDefined();
    expect(deleteTool?._meta?.ui).toBeUndefined();
  });

  it("returns normalized payload + UI-only _meta.artiPreview across create/update/get/revert/publish without leaking tokens", async () => {
    const previewTokenRequests: Array<{ readonly pathname: string; readonly body: unknown }> = [];
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch({ previewTokenRequests }),
    });
    const sessionId = await initializeSession(app);

    // 1. create_artifact
    const createRes = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "create_artifact",
          arguments: {
            title: "Quarterly Revenue Chart",
            mimeType: "application/vnd.arti.react",
            content: "export default function App() { return <div>Revenue</div>; }",
          },
        },
      },
      sessionId,
    );
    const created = createRes.body.result as ToolCallRpcResult;
    expect(created.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(created);
    expect(created.content?.[0]?.text).toContain(`${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`);
    expect(created.structuredContent).toMatchObject({
      artifactId: ARTIFACT_ID,
      versionId: VERSION_1_ID,
      versionNumber: 1,
      title: SAMPLE_ARTIFACT.title,
      mimeType: SAMPLE_ARTIFACT.mimeType,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`,
    });
    expect(created.structuredContent?.artifact).toBeDefined();
    expect(created.structuredContent?.version).toBeDefined();
    expect(created._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/1?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 1,
      previewOrigin: PREVIEW_ORIGIN,
    });

    const parsedPayload = mcpAppArtifactPayloadSchema.safeParse({
      artifactId: created.structuredContent?.artifactId,
      versionId: created.structuredContent?.versionId,
      versionNumber: created.structuredContent?.versionNumber,
      title: created.structuredContent?.title,
      mimeType: created.structuredContent?.mimeType,
      workbenchUrl: created.structuredContent?.workbenchUrl,
    });
    expect(parsedPayload.success).toBe(true);

    // 2. update_artifact
    const updateRes = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "update_artifact",
          arguments: {
            artifactId: ARTIFACT_ID,
            title: "Updated Revenue Chart",
            content: "export default function App() { return <div>v2</div>; }",
          },
        },
      },
      sessionId,
    );
    const updated = updateRes.body.result as ToolCallRpcResult;
    expect(updated.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(updated);
    expect(updated.structuredContent).toMatchObject({
      artifactId: ARTIFACT_ID,
      versionId: VERSION_2_ID,
      versionNumber: 2,
      title: "Updated Revenue Chart",
      mimeType: SAMPLE_ARTIFACT.mimeType,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=2`,
    });
    expect(updated._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/2?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 2,
      previewOrigin: PREVIEW_ORIGIN,
    });

    // 3. get_artifact
    const getRes = await postMcpRpc(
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
      sessionId,
    );
    const fetched = getRes.body.result as ToolCallRpcResult;
    expect(fetched.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(fetched);
    expect(fetched.structuredContent).toMatchObject({
      artifactId: ARTIFACT_ID,
      versionId: VERSION_1_ID,
      versionNumber: 1,
      title: SAMPLE_ARTIFACT.title,
      mimeType: SAMPLE_ARTIFACT.mimeType,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`,
    });
    expect(fetched._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/1?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 1,
      previewOrigin: PREVIEW_ORIGIN,
    });

    // 4. revert_artifact
    const revertRes = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "revert_artifact",
          arguments: { artifactId: ARTIFACT_ID, targetVersion: 1 },
        },
      },
      sessionId,
    );
    const reverted = revertRes.body.result as ToolCallRpcResult;
    expect(reverted.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(reverted);
    expect(reverted.structuredContent).toMatchObject({
      artifactId: ARTIFACT_ID,
      versionId: VERSION_3_ID,
      versionNumber: 3,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=3`,
    });
    expect(reverted._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/3?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 3,
      previewOrigin: PREVIEW_ORIGIN,
    });

    // 5. publish_artifact
    const publishRes = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "publish_artifact",
          arguments: { artifactId: ARTIFACT_ID, visibility: "public" },
        },
      },
      sessionId,
    );
    const published = publishRes.body.result as ToolCallRpcResult;
    expect(published.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(published);
    expect(published.structuredContent).toMatchObject({
      artifactId: ARTIFACT_ID,
      versionNumber: 1,
      title: SAMPLE_ARTIFACT.title,
      mimeType: SAMPLE_ARTIFACT.mimeType,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`,
      shareUrl: `${WEB_ORIGIN}/s/quarterly-revenue`,
    });
    expect(published._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/1?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 1,
      previewOrigin: PREVIEW_ORIGIN,
    });

    expect(previewTokenRequests).toHaveLength(5);
  });

  it("degrades gracefully with stable workbenchUrl if preview token minting fails", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch({ failPreviewToken: true }),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "get_artifact",
          arguments: { artifactId: ARTIFACT_ID },
        },
      },
      sessionId,
    );

    const result = res.body.result as ToolCallRpcResult;
    expect(result.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(result);
    expect(result.structuredContent?.workbenchUrl).toBe(`${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`);
    expect(result._meta).toBeUndefined();
  });

  it("mints version-scoped preview capability via app-only mint_preview_token tool without leaking token in model fields", async () => {
    const previewTokenRequests: Array<{ readonly pathname: string; readonly body: unknown }> = [];
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch({ previewTokenRequests }),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "mint_preview_token",
          arguments: { artifactId: ARTIFACT_ID, version: 2 },
        },
      },
      sessionId,
    );

    expect(res.response.status).toBe(200);
    expect(res.body.error).toBeUndefined();
    const result = res.body.result as ToolCallRpcResult;
    expect(result.isError).toBeUndefined();
    assertNoTokenLeakInModelFields(result);

    expect(previewTokenRequests).toEqual([
      {
        pathname: `/v1/artifacts/${ARTIFACT_ID}/preview-token`,
        body: { version: 2 },
      },
    ]);
    expect(result.structuredContent).toEqual({
      artifactId: ARTIFACT_ID,
      versionNumber: 2,
      expiresAt: EXPIRES_AT,
      workbenchUrl: `${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=2`,
    });
    expect(result._meta?.artiPreview).toEqual({
      previewUrl: `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/2?token=${PREVIEW_TOKEN_SECRET}`,
      expiresAt: EXPIRES_AT,
      artifactId: ARTIFACT_ID,
      versionNumber: 2,
      previewOrigin: PREVIEW_ORIGIN,
    });
  });

  it("enforces viewer HTML security invariants, strict postMessage source checks, timeout, and mint_preview_token refresh", () => {
    expect(
      isValidPreviewOriginUrl(`${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/1?token=abc`, PREVIEW_ORIGIN),
    ).toBe(true);
    expect(isValidPreviewOriginUrl("https://evil.example.com/p/art_1/1", PREVIEW_ORIGIN)).toBe(
      false,
    );
    expect(isValidPreviewOriginUrl("javascript:alert(1)", PREVIEW_ORIGIN)).toBe(false);
    expect(isValidPreviewOriginUrl("data:text/html,<h1>x</h1>", PREVIEW_ORIGIN)).toBe(false);
    expect(
      isValidPreviewOriginUrl(`${PREVIEW_ORIGIN}/p/art_1/1`, "https://*.arti.example.com"),
    ).toBe(false);

    const html = buildMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });

    // Strict iframe sandboxing and referrer policy
    expect(html).toContain('iframe.setAttribute("sandbox", "allow-scripts allow-forms")');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain('iframe.setAttribute("referrerpolicy", "no-referrer")');

    // Preview URL validation enforces origin + canonical /p/<artifactId>/<version> path
    expect(html).toContain(PREVIEW_ORIGIN);
    expect(html).toContain("isValidPreviewOriginUrl");
    expect(html).toContain(
      '"/p/" + encodeURIComponent(expectedArtifactId) + "/" + String(expectedVersionNumber)',
    );
    expect(html).toContain("unmountPreviewIframe()");

    // Strict postMessage checks:
    // 1. arti.bridge.v1 messages ONLY from mountedIframe.contentWindow with origin check
    expect(html).toContain("mountedIframe && event.source === mountedIframe.contentWindow");
    expect(html).toContain('event.origin !== CONFIG.previewOrigin && event.origin !== "null"');
    expect(html).toContain('BRIDGE_PROTOCOL = "arti.bridge.v1"');
    expect(html).toContain('bridgeData.type === "arti:ready"');
    expect(html).toContain('bridgeData.type === "arti:error"');

    // 2. Host JSON-RPC messages ONLY from window.parent
    expect(html).toContain(
      "!window.parent || window.parent === window || event.source !== window.parent",
    );

    // 20s readiness timeout & explicit diagnostic states
    expect(html).toContain("READINESS_TIMEOUT_MS = 20000");
    expect(html).toContain('state.renderState = "timeout"');
    expect(html).toContain('state.renderState = "expired"');
    expect(html).toContain('state.renderState = "error"');
    expect(html).toContain('state.renderState = "unsupported"');
    expect(html).toContain('state.renderState = "ready"');

    // Refresh calls tools/call for mint_preview_token (with get_artifact fallback) with exact artifactId & version
    expect(html).toContain('"tools/call"');
    expect(html).toContain('requestedToolName || "mint_preview_token"');
    expect(html).toContain("version: state.versionNumber");

    // Copy Link & Open Fullscreen use getStableUrl() (never previewUrl)
    expect(html).toContain("return state.workbenchUrl || state.shareUrl || null;");
    expect(html).not.toContain("console.");

    // UI-only metadata delivery fallbacks: nested metadata + window.openai.toolResponseMetadata + auto mint_preview_token -> get_artifact fallback
    expect(html).toContain("extractArtiPreviewFromContainer");
    expect(html).toContain("readOpenAiPreviewMeta");
    expect(html).toContain("oai.toolResponseMetadata");
    expect(html).toContain("hydrateFromOpenAiGlobals");
    expect(html).toContain("openai:set_globals");
    expect(html).toContain('refreshPreviewToken(true, "mint_preview_token")');
    expect(html).toContain('refreshPreviewToken(autoFallback, "get_artifact")');
  });

  it("registers versioned ui://arti/viewer/v4 and legacy aliases serving identical v4 viewer HTML", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch(),
    });
    const sessionId = await initializeSession(app);

    const listRes = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 901, method: "resources/list", params: {} },
      sessionId,
    );
    const resources = (listRes.body.result as { resources: Array<{ uri: string }> }).resources;
    expect(resources.some((r) => r.uri === "ui://arti/viewer/v4")).toBe(true);
    expect(resources.some((r) => r.uri === "ui://arti/viewer/v3")).toBe(true);
    expect(resources.some((r) => r.uri === "ui://arti/viewer/v2")).toBe(true);
    expect(resources.some((r) => r.uri === "ui://arti/viewer")).toBe(true);

    const v4Res = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 902, method: "resources/read", params: { uri: "ui://arti/viewer/v4" } },
      sessionId,
    );
    const v3Res = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 903, method: "resources/read", params: { uri: "ui://arti/viewer/v3" } },
      sessionId,
    );
    const legacyRes = await postMcpRpc(
      app,
      { jsonrpc: "2.0", id: 904, method: "resources/read", params: { uri: "ui://arti/viewer" } },
      sessionId,
    );

    const v4Html = (v4Res.body.result as { contents: Array<{ text: string }> }).contents[0]?.text;
    const v3Html = (v3Res.body.result as { contents: Array<{ text: string }> }).contents[0]?.text;
    const legacyHtml = (legacyRes.body.result as { contents: Array<{ text: string }> }).contents[0]
      ?.text;
    expect(v4Html).toBeDefined();
    expect(v3Html).toBe(v4Html);
    expect(legacyHtml).toBe(v4Html);
  });
});
