import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  API_SCOPES,
  formatHealthzPayload,
  MetricsRegistry,
  PROMETHEUS_CONTENT_TYPE,
} from "@arti/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { type FetchFn, McpApiClient } from "./api-client.js";
import { type McpConfig, resolveMcpOrigin } from "./config.js";
import { registerArtiToolsAndResources } from "./tools.js";

export interface CreateMcpAppDeps {
  readonly config: McpConfig;
  readonly fetchFn?: FetchFn | undefined;
}

interface McpSessionEntry {
  readonly server: McpServer;
  readonly transport: WebStandardStreamableHTTPServerTransport;
  setAuthHeader: (header: string | undefined) => void;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const BEARER_HEADER_RE = /^Bearer\s+(\S+)$/i;
const MCP_VERSION = "0.1.0";
const VERIFIED_TOKEN_CACHE_TTL_MS = 30_000;
// Allow up to 8 MiB JSON-RPC bodies so base64-encoded 5 MiB remote MCP attachments (~6.67 MiB)
// reach tool-level validation instead of failing at the default 4 MiB transport cap.
const MCP_MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;

function isAuthorizedMetricsRequest(
  authHeader: string | undefined,
  expectedToken: string,
): boolean {
  if (authHeader === undefined) {
    return false;
  }
  const match = BEARER_HEADER_RE.exec(authHeader.trim());
  const provided = match?.[1];
  if (provided === undefined || provided.length === 0) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function isAllowedOrigin(origin: string, config: McpConfig): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return true;
  }

  const normalizedOrigin = parsed.origin;
  const configuredOrigins = [
    config.webOrigin,
    config.apiOrigin,
    config.previewOrigin,
    resolveMcpOrigin(config),
    ...(config.allowedOrigins ?? []),
  ];

  for (const allowed of configuredOrigins) {
    try {
      if (new URL(allowed).origin === normalizedOrigin) {
        return true;
      }
    } catch {
      // Ignore malformed configured origin entries
    }
  }

  return false;
}

function isInitializePayload(body: unknown): boolean {
  if (body === null || typeof body !== "object") {
    return false;
  }
  if (Array.isArray(body)) {
    return body.some((item) => isInitializePayload(item));
  }
  return (body as { readonly method?: unknown }).method === "initialize";
}

function hasValidBearerHeader(authHeader: string | undefined): boolean {
  if (authHeader === undefined) {
    return false;
  }
  const match = BEARER_HEADER_RE.exec(authHeader.trim());
  return match?.[1] !== undefined && match[1].length > 0;
}

function createBoundServer(
  config: McpConfig,
  fetchFn: FetchFn | undefined,
  initialAuthHeader: string | undefined,
): {
  readonly server: McpServer;
  readonly setAuthHeader: (header: string | undefined) => void;
} {
  let currentAuthHeader = initialAuthHeader;
  const apiClient = new McpApiClient({
    apiOrigin: config.apiOrigin,
    inspectorUrl: config.inspectorUrl,
    defaultApiKey: config.authMode === "local" ? config.artiApiKey : undefined,
    getAuthHeader: () => currentAuthHeader,
    fetchFn,
  });

  const server = new McpServer(
    {
      name: "arti-mcp",
      version: "0.0.1",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  registerArtiToolsAndResources(server, { apiClient, config });

  return {
    server,
    setAuthHeader: (header: string | undefined) => {
      currentAuthHeader = header;
    },
  };
}

export function createMcpApp(deps: CreateMcpAppDeps): Hono {
  const { config, fetchFn } = deps;
  const app = new Hono();
  const sessions = new Map<string, McpSessionEntry>();
  const verifiedTokenCache = new Map<string, number>();
  const startedAtMs = Date.now();
  const metrics = new MetricsRegistry();
  const effectiveFetch: FetchFn = fetchFn ?? globalThis.fetch;

  async function verifyBearerTokenWithApi(
    authHeader: string,
  ): Promise<"valid" | "invalid" | "unavailable"> {
    const cacheKey = createHash("sha256").update(authHeader).digest("hex");
    const nowMs = Date.now();
    const cachedUntil = verifiedTokenCache.get(cacheKey);
    if (cachedUntil !== undefined && cachedUntil > nowMs) {
      return "valid";
    }
    if (cachedUntil !== undefined) {
      verifiedTokenCache.delete(cacheKey);
    }

    const baseOrigin = config.apiOrigin.replace(/\/+$/, "");
    try {
      const response = await effectiveFetch(`${baseOrigin}/v1/auth/me`, {
        method: "GET",
        headers: {
          Authorization: authHeader,
          Accept: "application/json",
        },
      });
      if (response.status === 401) {
        return "invalid";
      }
      if (response.ok) {
        verifiedTokenCache.set(cacheKey, nowMs + VERIFIED_TOKEN_CACHE_TTL_MS);
        return "valid";
      }
      return "unavailable";
    } catch {
      return "unavailable";
    }
  }

  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const durationMs = Date.now() - start;
    metrics.incCounter(
      "arti_http_requests_total",
      { service: "mcp", method: c.req.method, status: String(c.res.status) },
      1,
      "Total HTTP requests handled",
    );
    metrics.observeDurationMs(
      "arti_http_request_duration_ms",
      durationMs,
      { service: "mcp", method: c.req.method },
      "HTTP request duration in milliseconds",
    );
  });

  const ARTI_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48"><title>arti</title><rect width="48" height="48" rx="10" fill="#000000"/><circle cx="22.5" cy="25" r="9.5" fill="none" stroke="#F5F5F5" stroke-width="4.5"/><path d="M32 15.5v19" fill="none" stroke="#F5F5F5" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  app.get("/favicon.svg", (c) => {
    return c.body(ARTI_LOGO_SVG, 200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    });
  });

  app.get("/favicon.ico", (c) => {
    return c.body(ARTI_LOGO_SVG, 200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    });
  });

  app.get("/health", (c) => {
    return c.json({ status: "ok", service: "mcp" }, 200);
  });

  app.get("/healthz", (c) => {
    return c.json(formatHealthzPayload({ service: "mcp", version: MCP_VERSION, startedAtMs }), 200);
  });

  app.get("/readyz", (c) => {
    return c.json({ status: "ok", service: "mcp", activeSessions: sessions.size }, 200);
  });

  app.get("/metrics", (c) => {
    const expectedToken = process.env.METRICS_TOKEN?.trim();
    if (expectedToken !== undefined && expectedToken.length > 0) {
      if (!isAuthorizedMetricsRequest(c.req.header("Authorization"), expectedToken)) {
        return c.json(
          { error: { code: "UNAUTHORIZED", message: "Invalid or missing metrics bearer token" } },
          401,
        );
      }
    }
    metrics.setGauge(
      "arti_mcp_active_sessions",
      sessions.size,
      { service: "mcp" },
      "Active MCP Streamable HTTP sessions",
    );
    return c.body(metrics.renderPrometheus(), 200, {
      "Content-Type": PROMETHEUS_CONTENT_TYPE,
    });
  });

  const protectedResourceMetadata = () => ({
    resource: `${resolveMcpOrigin(config)}/mcp`,
    authorization_servers: [config.apiOrigin],
    scopes_supported: [...API_SCOPES],
    bearer_methods_supported: ["header"],
  });

  app.get("/.well-known/oauth-protected-resource", (c) => {
    return c.json(protectedResourceMetadata(), 200);
  });

  app.get("/.well-known/oauth-protected-resource/mcp", (c) => {
    return c.json(protectedResourceMetadata(), 200);
  });

  app.all("/mcp", async (c) => {
    const originHeader = c.req.header("Origin");
    if (originHeader !== undefined && !isAllowedOrigin(originHeader, config)) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: `Origin "${originHeader}" is not allowed`,
          },
        },
        403,
      );
    }

    const authHeader = c.req.header("Authorization");
    if (config.authMode === "multi-user") {
      const resourceMetadataUrl = `${resolveMcpOrigin(config)}/.well-known/oauth-protected-resource`;
      if (!hasValidBearerHeader(authHeader)) {
        c.header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${resourceMetadataUrl}", scope="artifacts:read artifacts:write"`,
        );
        return c.json(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Bearer token required",
            },
          },
          401,
        );
      }

      const tokenStatus = await verifyBearerTokenWithApi(authHeader as string);
      if (tokenStatus === "invalid") {
        c.header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${resourceMetadataUrl}", error="invalid_token", error_description="Access token is invalid or expired", scope="artifacts:read artifacts:write"`,
        );
        return c.json(
          {
            error: {
              code: "UNAUTHORIZED",
              message: "Invalid or expired Bearer token",
            },
          },
          401,
        );
      }
    }

    const method = c.req.method.toUpperCase();
    if (method !== "POST" && method !== "GET" && method !== "DELETE") {
      c.header("Allow", "GET, POST, DELETE");
      return c.json(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: `Method ${method} is not allowed on /mcp`,
          },
        },
        405,
      );
    }

    const sessionId = c.req.header("Mcp-Session-Id");

    if (sessionId !== undefined) {
      const existing = sessions.get(sessionId);
      if (existing === undefined) {
        return c.json(
          {
            jsonrpc: "2.0",
            error: {
              code: -32001,
              message: `Unknown or expired MCP session: ${sessionId}`,
            },
            id: null,
          },
          404,
        );
      }

      if (method === "DELETE") {
        sessions.delete(sessionId);
        await existing.transport.close();
        await existing.server.close();
        return c.body(null, 204);
      }

      existing.setAuthHeader(authHeader);
      return existing.transport.handleRequest(c.req.raw);
    }

    if (method === "DELETE") {
      return c.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32600,
            message: "Mcp-Session-Id header is required for DELETE /mcp",
          },
          id: null,
        },
        400,
      );
    }

    if (method === "GET") {
      return c.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32600,
            message: "Mcp-Session-Id header is required for GET /mcp SSE streams",
          },
          id: null,
        },
        400,
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = await c.req.json();
    } catch {
      return c.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32700,
            message: "Parse error: invalid JSON body",
          },
          id: null,
        },
        400,
      );
    }

    const bound = createBoundServer(config, fetchFn, authHeader);

    if (isInitializePayload(parsedBody)) {
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: true,
        maxRequestBodySize: MCP_MAX_REQUEST_BODY_BYTES,
        onsessioninitialized: (newSessionId) => {
          sessions.set(newSessionId, {
            server: bound.server,
            transport,
            setAuthHeader: bound.setAuthHeader,
          });
        },
      });

      transport.onclose = () => {
        if (transport.sessionId !== undefined) {
          sessions.delete(transport.sessionId);
        }
      };

      await bound.server.connect(transport);
      return transport.handleRequest(c.req.raw, { parsedBody });
    }

    const statelessTransport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize: MCP_MAX_REQUEST_BODY_BYTES,
    });
    await bound.server.connect(statelessTransport);
    return statelessTransport.handleRequest(c.req.raw, { parsedBody });
  });

  return app;
}
