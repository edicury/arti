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
const SHA = "b".repeat(64);
const ARTIFACT_ID = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
const VERSION_1_ID = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
const WORKSPACE_ID = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";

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

function createMockFetch(): FetchFn {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = new URL(url).pathname;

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

  it("reads self-contained ui://arti/viewer HTML under 150 KiB gzipped with SEP-1865 bridge hooks and sandbox", async () => {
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
    expect(html).toMatch(/sandbox["']?\s*[,=]\s*["']allow-scripts["']/);
  });

  it("attaches _meta.ui.resourceUri to all 5 UI tools and excludes non-UI tools like delete_artifact", async () => {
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
      readonly _meta?: { readonly ui?: { readonly resourceUri?: string } };
    }>;

    expect(tools).toHaveLength(ARTI_TOOL_NAMES.length);

    const uiToolSet = new Set<string>(MCP_APP_UI_TOOL_NAMES);
    for (const tool of tools) {
      if (uiToolSet.has(tool.name)) {
        expect(tool._meta?.ui?.resourceUri).toBe(MCP_APP_RESOURCE_URI);
      } else {
        expect(tool._meta?.ui).toBeUndefined();
      }
    }

    const deleteTool = tools.find((t) => t.name === "delete_artifact");
    expect(deleteTool).toBeDefined();
    expect(deleteTool?._meta?.ui).toBeUndefined();
  });

  it("enforces PREVIEW_ORIGIN origin-mismatch defense in shared validator and viewer HTML", () => {
    expect(isValidPreviewOriginUrl(`${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/v/1`, PREVIEW_ORIGIN)).toBe(
      true,
    );
    expect(isValidPreviewOriginUrl("https://evil.example.com/p/art_1/v/1", PREVIEW_ORIGIN)).toBe(
      false,
    );
    expect(isValidPreviewOriginUrl("javascript:alert(1)", PREVIEW_ORIGIN)).toBe(false);
    expect(isValidPreviewOriginUrl("data:text/html,<h1>x</h1>", PREVIEW_ORIGIN)).toBe(false);
    expect(
      isValidPreviewOriginUrl(`${PREVIEW_ORIGIN}/p/art_1/v/1`, "https://*.arti.example.com"),
    ).toBe(false);

    const html = buildMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });
    expect(html).toContain(PREVIEW_ORIGIN);
    expect(html).toContain("isValidPreviewOriginUrl");
    expect(html).toContain("securityError");
    // Verify iframe.src is only assigned after previewUrl passes origin validation
    expect(html).toContain("isValidPreviewOriginUrl(sc.previewUrl, CONFIG.previewOrigin)");
    expect(html).toContain("unmountPreviewIframe()");
    expect(html).toContain("iframe.src = url");
  });

  it("provides full human-readable text fallback alongside structuredContent for non-UI hosts", async () => {
    const app = createMcpApp({
      config: createTestConfig(),
      fetchFn: createMockFetch(),
    });
    const sessionId = await initializeSession(app);

    const res = await postMcpRpc(
      app,
      {
        jsonrpc: "2.0",
        id: 5,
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

    expect(res.response.status).toBe(200);
    expect(res.body.error).toBeUndefined();

    const result = res.body.result as {
      readonly isError?: boolean;
      readonly content?: Array<{ readonly type: string; readonly text?: string }>;
      readonly structuredContent?: Record<string, unknown>;
    };

    expect(result.isError).toBeUndefined();
    const text = result.content?.[0]?.text ?? "";
    expect(text).toContain(ARTIFACT_ID);
    expect(text).toContain(`${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`);
    expect(text).toContain(`${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/v/1`);

    const sc = result.structuredContent;
    expect(sc).toBeDefined();
    const parsedPayload = mcpAppArtifactPayloadSchema.safeParse({
      artifactId: sc?.artifactId,
      versionId: sc?.versionId,
      versionNumber: sc?.versionNumber,
      previewUrl: sc?.previewUrl,
      workbenchUrl: sc?.workbenchUrl,
    });
    expect(parsedPayload.success).toBe(true);
    expect(sc?.previewUrl).toBe(`${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/v/1`);
    expect(sc?.workbenchUrl).toBe(`${WEB_ORIGIN}/a/${ARTIFACT_ID}?v=1`);
  });
});
