import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_APP_MIME_TYPE, MCP_APP_RESOURCE_URI, MCP_APP_UI_TOOL_NAMES } from "@arti/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { DEFAULT_API_URL, DEFAULT_WEB_URL, parseCliArgs } from "./args.js";
import { type FetchFn, StdioApiClient, type StdioApiError } from "./client.js";
import { createStdioMcpServer, MCP_TOOL_NAMES, RUNTIME_CAPABILITIES_URI } from "./server.js";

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

  it("supports folder CRUD/publish methods and folderId filter on listArtifacts", async () => {
    const now = "2026-01-15T12:00:00.000Z";
    const folderId = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F1";
    const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
    const sampleFolder = {
      id: folderId,
      workspaceId,
      parentId: null,
      name: "Reports",
      slug: null,
      visibility: "private" as const,
      createdBy: "usr_01",
      createdAt: now,
      updatedAt: now,
    };

    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, body });
      const pathname = new URL(url).pathname;

      if (method === "POST" && pathname === "/v1/folders") {
        return new Response(JSON.stringify(sampleFolder), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && pathname === "/v1/folders") {
        return new Response(JSON.stringify({ items: [{ ...sampleFolder, artifactCount: 3 }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "PATCH" && pathname === `/v1/folders/${folderId}`) {
        return new Response(JSON.stringify({ ...sampleFolder, name: "Renamed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "POST" && pathname === `/v1/folders/${folderId}/publish`) {
        return new Response(
          JSON.stringify({
            folder: { ...sampleFolder, visibility: "public", slug: "reports" },
            slug: "reports",
            publicUrl: "http://localhost:5173/f/reports",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "DELETE" && pathname === `/v1/folders/${folderId}`) {
        return new Response(null, { status: 204 });
      }
      if (method === "GET" && pathname === "/v1/artifacts") {
        return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    };

    const client = new StdioApiClient({ apiUrl: "http://localhost:4000", fetchFn });
    const created = await client.createFolder({ name: "Reports" });
    expect(created.id).toBe(folderId);

    const listed = await client.listFolders();
    expect(listed.items).toHaveLength(1);

    const updated = await client.updateFolder(folderId, { name: "Renamed" });
    expect(updated.name).toBe("Renamed");

    const published = await client.publishFolder(folderId, {
      visibility: "public",
      slug: "reports",
    });
    expect(published.publicUrl).toBe("http://localhost:5173/f/reports");

    await client.deleteFolder(folderId);
    await client.listArtifacts({ folderId });

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST http://localhost:4000/v1/folders",
      "GET http://localhost:4000/v1/folders",
      `PATCH http://localhost:4000/v1/folders/${folderId}`,
      `POST http://localhost:4000/v1/folders/${folderId}/publish`,
      `DELETE http://localhost:4000/v1/folders/${folderId}`,
      `GET http://localhost:4000/v1/artifacts?folderId=${folderId}`,
    ]);
  });
});

describe("createStdioMcpServer folder tools & artifact folderId", () => {
  it("executes all 5 folder tools and forwards folderId on artifact tools", async () => {
    const now = "2026-01-15T12:00:00.000Z";
    const folderId = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F1";
    const childFolderId = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F2";
    const artifactId = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
    const versionId = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
    const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";

    const sampleFolder = {
      id: folderId,
      workspaceId,
      parentId: null,
      name: "Reports",
      slug: null,
      visibility: "private" as const,
      createdBy: "usr_01",
      createdAt: now,
      updatedAt: now,
    };
    const sampleChild = {
      ...sampleFolder,
      id: childFolderId,
      parentId: folderId,
      name: "Q1",
    };

    const recordedUrls: string[] = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      recordedUrls.push(`${method} ${url}`);
      const pathname = new URL(url).pathname;
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;

      if (method === "POST" && pathname === "/v1/folders") {
        return new Response(JSON.stringify(sampleFolder), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && pathname === "/v1/folders") {
        return new Response(
          JSON.stringify({
            items: [
              { ...sampleFolder, artifactCount: 2 },
              { ...sampleChild, artifactCount: 1 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "PATCH" && pathname === `/v1/folders/${folderId}`) {
        return new Response(
          JSON.stringify({
            ...sampleFolder,
            name: (body?.name as string | undefined) ?? "Reports",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/folders/${folderId}/publish`) {
        return new Response(
          JSON.stringify({
            folder: { ...sampleFolder, visibility: "public", slug: "reports-pub" },
            slug: "reports-pub",
            publicUrl: "http://localhost:5173/f/reports-pub",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "DELETE" && pathname === `/v1/folders/${folderId}`) {
        return new Response(null, { status: 204 });
      }
      if (method === "POST" && pathname === "/v1/artifacts") {
        return new Response(
          JSON.stringify({
            artifact: {
              id: artifactId,
              workspaceId,
              ownerId: "usr_01",
              folderId: (body?.folderId as string | null | undefined) ?? null,
              title: "Doc",
              description: null,
              mimeType: "text/markdown",
              entrypoint: "README.md",
              visibility: "private",
              tags: [],
              slug: null,
              forkCount: 0,
              forkedFromArtifactId: null,
              forkedFromVersionId: null,
              latestVersionNumber: 1,
              latestVersionId: versionId,
              publishedVersionId: null,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            },
            latestVersion: {
              id: versionId,
              artifactId,
              versionNumber: 1,
              treeHash: "a".repeat(64),
              changeSummary: null,
              totalBytes: 10,
              fileCount: 1,
              parentVersionId: null,
              createdBy: "usr_01",
              createdAt: now,
            },
            files: [],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "PATCH" && pathname === `/v1/artifacts/${artifactId}`) {
        return new Response(
          JSON.stringify({
            id: artifactId,
            workspaceId,
            ownerId: "usr_01",
            folderId: body?.folderId !== undefined ? body.folderId : null,
            title: "Doc",
            description: null,
            mimeType: "text/markdown",
            entrypoint: "README.md",
            visibility: "private",
            tags: [],
            slug: null,
            forkCount: 0,
            forkedFromArtifactId: null,
            forkedFromVersionId: null,
            latestVersionNumber: 1,
            latestVersionId: versionId,
            publishedVersionId: null,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "GET" && pathname === "/v1/artifacts") {
        return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const created = await client.callTool({
        name: "create_folder",
        arguments: { name: "Reports" },
      });
      expect(created.isError).toBeUndefined();
      expect((created.structuredContent as { folder?: { id?: string } })?.folder?.id).toBe(
        folderId,
      );

      const listed = await client.callTool({ name: "list_folders", arguments: {} });
      expect(listed.isError).toBeUndefined();
      const listedSc = listed.structuredContent as {
        items?: unknown[];
        tree?: Array<{ id: string; children: Array<{ id: string }> }>;
      };
      expect(listedSc.items).toHaveLength(2);
      expect(listedSc.tree?.[0]?.children[0]?.id).toBe(childFolderId);

      const emptyUpdate = await client.callTool({
        name: "update_folder",
        arguments: { id: folderId },
      });
      expect(emptyUpdate.isError).toBe(true);

      const updated = await client.callTool({
        name: "update_folder",
        arguments: { id: folderId, name: "Annual Reports" },
      });
      expect(updated.isError).toBeUndefined();
      expect((updated.structuredContent as { folder?: { name?: string } })?.folder?.name).toBe(
        "Annual Reports",
      );

      const published = await client.callTool({
        name: "publish_folder",
        arguments: { id: folderId, visibility: "public", slug: "reports-pub" },
      });
      expect(published.isError).toBeUndefined();
      expect((published.structuredContent as { publicUrl?: string })?.publicUrl).toBe(
        "http://localhost:5173/f/reports-pub",
      );

      const createdArt = await client.callTool({
        name: "create_artifact",
        arguments: { title: "Doc", mimeType: "text/markdown", content: "# Hi", folderId },
      });
      expect(createdArt.isError).toBeUndefined();
      expect((createdArt.structuredContent as { folderId?: string | null })?.folderId).toBe(
        folderId,
      );

      const updatedArt = await client.callTool({
        name: "update_artifact",
        arguments: { artifactId, folderId: null },
      });
      expect(updatedArt.isError).toBeUndefined();
      expect(
        (updatedArt.structuredContent as { artifact?: { folderId?: string | null } })?.artifact
          ?.folderId,
      ).toBeNull();

      await client.callTool({ name: "list_artifacts", arguments: { folderId: "root" } });
      expect(recordedUrls).toContain("GET http://localhost:4000/v1/artifacts?folderId=root");

      const deleted = await client.callTool({ name: "delete_folder", arguments: { id: folderId } });
      expect(deleted.isError).toBeUndefined();
      expect((deleted.structuredContent as { deleted?: boolean })?.deleted).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("filters fetched VFS contents in get_artifact when paths is provided", async () => {
    const now = "2026-01-15T12:00:00.000Z";
    const artifactId = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
    const versionId = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
    const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
    const fetchedPaths: string[] = [];

    const fetchFn: FetchFn = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === `/v1/artifacts/${artifactId}`) {
        return new Response(
          JSON.stringify({
            artifact: {
              id: artifactId,
              workspaceId,
              ownerId: "usr_01",
              folderId: null,
              title: "Spec App",
              description: null,
              mimeType: "application/vnd.arti.react",
              entrypoint: "App.tsx",
              visibility: "private",
              tags: [],
              slug: null,
              forkCount: 0,
              forkedFromArtifactId: null,
              forkedFromVersionId: null,
              latestVersionNumber: 1,
              latestVersionId: versionId,
              publishedVersionId: null,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            },
            latestVersion: {
              id: versionId,
              artifactId,
              versionNumber: 1,
              treeHash: "b".repeat(64),
              changeSummary: null,
              totalBytes: 120,
              fileCount: 2,
              parentVersionId: null,
              createdBy: "usr_01",
              createdAt: now,
            },
            files: [
              { path: "App.tsx", blobSha256: "c".repeat(64), sizeBytes: 60 },
              { path: "spec/01-overview.md", blobSha256: "d".repeat(64), sizeBytes: 60 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const prefix = `/v1/artifacts/${artifactId}/versions/1/files/`;
      if (url.pathname.startsWith(prefix)) {
        const filePath = decodeURIComponent(url.pathname.slice(prefix.length));
        fetchedPaths.push(filePath);
        return new Response(
          filePath === "spec/01-overview.md" ? "# Overview" : "export default () => null;",
          { status: 200, headers: { "Content-Type": "text/plain" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const result = await client.callTool({
        name: "get_artifact",
        arguments: {
          artifactId,
          includeContent: true,
          paths: ["spec/01-overview.md"],
        },
      });
      expect(result.isError).toBeUndefined();
      const sc = result.structuredContent as {
        files?: Array<{ path: string }>;
        contents?: Record<string, string>;
      };
      expect(sc.files).toHaveLength(2);
      expect(sc.contents).toEqual({ "spec/01-overview.md": "# Overview" });
      expect(fetchedPaths).toEqual(["spec/01-overview.md"]);
    } finally {
      await client.close();
      await server.close();
    }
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
  it("emits strictly valid JSON-RPC frames on stdout and exposes all 15 tools", async () => {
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
