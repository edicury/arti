import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_APP_MIME_TYPE, MCP_APP_RESOURCE_URI, MCP_APP_UI_TOOL_NAMES } from "@arti/shared";
import { describe, expect, it } from "vitest";
import { DEFAULT_API_URL, DEFAULT_WEB_URL, parseCliArgs } from "./args.js";
import { type FetchFn, StdioApiClient, type StdioApiError } from "./client.js";
import { MCP_TOOL_NAMES, RUNTIME_CAPABILITIES_URI } from "./server.js";

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_DIR, "../..");

describe("parseCliArgs", () => {
  it("uses defaults when neither flags nor env vars are set", () => {
    const config = parseCliArgs([], {});
    expect(config).toEqual({
      apiUrl: DEFAULT_API_URL,
      webUrl: DEFAULT_WEB_URL,
    });
    expect("apiKey" in config).toBe(false);
  });

  it("reads ARTI_API_URL, ARTI_WEB_URL, and ARTI_API_KEY from env", () => {
    const config = parseCliArgs([], {
      ARTI_API_URL: "https://api.arti.example.com/",
      ARTI_WEB_URL: "https://arti.example.com///",
      ARTI_API_KEY: "arti_env_secret",
    });
    expect(config).toEqual({
      apiUrl: "https://api.arti.example.com",
      webUrl: "https://arti.example.com",
      apiKey: "arti_env_secret",
    });
  });

  it("gives CLI flags precedence over env vars (space-separated and equals syntax)", () => {
    const config = parseCliArgs(
      [
        "--url",
        "https://flag-api.example.com/",
        "--web-url=https://flag-web.example.com/",
        "--api-key",
        "arti_flag_secret",
      ],
      {
        ARTI_API_URL: "https://env-api.example.com",
        ARTI_WEB_URL: "https://env-web.example.com",
        ARTI_API_KEY: "arti_env_secret",
      },
    );
    expect(config).toEqual({
      apiUrl: "https://flag-api.example.com",
      webUrl: "https://flag-web.example.com",
      apiKey: "arti_flag_secret",
    });
  });

  it("supports --url= and --api-key= syntax", () => {
    const config = parseCliArgs([
      "--url=http://127.0.0.1:4100",
      "--api-key=arti_eq_key",
      "--web-url",
      "http://127.0.0.1:5174",
    ]);
    expect(config).toEqual({
      apiUrl: "http://127.0.0.1:4100",
      webUrl: "http://127.0.0.1:5174",
      apiKey: "arti_eq_key",
    });
  });

  it("throws on missing flag values, invalid URLs, or unknown flags", () => {
    expect(() => parseCliArgs(["--url"])).toThrow(/Missing value for flag --url/);
    expect(() => parseCliArgs(["--api-key", "--url", "http://localhost:4000"])).toThrow(
      /Missing value for flag --api-key/,
    );
    expect(() => parseCliArgs(["--url", "ftp://example.com"])).toThrow(/Invalid API URL protocol/);
    expect(() => parseCliArgs(["--unknown-flag"])).toThrow(/Unknown CLI flag/);
  });
});

describe("StdioApiClient", () => {
  it("attaches Bearer authorization header when apiKey is configured", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const client = new StdioApiClient({
      apiUrl: "http://localhost:4000/",
      apiKey: "arti_test_key",
      fetchFn,
    });

    const page = await client.listArtifacts({ q: "chart", limit: 10 });
    expect(page.items).toEqual([]);
    expect(calls).toHaveLength(1);
    const first = calls[0];
    expect(first?.url).toBe("http://localhost:4000/v1/artifacts?q=chart&limit=10");
    const headers = first?.init?.headers as Record<string, string> | undefined;
    expect(headers?.Authorization).toBe("Bearer arti_test_key");
  });

  it("parses structured Arti API error envelopes into StdioApiError", async () => {
    const fetchFn: FetchFn = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "NOT_FOUND",
            message: 'Artifact "art_01" not found',
            requestId: "req_123",
          },
        }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );

    const client = new StdioApiClient({
      apiUrl: "http://localhost:4000",
      fetchFn,
    });

    await expect(client.deleteArtifact("art_01")).rejects.toMatchObject({
      name: "StdioApiError",
      status: 404,
      code: "NOT_FOUND",
      message: 'Artifact "art_01" not found',
      requestId: "req_123",
    } satisfies Partial<StdioApiError>);
  });
});

interface JsonRpcResponse {
  readonly jsonrpc: string;
  readonly id?: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

function resolveBinCommand(): { readonly command: string; readonly args: readonly string[] } {
  const distBin = path.join(PACKAGE_DIR, "dist", "bin.js");
  if (fs.existsSync(distBin)) {
    return {
      command: process.execPath,
      args: [distBin, "--url", "http://localhost:4000", "--web-url", "http://localhost:5173"],
    };
  }

  const tsxBin = path.join(REPO_ROOT, "node_modules", ".bin", "tsx");
  const srcBin = path.join(PACKAGE_DIR, "src", "bin.ts");
  return {
    command: tsxBin,
    args: [srcBin, "--url", "http://localhost:4000", "--web-url", "http://localhost:5173"],
  };
}

describe("stdio child-process JSON-RPC round-trip", () => {
  it("emits strictly valid JSON-RPC frames on stdout and exposes all 10 tools", async () => {
    const { command, args } = resolveBinCommand();
    const child = spawn(command, [...args], {
      cwd: PACKAGE_DIR,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        ARTI_API_URL: "http://localhost:4000",
        ARTI_WEB_URL: "http://localhost:5173",
      },
    });

    const rawStdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const responses = new Map<number, JsonRpcResponse>();
    let lineBuffer = "";

    const waitForResponse = (id: number, timeoutMs = 10_000): Promise<JsonRpcResponse> => {
      const existing = responses.get(id);
      if (existing !== undefined) {
        return Promise.resolve(existing);
      }

      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(
            new Error(
              `Timed out waiting for JSON-RPC response id=${id}. stderr=${Buffer.concat(stderrChunks).toString("utf8")}`,
            ),
          );
        }, timeoutMs);

        const onData = (): void => {
          const found = responses.get(id);
          if (found !== undefined) {
            clearTimeout(timer);
            child.stdout.off("data", onData);
            resolve(found);
          }
        };

        child.stdout.on("data", onData);
      });
    };

    child.stdout.on("data", (chunk: Buffer) => {
      rawStdoutChunks.push(chunk);
      lineBuffer += chunk.toString("utf8");
      const lines = lineBuffer.split("\n");
      lineBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.length === 0) {
          continue;
        }
        const parsed = JSON.parse(trimmed) as JsonRpcResponse;
        if (typeof parsed.id === "number") {
          responses.set(parsed.id, parsed);
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    const sendFrame = (payload: Record<string, unknown>): void => {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    };

    try {
      sendFrame({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "mcp-stdio-test", version: "0.0.1" },
        },
      });

      const initResponse = await waitForResponse(1);
      expect(initResponse.jsonrpc).toBe("2.0");
      expect(initResponse.error).toBeUndefined();
      expect(initResponse.result).toBeDefined();

      sendFrame({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      });

      sendFrame({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      });

      const toolsResponse = await waitForResponse(2);
      expect(toolsResponse.error).toBeUndefined();
      const tools = (toolsResponse.result?.tools ?? []) as Array<{
        readonly name: string;
        readonly annotations?: Record<string, unknown>;
        readonly _meta?: { readonly ui?: { readonly resourceUri?: string } };
      }>;
      const toolNames = tools.map((tool) => tool.name);
      for (const expectedName of MCP_TOOL_NAMES) {
        expect(toolNames).toContain(expectedName);
      }
      expect(toolNames).toHaveLength(MCP_TOOL_NAMES.length);

      for (const uiToolName of MCP_APP_UI_TOOL_NAMES) {
        const tool = tools.find((entry) => entry.name === uiToolName);
        expect(tool?._meta?.ui?.resourceUri).toBe(MCP_APP_RESOURCE_URI);
      }
      const deleteTool = tools.find((entry) => entry.name === "delete_artifact");
      expect(deleteTool?._meta?.ui).toBeUndefined();

      sendFrame({
        jsonrpc: "2.0",
        id: 3,
        method: "resources/list",
        params: {},
      });

      const resourcesResponse = await waitForResponse(3);
      expect(resourcesResponse.error).toBeUndefined();
      const resources = (resourcesResponse.result?.resources ?? []) as Array<{
        readonly uri: string;
        readonly mimeType?: string;
        readonly _meta?: {
          readonly ui?: {
            readonly csp?: {
              readonly frameDomains?: string[];
              readonly connectDomains?: string[];
            };
          };
        };
      }>;
      expect(resources.some((resource) => resource.uri === RUNTIME_CAPABILITIES_URI)).toBe(true);
      const viewerResource = resources.find((resource) => resource.uri === MCP_APP_RESOURCE_URI);
      expect(viewerResource).toBeDefined();
      expect(viewerResource?.mimeType).toBe(MCP_APP_MIME_TYPE);
      expect(viewerResource?._meta?.ui?.csp?.frameDomains).toEqual(["http://localhost:4001"]);
      expect(viewerResource?._meta?.ui?.csp?.connectDomains).toEqual(["http://localhost:4000"]);

      sendFrame({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "list_runtime_capabilities",
          arguments: {},
        },
      });

      const capResponse = await waitForResponse(4);
      expect(capResponse.error).toBeUndefined();
      const content = (capResponse.result?.content ?? []) as Array<{
        readonly type: string;
        readonly text: string;
      }>;
      expect(content[0]?.type).toBe("text");
      const parsedCaps = JSON.parse(content[0]?.text ?? "{}") as {
        readonly platform?: string;
        readonly artifactTypes?: unknown[];
      };
      expect(parsedCaps.platform).toBe("arti");
      expect(Array.isArray(parsedCaps.artifactTypes)).toBe(true);
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }

    // Assert zero non-JSON-RPC bytes on stdout: every non-empty line must be valid JSON-RPC 2.0.
    const allStdout = Buffer.concat(rawStdoutChunks).toString("utf8");
    const stdoutLines = allStdout.split("\n").filter((line) => line.length > 0);
    expect(stdoutLines.length).toBeGreaterThanOrEqual(4);
    for (const line of stdoutLines) {
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed.jsonrpc).toBe("2.0");
    }

    // Verify diagnostics went to stderr, not stdout.
    const allStderr = Buffer.concat(stderrChunks).toString("utf8");
    expect(allStderr).toContain("[arti-mcp]");
  }, 15_000);
});
