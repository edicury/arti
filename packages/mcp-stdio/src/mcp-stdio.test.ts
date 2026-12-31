import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  createDeliveryGatedWorkflow,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  MCP_APP_UI_TOOL_NAMES,
} from "@arti/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_API_URL, DEFAULT_WEB_URL, parseCliArgs } from "./args.js";
import { buildAssetUploadCommand, describeUnsupportedAssetPath } from "./asset-upload.js";
import { type FetchFn, StdioApiClient, type StdioApiError } from "./client.js";
import { createStdioMcpServer, MCP_TOOL_NAMES, RUNTIME_CAPABILITIES_URI } from "./server.js";
import { buildStdioMcpAppViewerHtml } from "./viewer.js";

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
              {
                path: "App.tsx",
                blobSha256: "c".repeat(64),
                sizeBytes: 60,
                mimeType: "text/typescript",
              },
              {
                path: "spec/01-overview.md",
                blobSha256: "d".repeat(64),
                sizeBytes: 60,
                mimeType: "text/markdown",
              },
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
  it("emits strictly valid JSON-RPC frames on stdout and exposes every shared tool plus app-only mint_preview_token", async () => {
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
        readonly _meta?: {
          readonly ui?: { readonly resourceUri?: string; readonly visibility?: string[] };
        };
      }>;
      const toolNames = tools.map((tool) => tool.name);
      for (const expectedName of MCP_TOOL_NAMES) {
        expect(toolNames).toContain(expectedName);
      }
      expect(toolNames).toContain("mint_preview_token");
      expect(toolNames).toHaveLength(MCP_TOOL_NAMES.length + 1);

      const mintTool = tools.find((entry) => entry.name === "mint_preview_token");
      expect(mintTool?._meta?.ui?.visibility).toEqual(["app"]);
      expect(mintTool?.annotations?.readOnlyHint).toBe(true);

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

describe("createStdioMcpServer board tools", () => {
  it("executes all 9 board tools end-to-end", async () => {
    const now = "2026-01-15T12:00:00.000Z";
    const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
    const folderId = "fld_01HZX8K3J5M7N9P2Q4R6S8T0F1";
    const artifactId = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
    const boardId = "brd_01HZX8K3J5M7N9P2Q4R6S8T0B1";
    const cardId = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C1";

    const sampleBoard = {
      id: boardId,
      workspaceId,
      ownerId: "usr_01",
      folderId,
      title: "Delivery Board",
      description: "Tracks delivery phases",
      specArtifactId: artifactId,
      visibility: "private" as const,
      slug: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      cardCounts: {
        backlog: 0,
        ready: 1,
        in_progress: 0,
        needs_input: 1,
        in_review: 0,
        done: 0,
      },
      needsInputCount: 1,
    };

    const sampleCard = {
      id: cardId,
      boardId,
      column: "ready" as const,
      position: 0,
      title: "Implement Phase 2A",
      description: "Board MCP tools",
      priority: "p1" as const,
      tags: ["mcp"],
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      agentStatus: "idle" as const,
      progressNote: null,
      inputRequest: {
        question: "Proceed with option A?",
        kind: "approval" as const,
        options: ["Approve", "Reject"],
        answer: "Approve",
        answeredBy: "Human",
        answeredAt: now,
      },
      linkedArtifactIds: [artifactId],
      externalLinks: [],
      specPhaseId: "phase-2a",
      createdAt: now,
      updatedAt: now,
    };

    const recorded: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      recorded.push({ method, url, body });
      const pathname = new URL(url).pathname;

      if (method === "GET" && pathname === "/v1/boards") {
        return new Response(JSON.stringify({ items: [sampleBoard] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "POST" && pathname === "/v1/boards") {
        return new Response(JSON.stringify(sampleBoard), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && pathname === `/v1/boards/${boardId}`) {
        return new Response(JSON.stringify({ board: sampleBoard, cards: [sampleCard] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards`) {
        return new Response(JSON.stringify(sampleCard), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "PATCH" && pathname === `/v1/boards/${boardId}/cards/${cardId}`) {
        return new Response(
          JSON.stringify({ ...sampleCard, progressNote: body?.progressNote ?? null }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/claim-next`) {
        return new Response(
          JSON.stringify({
            card: {
              ...sampleCard,
              column: "in_progress",
              claimedBy: body?.agentName ?? "worker",
              agentStatus: "working",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/${cardId}/heartbeat`) {
        return new Response(
          JSON.stringify({
            ...sampleCard,
            column: "in_progress",
            claimedBy: body?.agentName ?? "worker",
            leaseExpiresAt: now,
            progressNote: body?.progressNote ?? null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/${cardId}/release`) {
        return new Response(
          JSON.stringify({ ...sampleCard, column: "ready", claimedBy: null, agentStatus: "idle" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/${cardId}/request-input`) {
        return new Response(
          JSON.stringify({ ...sampleCard, column: "needs_input", agentStatus: "waiting_input" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/${cardId}/submit-review`) {
        return new Response(
          JSON.stringify({ ...sampleCard, column: "in_review", agentStatus: "idle" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/sync-spec`) {
        return new Response(
          JSON.stringify({
            syncedCount: 1,
            createdCount: 1,
            updatedCount: 0,
            cards: [sampleCard],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "board-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.callTool({ name: "list_boards", arguments: { folderId } });
      expect(listed.isError).toBeUndefined();
      expect(
        (listed.structuredContent as { items: Array<{ studioUrl: string }> }).items[0]?.studioUrl,
      ).toBe(`http://localhost:5173/b/${boardId}`);

      const created = await client.callTool({
        name: "create_board",
        arguments: { title: "Delivery Board", folderId, specArtifactId: artifactId },
      });
      expect(created.isError).toBeUndefined();

      const detail = await client.callTool({
        name: "get_board",
        arguments: { boardId, column: "ready" },
      });
      expect(detail.isError).toBeUndefined();
      expect(
        (
          detail.structuredContent as {
            cards: Array<{ inputRequest?: { answer?: string } }>;
          }
        ).cards[0]?.inputRequest?.answer,
      ).toBe("Approve");

      const cardCreated = await client.callTool({
        name: "create_card",
        arguments: { boardId, title: "Implement Phase 2A", column: "ready", priority: "p1" },
      });
      expect(cardCreated.isError).toBeUndefined();

      const claimed = await client.callTool({
        name: "claim_card",
        arguments: { boardId, agentName: "loop-agent" },
      });
      expect(claimed.isError).toBeUndefined();
      expect((claimed.structuredContent as { claimed: boolean }).claimed).toBe(true);

      const heartbeated = await client.callTool({
        name: "update_card",
        arguments: {
          boardId,
          cardId,
          heartbeat: true,
          agentName: "loop-agent",
          leaseSeconds: 600,
          progressNote: "Halfway done",
        },
      });
      expect(heartbeated.isError).toBeUndefined();

      const released = await client.callTool({
        name: "update_card",
        arguments: { boardId, cardId, release: true, agentName: "loop-agent" },
      });
      expect(released.isError).toBeUndefined();

      const asked = await client.callTool({
        name: "request_input",
        arguments: {
          boardId,
          cardId,
          question: "Use dark mode by default?",
          kind: "choice",
          options: ["Yes", "No"],
          actorName: "loop-agent",
        },
      });
      expect(asked.isError).toBeUndefined();

      const submitted = await client.callTool({
        name: "submit_for_review",
        arguments: {
          boardId,
          cardId,
          summary: "All tests passing",
          linkedArtifactIds: [artifactId],
          externalLinks: [{ label: "PR #7", url: "https://github.com/org/repo/pull/7" }],
          actorName: "loop-agent",
        },
      });
      expect(submitted.isError).toBeUndefined();

      const synced = await client.callTool({
        name: "sync_board_from_spec",
        arguments: { boardId, specArtifactId: artifactId },
      });
      expect(synced.isError).toBeUndefined();
      expect((synced.structuredContent as { syncedCount: number }).syncedCount).toBe(1);

      expect(recorded.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
        "GET /v1/boards",
        "POST /v1/boards",
        `GET /v1/boards/${boardId}`,
        `POST /v1/boards/${boardId}/cards`,
        `POST /v1/boards/${boardId}/cards/claim-next`,
        `POST /v1/boards/${boardId}/cards/${cardId}/heartbeat`,
        `POST /v1/boards/${boardId}/cards/${cardId}/release`,
        `POST /v1/boards/${boardId}/cards/${cardId}/request-input`,
        `POST /v1/boards/${boardId}/cards/${cardId}/submit-review`,
        `POST /v1/boards/${boardId}/sync-spec`,
      ]);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("createStdioMcpServer backup tools", () => {
  const sampleZipBytes = new Uint8Array([
    0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x61, 0x72, 0x74, 0x69,
  ]);
  const sampleImportResponse = {
    conflictPolicy: "merge" as const,
    sourceWorkspace: {
      id: "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS",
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
      filesRestored: 5,
      boardsCreated: 1,
      boardsSkipped: 0,
      boardsMerged: 0,
      cardsCreated: 4,
      cardsMerged: 0,
      eventsCreated: 6,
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

  it("exports backup to a local outputPath and without outputPath as base64 + downloadUrl", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      calls.push({ url, method, headers });
      const parsed = new URL(url);
      if (method === "GET" && parsed.pathname === "/v1/backup/export") {
        return new Response(sampleZipBytes, {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="arti-backup-2026-01-15.zip"',
          },
        });
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      apiKey: "arti_local_secret",
      fetchFn,
    });
    const client = new Client({ name: "backup-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arti-mcp-stdio-backup-"));
    try {
      const nestedOutputPath = path.join(tmpDir, "nested", "exports", "workspace.zip");
      const savedRes = await client.callTool({
        name: "export_workspace_backup",
        arguments: {
          outputPath: nestedOutputPath,
          versions: "all",
          includeDeleted: true,
        },
      });
      expect(savedRes.isError).toBeUndefined();
      const savedSc = savedRes.structuredContent as {
        savedPath?: string;
        filename?: string;
        sizeBytes?: number;
        versions?: string;
        downloadUrl?: string;
        archiveBase64?: string;
      };
      expect(savedSc.savedPath).toBe(path.resolve(nestedOutputPath));
      expect(savedSc.filename).toBe("arti-backup-2026-01-15.zip");
      expect(savedSc.sizeBytes).toBe(sampleZipBytes.byteLength);
      expect(savedSc.versions).toBe("all");
      expect(savedSc.downloadUrl).toBe(
        "http://localhost:4000/v1/backup/export?versions=all&includeDeleted=true",
      );
      expect(savedSc.archiveBase64).toBeUndefined();

      const diskBytes = new Uint8Array(fs.readFileSync(nestedOutputPath));
      expect(diskBytes).toEqual(sampleZipBytes);
      expect(calls[0]?.headers.get("accept")).toBe("application/zip");
      expect(calls[0]?.headers.get("authorization")).toBe("Bearer arti_local_secret");

      const inlineRes = await client.callTool({
        name: "export_workspace_backup",
        arguments: {},
      });
      expect(inlineRes.isError).toBeUndefined();
      const inlineSc = inlineRes.structuredContent as {
        savedPath?: string;
        filename?: string;
        sizeBytes?: number;
        versions?: string;
        downloadUrl?: string;
        archiveBase64?: string;
      };
      expect(inlineSc.savedPath).toBeUndefined();
      expect(inlineSc.filename).toBe("arti-backup-2026-01-15.zip");
      expect(inlineSc.sizeBytes).toBe(sampleZipBytes.byteLength);
      expect(inlineSc.versions).toBe("latest");
      expect(inlineSc.downloadUrl).toBe("http://localhost:4000/v1/backup/export?versions=latest");
      expect(inlineSc.archiveBase64).toBe(Buffer.from(sampleZipBytes).toString("base64"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await client.close();
      await server.close();
    }
  });

  it("imports backup from local filePath, remote targetApiUrl with/without targetApiKey, and validates inputs", async () => {
    const calls: Array<{
      url: string;
      method: string;
      headers: Headers;
      bodyBytes: Uint8Array;
    }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      let bodyBytes = new Uint8Array();
      if (init?.body instanceof Uint8Array) {
        bodyBytes = new Uint8Array(init.body);
      } else if (init?.body instanceof ArrayBuffer) {
        bodyBytes = new Uint8Array(init.body);
      }
      calls.push({ url, method, headers, bodyBytes });

      const parsed = new URL(url);
      if (method === "POST" && parsed.pathname === "/v1/backup/import") {
        const policy = parsed.searchParams.get("conflictPolicy") ?? "skip";
        return new Response(
          JSON.stringify({
            ...sampleImportResponse,
            conflictPolicy: policy,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      apiKey: "arti_local_secret",
      fetchFn,
    });
    const client = new Client({ name: "backup-import-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arti-mcp-stdio-import-"));
    try {
      // 1. Validation error when neither filePath nor archiveBase64 is provided
      const neitherRes = await client.callTool({
        name: "import_workspace_backup",
        arguments: {},
      });
      expect(neitherRes.isError).toBe(true);

      // 2. Validation error when both filePath and archiveBase64 are provided
      const zipPath = path.join(tmpDir, "backup.zip");
      fs.writeFileSync(zipPath, sampleZipBytes);
      const bothRes = await client.callTool({
        name: "import_workspace_backup",
        arguments: {
          filePath: zipPath,
          archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
        },
      });
      expect(bothRes.isError).toBe(true);

      // 3. Import from local filePath with conflictPolicy: "merge"
      const localImportRes = await client.callTool({
        name: "import_workspace_backup",
        arguments: {
          filePath: zipPath,
          conflictPolicy: "merge",
        },
      });
      expect(localImportRes.isError).toBeUndefined();
      const localSc = localImportRes.structuredContent as { conflictPolicy?: string };
      expect(localSc.conflictPolicy).toBe("merge");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe("http://localhost:4000/v1/backup/import?conflictPolicy=merge");
      expect(calls[0]?.headers.get("content-type")).toBe("application/zip");
      expect(calls[0]?.headers.get("authorization")).toBe("Bearer arti_local_secret");
      expect(calls[0]?.bodyBytes).toEqual(sampleZipBytes);

      // 4. Import from archiveBase64 targeting a remote targetApiUrl + targetApiKey
      const remoteWithKeyRes = await client.callTool({
        name: "import_workspace_backup",
        arguments: {
          archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
          conflictPolicy: "create_copy",
          targetApiUrl: "https://arti.oudapp.io/",
          targetApiKey: "arti_remote_prod_key",
        },
      });
      expect(remoteWithKeyRes.isError).toBeUndefined();
      expect(calls).toHaveLength(2);
      expect(calls[1]?.url).toBe(
        "https://arti.oudapp.io/v1/backup/import?conflictPolicy=create_copy",
      );
      expect(calls[1]?.headers.get("authorization")).toBe("Bearer arti_remote_prod_key");
      expect(calls[1]?.bodyBytes).toEqual(sampleZipBytes);

      // 5. Import targeting a remote targetApiUrl WITHOUT targetApiKey must NOT leak local apiKey
      const remoteNoKeyRes = await client.callTool({
        name: "import_workspace_backup",
        arguments: {
          archiveBase64: Buffer.from(sampleZipBytes).toString("base64"),
          targetApiUrl: "https://other.arti.example.com",
        },
      });
      expect(remoteNoKeyRes.isError).toBeUndefined();
      expect(calls).toHaveLength(3);
      expect(calls[2]?.url).toBe("https://other.arti.example.com/v1/backup/import");
      expect(calls[2]?.headers.get("authorization")).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await client.close();
      await server.close();
    }
  });
});

describe("authenticated MCP inline preview & preview token minting", () => {
  const now = "2026-01-15T12:00:00.000Z";
  const futureExpiry = "2026-01-15T12:15:00.000Z";
  const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
  const artifactId = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
  const versionId1 = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V1";
  const versionId2 = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V2";
  const versionId3 = "ver_01HZX8K3J5M7N9P2Q4R6S8T0V3";
  const sampleToken = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhcnRfMDEifQ.signed_secret_token";

  const makeArtifact = (overrides: Record<string, unknown> = {}) => ({
    id: artifactId,
    workspaceId,
    ownerId: "usr_01",
    folderId: null,
    title: "Sales Dashboard",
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
    latestVersionId: versionId1,
    publishedVersionId: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  });

  const makeVersion = (versionNumber: number, id: string) => ({
    id,
    artifactId,
    versionNumber,
    treeHash: "a".repeat(64),
    changeSummary: null,
    totalBytes: 42,
    fileCount: 1,
    parentVersionId: null,
    createdBy: "usr_01",
    createdAt: now,
  });

  const sampleFiles = [
    { path: "App.tsx", blobSha256: "b".repeat(64), sizeBytes: 42, mimeType: "text/typescript" },
  ];

  it("StdioApiClient.mintPreviewToken calls POST /v1/artifacts/:id/preview-token", async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, url, body });
      return new Response(
        JSON.stringify({
          token: sampleToken,
          expiresAt: futureExpiry,
          previewUrl: `http://localhost:4001/p/${artifactId}/2?token=${sampleToken}`,
          artifactId,
          versionNumber: 2,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const apiClient = new StdioApiClient({
      apiUrl: "http://localhost:4000",
      apiKey: "arti_secret_key",
      fetchFn,
    });

    const minted = await apiClient.mintPreviewToken(artifactId, 2);
    expect(minted).toEqual({
      token: sampleToken,
      expiresAt: futureExpiry,
      previewUrl: `http://localhost:4001/p/${artifactId}/2?token=${sampleToken}`,
      artifactId,
      versionNumber: 2,
    });
    expect(calls).toEqual([
      {
        method: "POST",
        url: `http://localhost:4000/v1/artifacts/${artifactId}/preview-token`,
        body: { version: 2 },
      },
    ]);
  });

  it("normalizes structuredContent, delivers previewUrl only in _meta.artiPreview, and never leaks tokens across all 5 artifact tools + mint_preview_token", async () => {
    const mintCalls: Array<{ artifactId: string; version: unknown }> = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;

      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/preview-token`) {
        const ver = typeof body?.version === "number" ? body.version : 1;
        mintCalls.push({ artifactId, version: body?.version });
        return new Response(
          JSON.stringify({
            token: sampleToken,
            expiresAt: futureExpiry,
            previewUrl: `http://localhost:4001/p/${artifactId}/${ver}?token=${sampleToken}`,
            artifactId,
            versionNumber: ver,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && url.pathname === "/v1/artifacts") {
        return new Response(
          JSON.stringify({
            artifact: makeArtifact(),
            latestVersion: makeVersion(1, versionId1),
            files: sampleFiles,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "PATCH" && url.pathname === `/v1/artifacts/${artifactId}`) {
        return new Response(
          JSON.stringify(makeArtifact({ title: "Updated Dashboard", latestVersionNumber: 2 })),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/versions`) {
        return new Response(
          JSON.stringify({
            version: makeVersion(2, versionId2),
            files: sampleFiles,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "GET" && url.pathname === `/v1/artifacts/${artifactId}`) {
        return new Response(
          JSON.stringify({
            artifact: makeArtifact({ latestVersionNumber: 2, latestVersionId: versionId2 }),
            latestVersion: makeVersion(2, versionId2),
            files: sampleFiles,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        method === "GET" &&
        url.pathname.startsWith(`/v1/artifacts/${artifactId}/versions/2/files/`)
      ) {
        return new Response("export default () => <div>Hi</div>;", {
          status: 200,
          headers: { "Content-Type": "text/plain" },
        });
      }
      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/restore`) {
        return new Response(
          JSON.stringify({
            version: makeVersion(3, versionId3),
            files: sampleFiles,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/publish`) {
        return new Response(
          JSON.stringify({
            artifact: makeArtifact({
              visibility: "public",
              slug: "sales-dash",
              latestVersionNumber: 3,
              latestVersionId: versionId3,
              publishedVersionId: versionId3,
            }),
            publishedVersionId: versionId3,
            slug: "sales-dash",
            publicUrl: "http://localhost:5173/s/sales-dash",
            embedUrl: "http://localhost:4001/s/sales-dash",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      previewUrl: "http://localhost:4001",
      fetchFn,
    });
    const client = new Client({ name: "preview-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const assertNoTokenLeak = (
      result: {
        readonly content?: unknown;
        readonly structuredContent?: unknown;
        readonly _meta?: unknown;
      },
      expectedVersion: number,
    ) => {
      const contentStr = JSON.stringify(result.content ?? "");
      const scStr = JSON.stringify(result.structuredContent ?? "");
      expect(contentStr).not.toContain(sampleToken);
      expect(contentStr).not.toContain("?token=");
      expect(contentStr).not.toContain(`/p/${artifactId}/v/`);
      expect(scStr).not.toContain(sampleToken);
      expect(scStr).not.toContain("?token=");
      expect(scStr).not.toContain(`/p/${artifactId}/v/`);
      expect((result.structuredContent as Record<string, unknown>)?.previewUrl).toBeUndefined();
      expect((result.structuredContent as Record<string, unknown>)?.token).toBeUndefined();

      const meta = result._meta as {
        readonly artiPreview?: {
          readonly previewUrl?: string;
          readonly expiresAt?: string;
          readonly artifactId?: string;
          readonly versionNumber?: number;
          readonly previewOrigin?: string;
        };
      };
      expect(meta?.artiPreview).toEqual({
        previewUrl: `http://localhost:4001/p/${artifactId}/${expectedVersion}?token=${sampleToken}`,
        expiresAt: futureExpiry,
        artifactId,
        versionNumber: expectedVersion,
        previewOrigin: "http://localhost:4001",
      });
    };

    try {
      // 1. create_artifact
      const created = await client.callTool({
        name: "create_artifact",
        arguments: {
          title: "Sales Dashboard",
          mimeType: "application/vnd.arti.react",
          content: "export default () => <div>Hi</div>;",
        },
      });
      expect(created.isError).toBeUndefined();
      expect(created.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 1,
        title: "Sales Dashboard",
        mimeType: "application/vnd.arti.react",
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=1`,
      });
      assertNoTokenLeak(created, 1);

      // 2. update_artifact
      const updated = await client.callTool({
        name: "update_artifact",
        arguments: {
          artifactId,
          title: "Updated Dashboard",
          content: "export default () => <div>Updated</div>;",
        },
      });
      expect(updated.isError).toBeUndefined();
      expect(updated.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 2,
        title: "Updated Dashboard",
        mimeType: "application/vnd.arti.react",
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=2`,
      });
      assertNoTokenLeak(updated, 2);

      // 3. get_artifact
      const fetched = await client.callTool({
        name: "get_artifact",
        arguments: { artifactId },
      });
      expect(fetched.isError).toBeUndefined();
      expect(fetched.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 2,
        title: "Sales Dashboard",
        mimeType: "application/vnd.arti.react",
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=2`,
      });
      expect((fetched.structuredContent as { artifact?: { id?: string } }).artifact?.id).toBe(
        artifactId,
      );
      assertNoTokenLeak(fetched, 2);

      // 4. revert_artifact
      const reverted = await client.callTool({
        name: "revert_artifact",
        arguments: { artifactId, targetVersion: 1 },
      });
      expect(reverted.isError).toBeUndefined();
      expect(reverted.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 3,
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=3`,
      });
      assertNoTokenLeak(reverted, 3);

      // 5. publish_artifact
      const published = await client.callTool({
        name: "publish_artifact",
        arguments: { artifactId, visibility: "public", slug: "sales-dash" },
      });
      expect(published.isError).toBeUndefined();
      expect(published.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 3,
        title: "Sales Dashboard",
        mimeType: "application/vnd.arti.react",
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=3`,
        shareUrl: "http://localhost:5173/s/sales-dash",
        publicUrl: "http://localhost:5173/s/sales-dash",
      });
      assertNoTokenLeak(published, 3);

      // 6. mint_preview_token (app-only tool)
      const minted = await client.callTool({
        name: "mint_preview_token",
        arguments: { artifactId, version: 2 },
      });
      expect(minted.isError).toBeUndefined();
      expect(minted.structuredContent).toEqual({
        artifactId,
        versionNumber: 2,
        expiresAt: futureExpiry,
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=2`,
      });
      assertNoTokenLeak(minted, 2);

      expect(mintCalls).toHaveLength(6);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("degrades gracefully without failing tool call when preview token minting fails", async () => {
    const fetchFn: FetchFn = async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "POST" && url.pathname === "/v1/artifacts") {
        return new Response(
          JSON.stringify({
            artifact: makeArtifact(),
            latestVersion: makeVersion(1, versionId1),
            files: sampleFiles,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/preview-token`) {
        return new Response(
          JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "Signing key unavailable" },
          }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      apiKey: "arti_super_secret",
      fetchFn,
    });
    const client = new Client({ name: "degrade-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const created = await client.callTool({
        name: "create_artifact",
        arguments: {
          title: "Sales Dashboard",
          mimeType: "application/vnd.arti.react",
          content: "export default () => <div>Hi</div>;",
        },
      });
      expect(created.isError).toBeUndefined();
      expect(created.structuredContent).toMatchObject({
        artifactId,
        versionNumber: 1,
        workbenchUrl: `http://localhost:5173/a/${artifactId}?v=1`,
      });
      expect(created._meta).toBeUndefined();
      expect(JSON.stringify(created)).not.toContain("arti_super_secret");
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("buildStdioMcpAppViewerHtml security and runtime behavior", () => {
  const PREVIEW_ORIGIN = "http://localhost:4001";
  const API_ORIGIN = "http://localhost:4000";
  const ARTIFACT_ID = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
  const WORKBENCH_URL = `http://localhost:5173/a/${ARTIFACT_ID}?v=2`;
  const VALID_PREVIEW_URL = `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/2?token=secret_jwt_123`;

  function createViewerHarness(html: string) {
    const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
    if (!scriptMatch?.[1]) {
      throw new Error("Expected inline <script> in viewer HTML");
    }

    interface MockElement {
      id: string;
      hidden: boolean;
      disabled: boolean;
      textContent: string;
      style: Record<string, string>;
      src: string;
      contentWindow: { __isPreviewFrame: boolean } | null;
      setAttribute(name: string, value: string): void;
      getAttribute(name: string): string | null;
      removeAttribute(name: string): void;
      classList: {
        add(c: string): void;
        remove(c: string): void;
        contains(c: string): boolean;
      };
      addEventListener(type: string, fn: () => void): void;
      click(): void;
    }

    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const makeEl = (id: string): MockElement => {
      const attrs = new Map<string, string>();
      const classes = new Set<string>();
      const elListeners = new Map<string, Array<() => void>>();
      const el: MockElement = {
        id,
        hidden: false,
        disabled: id === "btn-refresh" || id === "btn-copy-link" || id === "btn-open-workbench",
        textContent: "",
        style: {},
        src: "",
        contentWindow: id === "preview-frame" ? { __isPreviewFrame: true } : null,
        setAttribute(name: string, value: string) {
          attrs.set(name, value);
          if (name === "src") el.src = value;
        },
        getAttribute(name: string) {
          return attrs.get(name) ?? null;
        },
        removeAttribute(name: string) {
          attrs.delete(name);
          if (name === "src") el.src = "";
        },
        classList: {
          add(c: string) {
            classes.add(c);
          },
          remove(c: string) {
            classes.delete(c);
          },
          contains(c: string) {
            return classes.has(c);
          },
        },
        addEventListener(type: string, fn: () => void) {
          const list = elListeners.get(type) ?? [];
          list.push(fn);
          elListeners.set(type, list);
        },
        click() {
          if (el.disabled) return;
          for (const fn of elListeners.get("click") ?? []) {
            fn();
          }
        },
      };
      return el;
    };

    const elements = {
      app: makeEl("app"),
      "artifact-title": makeEl("artifact-title"),
      "version-badge": makeEl("version-badge"),
      "state-panel": makeEl("state-panel"),
      "state-title": makeEl("state-title"),
      "state-message": makeEl("state-message"),
      "state-actions": makeEl("state-actions"),
      "btn-panel-retry": makeEl("btn-panel-retry"),
      "btn-panel-studio": makeEl("btn-panel-studio"),
      "preview-frame": makeEl("preview-frame"),
      "code-pane": makeEl("code-pane"),
      "btn-refresh": makeEl("btn-refresh"),
      "btn-toggle-view": makeEl("btn-toggle-view"),
      "btn-copy-link": makeEl("btn-copy-link"),
      "btn-open-workbench": makeEl("btn-open-workbench"),
    };
    const elementMap: Record<string, MockElement> = elements;

    const postedToParent: Array<Record<string, unknown>> = [];
    const copiedTexts: string[] = [];

    const parentWindow = {
      postMessage(msg: Record<string, unknown>) {
        postedToParent.push(msg);
      },
    };

    const docAttrs = new Map<string, string>();
    const documentObj = {
      documentElement: {
        scrollHeight: 420,
        setAttribute(k: string, v: string) {
          docAttrs.set(k, v);
        },
        getAttribute(k: string) {
          return docAttrs.get(k) ?? null;
        },
      },
      getElementById(id: string) {
        return elementMap[id] ?? null;
      },
    };

    const windowObj: Record<string, unknown> = {
      parent: parentWindow,
      addEventListener(type: string, fn: (ev: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };

    const context = vm.createContext({
      window: windowObj,
      document: documentObj,
      navigator: {
        clipboard: {
          writeText(text: string) {
            copiedTexts.push(text);
            return Promise.resolve();
          },
        },
      },
      URL,
      Date,
      Math,
      Number,
      Boolean,
      String,
      Array,
      JSON,
      isFinite,
      setTimeout,
      clearTimeout,
    });

    vm.runInContext(scriptMatch[1], context);

    const dispatchMessage = (event: { source: unknown; origin: string; data: unknown }) => {
      for (const fn of listeners.get("message") ?? []) {
        fn(event);
      }
    };

    return {
      elements,
      parentWindow,
      frameWindow: elements["preview-frame"].contentWindow,
      postedToParent,
      copiedTexts,
      dispatchMessage,
    };
  }

  it("enforces sandbox='allow-scripts', referrerpolicy='no-referrer', and no allow-same-origin or console logging", () => {
    const html = buildStdioMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });
    expect(html).toContain('sandbox="allow-scripts allow-forms"');
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).not.toContain("console.");
  });

  it("mounts validated _meta.artiPreview, transitions loading -> ready via arti.bridge.v1, and rejects spoofed sources/origins", () => {
    const html = buildStdioMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });
    const h = createViewerHarness(html);

    // 1. Spoofed tool-result from preview iframe must be ignored
    h.dispatchMessage({
      source: h.frameWindow,
      origin: PREVIEW_ORIGIN,
      data: {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {
          structuredContent: {
            artifactId: ARTIFACT_ID,
            versionNumber: 2,
            workbenchUrl: WORKBENCH_URL,
          },
          _meta: { artiPreview: { previewUrl: VALID_PREVIEW_URL, previewOrigin: PREVIEW_ORIGIN } },
        },
      },
    });
    expect(h.elements["preview-frame"].src).toBe("");

    // 2. Legitimate tool-result from window.parent mounts iframe in loading state
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    h.dispatchMessage({
      source: h.parentWindow,
      origin: "https://host.example",
      data: {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {
          structuredContent: {
            artifactId: ARTIFACT_ID,
            versionNumber: 2,
            title: "Demo",
            workbenchUrl: WORKBENCH_URL,
          },
          _meta: {
            artiPreview: {
              previewUrl: VALID_PREVIEW_URL,
              expiresAt: futureIso,
              artifactId: ARTIFACT_ID,
              versionNumber: 2,
              previewOrigin: PREVIEW_ORIGIN,
            },
          },
        },
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("loading");
    expect(h.elements["preview-frame"].src).toBe(VALID_PREVIEW_URL);
    expect(h.elements["btn-refresh"].disabled).toBe(false);

    // 3. Spoofed arti:ready from wrong origin or wrong source must be ignored
    h.dispatchMessage({
      source: h.frameWindow,
      origin: "https://evil.example",
      data: {
        protocol: "arti.bridge.v1",
        type: "arti:ready",
        artifactId: ARTIFACT_ID,
        versionNumber: 2,
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("loading");

    h.dispatchMessage({
      source: h.parentWindow,
      origin: PREVIEW_ORIGIN,
      data: {
        protocol: "arti.bridge.v1",
        type: "arti:ready",
        artifactId: ARTIFACT_ID,
        versionNumber: 2,
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("loading");

    // 4. Legitimate arti:ready from frameEl.contentWindow with "null" origin (sandbox without allow-same-origin) transitions to ready
    h.dispatchMessage({
      source: h.frameWindow,
      origin: "null",
      data: {
        protocol: "arti.bridge.v1",
        type: "arti:ready",
        artifactId: ARTIFACT_ID,
        versionNumber: 2,
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("ready");
    expect(h.elements["preview-frame"].hidden).toBe(false);

    // 5. Copy Link and Open Fullscreen MUST use workbenchUrl, NEVER previewUrl
    h.elements["btn-copy-link"].click();
    expect(h.copiedTexts).toEqual([WORKBENCH_URL]);

    h.elements["btn-open-workbench"].click();
    const openLinkReq = h.postedToParent.find((m) => m.method === "ui/open-link");
    expect(openLinkReq?.params).toEqual({ url: WORKBENCH_URL });
  });

  it("rejects foreign origin, javascript:/data: schemes, and mismatched artifact/version paths", () => {
    const html = buildStdioMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });
    const h = createViewerHarness(html);

    const invalidUrls = [
      `https://evil.example/p/${ARTIFACT_ID}/2?token=abc`,
      "javascript:alert(1)",
      "data:text/html,<h1>hi</h1>",
      `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/v/2?token=abc`,
      `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/999?token=abc`,
      `${PREVIEW_ORIGIN}/p/art_other/2?token=abc`,
    ];

    for (const badUrl of invalidUrls) {
      h.dispatchMessage({
        source: h.parentWindow,
        origin: "https://host.example",
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: {
            structuredContent: {
              artifactId: ARTIFACT_ID,
              versionNumber: 2,
              workbenchUrl: WORKBENCH_URL,
            },
            _meta: {
              artiPreview: {
                previewUrl: badUrl,
                artifactId: ARTIFACT_ID,
                versionNumber: 2,
                previewOrigin: PREVIEW_ORIGIN,
              },
            },
          },
        },
      });
      expect(h.elements.app.getAttribute("data-state")).toBe("error");
      expect(h.elements["preview-frame"].src).toBe("");
    }
  });

  it("transitions to blocked after 10s readiness timeout and supports Refresh via mint_preview_token", () => {
    vi.useFakeTimers();
    try {
      const html = buildStdioMcpAppViewerHtml({
        previewOrigin: PREVIEW_ORIGIN,
        apiOrigin: API_ORIGIN,
      });
      const h = createViewerHarness(html);
      const futureIso = new Date(Date.now() + 300_000).toISOString();

      h.dispatchMessage({
        source: h.parentWindow,
        origin: "https://host.example",
        data: {
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: {
            structuredContent: {
              artifactId: ARTIFACT_ID,
              versionNumber: 2,
              workbenchUrl: WORKBENCH_URL,
            },
            _meta: {
              artiPreview: {
                previewUrl: VALID_PREVIEW_URL,
                expiresAt: futureIso,
                artifactId: ARTIFACT_ID,
                versionNumber: 2,
                previewOrigin: PREVIEW_ORIGIN,
              },
            },
          },
        },
      });
      expect(h.elements.app.getAttribute("data-state")).toBe("loading");

      // Advance 10s -> blocked state, iframe unmounted
      vi.advanceTimersByTime(20_000);
      expect(h.elements.app.getAttribute("data-state")).toBe("blocked");
      expect(h.elements["preview-frame"].src).toBe("");

      // Click Refresh -> sends tools/call for mint_preview_token with exact artifactId & version
      h.elements["btn-refresh"].click();
      const refreshReq = h.postedToParent.find(
        (m) =>
          m.method === "tools/call" &&
          (m.params as { name?: string })?.name === "mint_preview_token",
      );
      expect(refreshReq).toBeDefined();
      expect(refreshReq?.params).toEqual({
        name: "mint_preview_token",
        arguments: {
          artifactId: ARTIFACT_ID,
          version: 2,
        },
      });

      // Respond with fresh preview token -> remounts iframe
      const freshUrl = `${PREVIEW_ORIGIN}/p/${ARTIFACT_ID}/2?token=fresh_jwt_456`;
      h.dispatchMessage({
        source: h.parentWindow,
        origin: "https://host.example",
        data: {
          jsonrpc: "2.0",
          id: refreshReq?.id,
          result: {
            structuredContent: {
              artifactId: ARTIFACT_ID,
              versionNumber: 2,
              expiresAt: futureIso,
              workbenchUrl: WORKBENCH_URL,
            },
            _meta: {
              artiPreview: {
                previewUrl: freshUrl,
                expiresAt: futureIso,
                artifactId: ARTIFACT_ID,
                versionNumber: 2,
                previewOrigin: PREVIEW_ORIGIN,
              },
            },
          },
        },
      });
      expect(h.elements.app.getAttribute("data-state")).toBe("loading");
      expect(h.elements["preview-frame"].src).toBe(freshUrl);
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles expired tokens and unsupported hosts (missing _meta.artiPreview + unavailable mint_preview_token)", () => {
    const html = buildStdioMcpAppViewerHtml({
      previewOrigin: PREVIEW_ORIGIN,
      apiOrigin: API_ORIGIN,
    });
    const h = createViewerHarness(html);

    // 1. Already-expired token -> expired state immediately without mounting
    const pastIso = new Date(Date.now() - 5_000).toISOString();
    h.dispatchMessage({
      source: h.parentWindow,
      origin: "https://host.example",
      data: {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {
          structuredContent: {
            artifactId: ARTIFACT_ID,
            versionNumber: 2,
            workbenchUrl: WORKBENCH_URL,
          },
          _meta: {
            artiPreview: {
              previewUrl: VALID_PREVIEW_URL,
              expiresAt: pastIso,
              artifactId: ARTIFACT_ID,
              versionNumber: 2,
              previewOrigin: PREVIEW_ORIGIN,
            },
          },
        },
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("expired");
    expect(h.elements["preview-frame"].src).toBe("");

    // 2. Host omits _meta.artiPreview -> auto-calls mint_preview_token -> host returns error -> unsupported
    h.dispatchMessage({
      source: h.parentWindow,
      origin: "https://host.example",
      data: {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-result",
        params: {
          structuredContent: {
            artifactId: ARTIFACT_ID,
            versionNumber: 2,
            workbenchUrl: WORKBENCH_URL,
          },
        },
      },
    });
    const autoReq = h.postedToParent.find(
      (m) =>
        m.method === "tools/call" && (m.params as { name?: string })?.name === "mint_preview_token",
    );
    expect(autoReq).toBeDefined();

    h.dispatchMessage({
      source: h.parentWindow,
      origin: "https://host.example",
      data: {
        jsonrpc: "2.0",
        id: autoReq?.id,
        error: { code: -32601, message: "Tool not available" },
      },
    });
    expect(h.elements.app.getAttribute("data-state")).toBe("unsupported");
  });
});

describe("createStdioMcpServer card attachment tools & get_board attachmentCount", () => {
  const now = "2026-01-15T12:00:00.000Z";
  const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
  const boardId = "brd_01HZX8K3J5M7N9P2Q4R6S8T0B1";
  const cardIdWithAttachments = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C1";
  const cardIdEmpty = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C2";
  const pngAttId = "att_01HZX8K3J5M7N9P2Q4R6S8T0A1";
  const mdAttId = "att_01HZX8K3J5M7N9P2Q4R6S8T0A2";
  const pdfAttId = "att_01HZX8K3J5M7N9P2Q4R6S8T0A3";
  const hugeAttId = "att_01HZX8K3J5M7N9P2Q4R6S8T0A4";

  // Valid minimal 1x1 PNG header/bytes
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const mdBytes = new TextEncoder().encode("# Notes\nHello attachments\n");

  const sampleBoard = {
    id: boardId,
    workspaceId,
    ownerId: "usr_01",
    folderId: null,
    title: "Attachment Board",
    description: null,
    specArtifactId: null,
    visibility: "private" as const,
    slug: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    cardCounts: {
      backlog: 0,
      ready: 2,
      in_progress: 0,
      needs_input: 0,
      in_review: 0,
      done: 0,
    },
    needsInputCount: 0,
  };

  const makeAttachment = (overrides: {
    id: string;
    filename: string;
    detectedMimeType: string;
    sizeBytes: number;
  }) => ({
    id: overrides.id,
    cardId: cardIdWithAttachments,
    filename: overrides.filename,
    detectedMimeType: overrides.detectedMimeType,
    sizeBytes: overrides.sizeBytes,
    sha256: "a".repeat(64),
    createdBy: "usr_01",
    createdAt: now,
  });

  const pngAttachment = makeAttachment({
    id: pngAttId,
    filename: "mockup.png",
    detectedMimeType: "image/png",
    sizeBytes: pngBytes.byteLength,
  });
  const mdAttachment = makeAttachment({
    id: mdAttId,
    filename: "notes.md",
    detectedMimeType: "text/markdown",
    sizeBytes: mdBytes.byteLength,
  });
  const pdfAttachment = makeAttachment({
    id: pdfAttId,
    filename: "spec.pdf",
    detectedMimeType: "application/pdf",
    sizeBytes: 1024,
  });
  const hugeAttachment = makeAttachment({
    id: hugeAttId,
    filename: "huge.png",
    detectedMimeType: "image/png",
    sizeBytes: 6 * 1024 * 1024,
  });

  it("surfaces attachmentCount > 0 in get_board and executes list/get/add/remove card attachment tools", async () => {
    const calls: Array<{ method: string; url: string }> = [];
    const uploadedForms: Array<{
      filename: string;
      mimeType: string;
      bytes: Uint8Array;
      idempotencyKey: string | null;
    }> = [];

    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });
      const parsed = new URL(url);
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === `/v1/boards/${boardId}`) {
        return new Response(
          JSON.stringify({
            board: sampleBoard,
            cards: [
              {
                id: cardIdWithAttachments,
                boardId,
                column: "ready",
                position: 0,
                title: "Card with attachments",
                description: null,
                priority: "p1",
                tags: [],
                claimedBy: null,
                claimedAt: null,
                leaseExpiresAt: null,
                agentStatus: "idle",
                progressNote: null,
                inputRequest: null,
                linkedArtifactIds: [],
                externalLinks: [],
                specPhaseId: null,
                blocked: false,
                blockedReason: null,
                blockedByCardIds: [],
                attachmentCount: 4,
                createdAt: now,
                updatedAt: now,
              },
              {
                id: cardIdEmpty,
                boardId,
                column: "ready",
                position: 1,
                title: "Card without attachments",
                description: null,
                priority: "p2",
                tags: [],
                claimedBy: null,
                claimedAt: null,
                leaseExpiresAt: null,
                agentStatus: "idle",
                progressNote: null,
                inputRequest: null,
                linkedArtifactIds: [],
                externalLinks: [],
                specPhaseId: null,
                blocked: false,
                blockedReason: null,
                blockedByCardIds: [],
                attachmentCount: 0,
                createdAt: now,
                updatedAt: now,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (
        method === "GET" &&
        pathname === `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments`
      ) {
        const limit = Number(parsed.searchParams.get("limit") ?? "50");
        const offset = Number(parsed.searchParams.get("offset") ?? "0");
        const all = [pngAttachment, mdAttachment, pdfAttachment, hugeAttachment];
        return new Response(
          JSON.stringify({
            attachments: all.slice(offset, offset + limit),
            total: all.length,
            limit,
            offset,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (
        method === "GET" &&
        pathname ===
          `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${pngAttId}/download`
      ) {
        return new Response(pngBytes, {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Content-Disposition": 'attachment; filename="mockup.png"',
          },
        });
      }

      if (
        method === "GET" &&
        pathname ===
          `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${mdAttId}/download`
      ) {
        return new Response(mdBytes, {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="notes.md"',
          },
        });
      }

      if (
        method === "POST" &&
        pathname === `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments`
      ) {
        const form = init?.body as FormData;
        const file = form.get("file") as File;
        const idempotencyKey = form.get("idempotencyKey");
        const bytes = new Uint8Array(await file.arrayBuffer());
        uploadedForms.push({
          filename: file.name,
          mimeType: file.type,
          bytes,
          idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : null,
        });
        return new Response(
          JSON.stringify(
            makeAttachment({
              id: pngAttId,
              filename: file.name,
              detectedMimeType: file.type === "text/markdown" ? "text/markdown" : "image/png",
              sizeBytes: bytes.byteLength,
            }),
          ),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      if (
        method === "DELETE" &&
        pathname === `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${pngAttId}`
      ) {
        return new Response(null, { status: 204 });
      }

      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "attachment-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "arti-mcp-stdio-att-"));
    try {
      // 1. get_board surfaces attachmentCount > 0 and omits attachmentCount when 0
      const boardRes = await client.callTool({
        name: "get_board",
        arguments: { boardId },
      });
      expect(boardRes.isError).toBeUndefined();
      const boardCards = (
        boardRes.structuredContent as { cards: Array<{ id: string; attachmentCount?: number }> }
      ).cards;
      expect(boardCards[0]?.attachmentCount).toBe(4);
      expect(boardCards[1]?.attachmentCount).toBeUndefined();

      // 2. list_card_attachments returns paginated metadata without bytes/base64
      const listRes = await client.callTool({
        name: "list_card_attachments",
        arguments: { boardId, cardId: cardIdWithAttachments, limit: 2, offset: 1 },
      });
      expect(listRes.isError).toBeUndefined();
      const listSc = listRes.structuredContent as {
        attachments: Array<{ id: string }>;
        total: number;
        limit: number;
        offset: number;
      };
      expect(listSc.total).toBe(4);
      expect(listSc.limit).toBe(2);
      expect(listSc.offset).toBe(1);
      expect(listSc.attachments.map((a) => a.id)).toEqual([mdAttId, pdfAttId]);

      // 3. get_card_attachment returns native MCP image content block for PNG
      const pngRes = await client.callTool({
        name: "get_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, attachmentId: pngAttId },
      });
      expect(pngRes.isError).toBeUndefined();
      const pngContent = pngRes.content as Array<{
        type: string;
        data?: string;
        mimeType?: string;
        text?: string;
      }>;
      const imageBlock = pngContent.find((block) => block.type === "image");
      expect(imageBlock).toEqual({
        type: "image",
        data: Buffer.from(pngBytes).toString("base64"),
        mimeType: "image/png",
      });

      // 4. get_card_attachment returns UTF-8 text for markdown
      const mdRes = await client.callTool({
        name: "get_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, attachmentId: mdAttId },
      });
      expect(mdRes.isError).toBeUndefined();
      expect(mdRes.structuredContent).toMatchObject({
        inlineContentReturned: true,
        contentKind: "text",
        truncated: false,
        text: "# Notes\nHello attachments\n",
      });

      // 5. get_card_attachment in metadata mode does not download bytes
      const downloadCountBeforeMeta = calls.filter((c) => c.url.endsWith("/download")).length;
      const metaRes = await client.callTool({
        name: "get_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          attachmentId: pngAttId,
          mode: "metadata",
        },
      });
      expect(metaRes.isError).toBeUndefined();
      expect(calls.filter((c) => c.url.endsWith("/download")).length).toBe(downloadCountBeforeMeta);
      expect((metaRes.structuredContent as { attachment?: { id?: string } })?.attachment?.id).toBe(
        pngAttId,
      );

      // 6. get_card_attachment for PDF and oversized (> 5 MiB) skips download & returns safe metadata
      const pdfRes = await client.callTool({
        name: "get_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, attachmentId: pdfAttId },
      });
      expect(pdfRes.isError).toBeUndefined();
      expect(pdfRes.structuredContent).toMatchObject({
        inlineContentReturned: false,
        downloadUrl: `http://localhost:4000/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${pdfAttId}/download`,
      });

      const hugeRes = await client.callTool({
        name: "get_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, attachmentId: hugeAttId },
      });
      expect(hugeRes.isError).toBeUndefined();
      expect(hugeRes.structuredContent).toMatchObject({
        inlineContentReturned: false,
        downloadUrl: `http://localhost:4000/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${hugeAttId}/download`,
      });
      expect(calls.filter((c) => c.url.endsWith("/download")).length).toBe(downloadCountBeforeMeta);

      // 7. add_card_attachment via contentBase64
      const base64AddRes = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filename: "inline.png",
          mimeType: "image/png",
          contentBase64: Buffer.from(pngBytes).toString("base64"),
          idempotencyKey: "idem-inline-1",
        },
      });
      expect(base64AddRes.isError).toBeUndefined();
      expect(uploadedForms[0]).toEqual({
        filename: "inline.png",
        mimeType: "image/png",
        bytes: pngBytes,
        idempotencyKey: "idem-inline-1",
      });

      // 8. add_card_attachment via local filePath (deriving filename from basename)
      const localFilePath = path.join(tmpDir, "local-notes.md");
      fs.writeFileSync(localFilePath, mdBytes);
      const fileAddRes = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filePath: localFilePath,
        },
      });
      expect(fileAddRes.isError).toBeUndefined();
      expect(uploadedForms[1]).toEqual({
        filename: "local-notes.md",
        mimeType: "text/markdown",
        bytes: mdBytes,
        idempotencyKey: null,
      });

      // 9. add_card_attachment rejections: neither, both, URL filePath, oversized base64, oversized local file
      const neitherRes = await client.callTool({
        name: "add_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, filename: "x.png" },
      });
      expect(neitherRes.isError).toBe(true);

      const bothRes = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filename: "x.png",
          contentBase64: Buffer.from(pngBytes).toString("base64"),
          filePath: localFilePath,
        },
      });
      expect(bothRes.isError).toBe(true);

      const urlRes = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filePath: "https://example.com/secret.png",
        },
      });
      expect(urlRes.isError).toBe(true);

      const oversizedBase64 = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41).toString("base64");
      const oversizedBase64Res = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filename: "too-big.txt",
          contentBase64: oversizedBase64,
        },
      });
      expect(oversizedBase64Res.isError).toBe(true);

      const oversizedFilePath = path.join(tmpDir, "too-big.bin");
      fs.writeFileSync(oversizedFilePath, "");
      fs.truncateSync(oversizedFilePath, 20 * 1024 * 1024 + 1);
      const oversizedFileRes = await client.callTool({
        name: "add_card_attachment",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          filePath: oversizedFilePath,
        },
      });
      expect(oversizedFileRes.isError).toBe(true);

      // 10. remove_card_attachment calls DELETE endpoint
      const removeRes = await client.callTool({
        name: "remove_card_attachment",
        arguments: { boardId, cardId: cardIdWithAttachments, attachmentId: pngAttId },
      });
      expect(removeRes.isError).toBeUndefined();
      expect(removeRes.structuredContent).toEqual({
        deleted: true,
        boardId,
        cardId: cardIdWithAttachments,
        attachmentId: pngAttId,
      });
      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url ===
              `http://localhost:4000/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/${pngAttId}`,
        ),
      ).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await client.close();
      await server.close();
    }
  });

  it("supports get_card, create_card_attachment_upload_ticket, and get_board includeDescriptions", async () => {
    const sampleEvent = {
      id: "cev_01HZX8K3J5M7N9P2Q4R6S8T0E1",
      cardId: cardIdWithAttachments,
      actorType: "agent" as const,
      actorName: "worker-1",
      kind: "claimed" as const,
      body: "Claimed for implementation",
      createdAt: now,
    };

    const fullCard = {
      id: cardIdWithAttachments,
      boardId,
      column: "in_progress" as const,
      position: 0,
      title: "Card with full description",
      description: "Detailed markdown specification for this card.",
      priority: "p1" as const,
      tags: ["mcp"],
      claimedBy: "worker-1",
      claimedAt: now,
      leaseExpiresAt: now,
      agentStatus: "working" as const,
      progressNote: "Working on tests",
      inputRequest: null,
      linkedArtifactIds: [],
      externalLinks: [],
      specPhaseId: null,
      blocked: false,
      blockedReason: null,
      blockedByCardIds: [],
      attachmentCount: 2,
      createdAt: now,
      updatedAt: now,
    };

    const ticketExpiresAt = "2026-01-15T12:02:00.000Z";
    const recorded: Array<{ method: string; url: string; body: unknown }> = [];

    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      recorded.push({ method, url, body });
      const parsed = new URL(url);
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === `/v1/boards/${boardId}`) {
        return new Response(
          JSON.stringify({
            board: sampleBoard,
            cards: [fullCard],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (method === "GET" && pathname === `/v1/boards/${boardId}/cards/${cardIdWithAttachments}`) {
        return new Response(
          JSON.stringify({
            card: fullCard,
            events: [sampleEvent],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (
        method === "GET" &&
        pathname === `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments`
      ) {
        return new Response(
          JSON.stringify({
            attachments: [pngAttachment, mdAttachment],
            total: 2,
            limit: 100,
            offset: 0,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (
        method === "POST" &&
        pathname ===
          `/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments/upload-ticket`
      ) {
        const maxBytes = typeof body?.maxBytes === "number" ? body.maxBytes : 20 * 1024 * 1024;
        return new Response(
          JSON.stringify({
            ticket: "upt_signed_ticket_token",
            uploadUrl: `http://localhost:4000/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments?ticket=upt_signed_ticket_token`,
            expiresAt: ticketExpiresAt,
            boardId,
            cardId: cardIdWithAttachments,
            maxBytes,
            allowedMimeTypes: ["image/png", "image/jpeg", "text/markdown"],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          error: {
            code: "NOT_FOUND",
            message: "Card not found",
          },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "card-and-ticket-test-client", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // 1. get_board with includeDescriptions: false omits description
      const compactBoardRes = await client.callTool({
        name: "get_board",
        arguments: { boardId, includeDescriptions: false },
      });
      expect(compactBoardRes.isError).toBeUndefined();
      const compactCards = (
        compactBoardRes.structuredContent as { cards: Array<Record<string, unknown>> }
      ).cards;
      expect(compactCards).toHaveLength(1);
      expect("description" in (compactCards[0] ?? {})).toBe(false);
      expect(compactCards[0]?.title).toBe("Card with full description");
      expect(compactCards[0]?.attachmentCount).toBe(2);

      // 2. get_board without includeDescriptions (default) preserves description
      const defaultBoardRes = await client.callTool({
        name: "get_board",
        arguments: { boardId },
      });
      expect(defaultBoardRes.isError).toBeUndefined();
      const defaultCards = (
        defaultBoardRes.structuredContent as { cards: Array<Record<string, unknown>> }
      ).cards;
      expect(defaultCards[0]?.description).toBe("Detailed markdown specification for this card.");

      // 3. get_card returns full card, attachments metadata, events, and studioUrl
      const cardRes = await client.callTool({
        name: "get_card",
        arguments: { boardId, cardId: cardIdWithAttachments },
      });
      expect(cardRes.isError).toBeUndefined();
      expect(cardRes.structuredContent).toEqual({
        card: fullCard,
        attachments: [pngAttachment, mdAttachment],
        events: [sampleEvent],
        approvals: [],
        availableTransitions: [],
        studioUrl: `http://localhost:5173/b/${boardId}`,
      });

      // 4. get_card surfaces structured 404 error when card is missing
      const missingCardRes = await client.callTool({
        name: "get_card",
        arguments: { boardId, cardId: cardIdEmpty },
      });
      expect(missingCardRes.isError).toBe(true);

      // 5. create_card_attachment_upload_ticket with explicit maxBytes & ttlSeconds
      const ticketRes = await client.callTool({
        name: "create_card_attachment_upload_ticket",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
          maxBytes: 1024 * 1024,
          ttlSeconds: 180,
        },
      });
      expect(ticketRes.isError).toBeUndefined();
      expect(ticketRes.structuredContent).toEqual({
        ticket: "upt_signed_ticket_token",
        uploadUrl: `http://localhost:4000/v1/boards/${boardId}/cards/${cardIdWithAttachments}/attachments?ticket=upt_signed_ticket_token`,
        expiresAt: ticketExpiresAt,
        boardId,
        cardId: cardIdWithAttachments,
        maxBytes: 1024 * 1024,
        allowedMimeTypes: ["image/png", "image/jpeg", "text/markdown"],
        studioUrl: `http://localhost:5173/b/${boardId}`,
      });

      // 6. create_card_attachment_upload_ticket with default/omitted options
      const defaultTicketRes = await client.callTool({
        name: "create_card_attachment_upload_ticket",
        arguments: {
          boardId,
          cardId: cardIdWithAttachments,
        },
      });
      expect(defaultTicketRes.isError).toBeUndefined();
      expect((defaultTicketRes.structuredContent as { maxBytes?: number })?.maxBytes).toBe(
        20 * 1024 * 1024,
      );

      const ticketCalls = recorded.filter((r) => r.url.endsWith("/attachments/upload-ticket"));
      expect(ticketCalls).toHaveLength(2);
      expect(ticketCalls[0]).toMatchObject({
        method: "POST",
        body: { maxBytes: 1024 * 1024, ttlSeconds: 180 },
      });
      expect(ticketCalls[1]).toMatchObject({
        method: "POST",
        body: {},
      });
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("validate_artifact and inspect_artifact contracts (stdio)", () => {
  it("delegates validate_artifact to /v1/artifacts/validate, normalizes { ok, durationMs, resolvedImports }, surfaces diagnostics/transport/malformed errors, and provides manualAlternative for inspect_artifact", async () => {
    let mode: "ok" | "invalid_code" | "transport_error" | "malformed_body" = "ok";
    let lastBody: unknown = null;

    const fetchFn: FetchFn = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.pathname === "/v1/artifacts/validate") {
        lastBody = typeof init?.body === "string" ? JSON.parse(init.body) : null;
        if (mode === "transport_error") {
          throw new TypeError("fetch failed: ECONNREFUSED");
        }
        if (mode === "malformed_body") {
          return new Response(JSON.stringify({ unexpected: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (mode === "invalid_code") {
          return new Response(
            JSON.stringify({
              ok: false,
              durationMs: 7,
              diagnostics: [
                {
                  file: "App.tsx",
                  line: 2,
                  column: 5,
                  severity: "error",
                  message: "Unexpected token",
                  snippet: "const x = ;",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            durationMs: 12,
            diagnostics: [],
            resolvedImports: ["lucide-react", "react"],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test-stdio-validate", version: "1.0.0" });

    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      const specFiles = {
        "App.tsx": 'import { FileText } from "lucide-react"; export default () => <FileText />;',
        "spec-meta.json": '{"title":"Spec"}',
        "spec/overview.md": "# Overview",
        "components/SpecTemplate.tsx": "export const SpecTemplate = () => null;",
      };

      // 1. Valid canonical multi-file VFS
      const okRes = await client.callTool({
        name: "validate_artifact",
        arguments: {
          mimeType: "application/vnd.arti.react",
          entrypoint: "App.tsx",
          files: specFiles,
        },
      });
      expect(okRes.isError).toBeUndefined();
      expect(okRes.structuredContent).toEqual({
        valid: true,
        ok: true,
        compileMs: 12,
        diagnostics: [],
        resolvedImports: ["lucide-react", "react"],
      });
      expect(lastBody).toEqual({
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        files: specFiles,
      });

      // 2. Invalid code returns isError: true with actionable diagnostics
      mode = "invalid_code";
      const invalidRes = await client.callTool({
        name: "validate_artifact",
        arguments: {
          mimeType: "application/vnd.arti.react",
          content: "const x = ;",
        },
      });
      expect(invalidRes.isError).toBe(true);
      const invalidText = (invalidRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      const invalidJson = JSON.parse(invalidText) as {
        valid: boolean;
        diagnostics: Array<{ file: string; message: string }>;
      };
      expect(invalidJson.valid).toBe(false);
      expect(invalidJson.diagnostics[0]).toMatchObject({
        file: "App.tsx",
        message: "Unexpected token",
      });

      // 3. Transport failure returns TRANSPORT_ERROR
      mode = "transport_error";
      const transportRes = await client.callTool({
        name: "validate_artifact",
        arguments: {
          mimeType: "application/vnd.arti.react",
          content: "export default () => <div />;",
        },
      });
      expect(transportRes.isError).toBe(true);
      const transportText = (transportRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      const transportJson = JSON.parse(transportText) as { error: { code: string } };
      expect(transportJson.error.code).toBe("TRANSPORT_ERROR");

      // 4. Malformed upstream response returns INVALID_UPSTREAM_RESPONSE
      mode = "malformed_body";
      const malformedRes = await client.callTool({
        name: "validate_artifact",
        arguments: {
          mimeType: "application/vnd.arti.react",
          content: "export default () => <div />;",
        },
      });
      expect(malformedRes.isError).toBe(true);
      const malformedText = (malformedRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      const malformedJson = JSON.parse(malformedText) as { error: { code: string } };
      expect(malformedJson.error.code).toBe("INVALID_UPSTREAM_RESPONSE");

      // 5. inspect_artifact without inspectorUrl returns inspector_unavailable + workbenchUrl + manualAlternative
      const inspectRes = await client.callTool({
        name: "inspect_artifact",
        arguments: {
          artifactId: "art_01HZX8K3J5M7N9P2Q4R6S8T0A1",
          version: 1,
        },
      });
      expect(inspectRes.isError).toBeUndefined();
      expect(inspectRes.structuredContent).toMatchObject({
        status: "inspector_unavailable",
        artifactId: "art_01HZX8K3J5M7N9P2Q4R6S8T0A1",
        version: 1,
        workbenchUrl: "http://localhost:5173/a/art_01HZX8K3J5M7N9P2Q4R6S8T0A1?v=1",
      });
      expect(
        (inspectRes.structuredContent as { manualAlternative?: string })?.manualAlternative,
      ).toContain("validate_artifact");
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("createStdioMcpServer board workflow parity", () => {
  it("sends X-Arti-Client: mcp, exposes workflow/transitions/approvals/evidence, and surfaces denied-transition errors", async () => {
    const now = "2026-01-15T12:00:00.000Z";
    const workspaceId = "ws_01HZX8K3J5M7N9P2Q4R6S8T0WS";
    const boardId = "brd_01HZX8K3J5M7N9P2Q4R6S8T0B1";
    const cardId = "crd_01HZX8K3J5M7N9P2Q4R6S8T0C1";
    const workflow = createDeliveryGatedWorkflow();

    const customBoard = {
      id: boardId,
      workspaceId,
      ownerId: "usr_01",
      folderId: null,
      title: "Delivery Gated Board",
      description: "Custom lanes & gates",
      specArtifactId: null,
      visibility: "private" as const,
      slug: null,
      workflow,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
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
      id: cardId,
      boardId,
      column: "ready_to_merge",
      position: 0,
      title: "Ship checkout v2",
      description: "Deploy after approval",
      priority: "p1" as const,
      tags: ["release"],
      claimedBy: null,
      claimedAt: null,
      leaseExpiresAt: null,
      agentStatus: "idle" as const,
      progressNote: null,
      inputRequest: null,
      linkedArtifactIds: [],
      externalLinks: [],
      specPhaseId: null,
      blocked: false,
      blockedReason: null,
      blockedByCardIds: [],
      attachmentCount: 0,
      revision: 4,
      workflowEvidence: {
        commitSha: "abc1234",
        ciStatus: "passed" as const,
        reviewStatus: "approved" as const,
        prUrl: "https://github.com/org/repo/pull/99",
      },
      createdAt: now,
      updatedAt: now,
    };

    const approvals = [
      {
        id: "apr_01HZX8K3J5M7N9P2Q4R6S8T0A1",
        boardId,
        cardId,
        fromLaneId: "in_review",
        toLaneId: "ready_to_merge",
        scope: "transition" as const,
        decision: "approved" as const,
        approverType: "human" as const,
        approverId: "usr_01",
        approverName: "Edison",
        cardRevision: 4,
        commitSha: "abc1234",
        evidence: null,
        stale: false,
        staleReason: null,
        createdAt: now,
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
        agentBlockedReasons: ["Missing human approval for merge transition"],
        approvalStatus: "missing" as const,
      },
    ];

    const recordedCalls: Array<{
      readonly method: string;
      readonly pathname: string;
      readonly clientHeader: string | null;
      readonly body: unknown;
    }> = [];

    const fetchFn: FetchFn = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const pathname = new URL(url).pathname;
      const body =
        typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined;
      recordedCalls.push({
        method,
        pathname,
        clientHeader: headers.get("x-arti-client"),
        body,
      });

      if (method === "POST" && pathname === "/v1/boards") {
        return new Response(JSON.stringify(customBoard), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && pathname === `/v1/boards/${boardId}`) {
        return new Response(JSON.stringify({ board: customBoard, cards: [workflowCard] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "GET" && pathname === `/v1/boards/${boardId}/cards/${cardId}`) {
        return new Response(
          JSON.stringify({
            card: workflowCard,
            events: [],
            approvals,
            availableTransitions,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "GET" && pathname === `/v1/boards/${boardId}/cards/${cardId}/attachments`) {
        return new Response(JSON.stringify({ attachments: [], total: 0, limit: 200, offset: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "PATCH" && pathname === `/v1/boards/${boardId}/cards/${cardId}`) {
        const patch = (body ?? {}) as {
          readonly column?: string;
          readonly workflowEvidence?: unknown;
        };
        if (patch.column === "done") {
          return new Response(
            JSON.stringify({
              error: {
                code: "FORBIDDEN",
                message: 'Transition from "ready_to_merge" to "done" is restricted to human_only',
                details: {
                  fromLaneId: "ready_to_merge",
                  toLaneId: "done",
                  approvalStatus: "missing",
                  reasons: [
                    'Transition from "ready_to_merge" to "done" is restricted to human_only',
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
            }),
            { status: 403, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            ...workflowCard,
            column: patch.column ?? workflowCard.column,
            workflowEvidence: patch.workflowEvidence ?? workflowCard.workflowEvidence,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "POST" && pathname === `/v1/boards/${boardId}/cards/${cardId}/submit-review`) {
        const req = (body ?? {}) as { readonly workflowEvidence?: unknown };
        return new Response(
          JSON.stringify({
            ...workflowCard,
            column: "in_review",
            workflowEvidence: req.workflowEvidence ?? workflowCard.workflowEvidence,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const server = createStdioMcpServer({
      apiUrl: "http://localhost:4000",
      webUrl: "http://localhost:5173",
      fetchFn,
    });
    const client = new Client({ name: "workflow-stdio-test", version: "0.0.1" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // 1. create_board forwards workflowPresetId
      const created = await client.callTool({
        name: "create_board",
        arguments: { title: "Delivery Gated Board", workflowPresetId: "delivery_gated" },
      });
      expect(created.isError).toBeUndefined();
      expect(
        recordedCalls.some(
          (c) =>
            c.method === "POST" &&
            c.pathname === "/v1/boards" &&
            (c.body as { workflowPresetId?: string })?.workflowPresetId === "delivery_gated",
        ),
      ).toBe(true);

      // 2. get_board returns custom workflow lanes, transitions, operationalPolicy, and dynamic counts
      const boardRes = await client.callTool({
        name: "get_board",
        arguments: { boardId },
      });
      expect(boardRes.isError).toBeUndefined();
      const boardSc = boardRes.structuredContent as {
        board: {
          workflow: {
            presetId: string;
            lanes: unknown[];
            operationalPolicy: { merge: { mode: string } };
          };
          cardCounts: Record<string, number>;
        };
        workflow: { presetId: string; lanes: unknown[] };
      };
      expect(boardSc.workflow.presetId).toBe("delivery_gated");
      expect(boardSc.workflow.lanes).toHaveLength(8);
      expect(boardSc.board.workflow.operationalPolicy.merge.mode).toBe("agent_with_gates");
      expect(boardSc.board.cardCounts.ready_to_merge).toBe(1);

      // 3. get_card returns revision, workflowEvidence, approvals, and availableTransitions
      const cardRes = await client.callTool({
        name: "get_card",
        arguments: { boardId, cardId },
      });
      expect(cardRes.isError).toBeUndefined();
      const cardSc = cardRes.structuredContent as {
        card: { revision: number; workflowEvidence: { commitSha: string } };
        approvals: Array<{ id: string; stale: boolean }>;
        availableTransitions: Array<{
          toLaneId: string;
          canActAsAgent: boolean;
          approvalStatus: string;
        }>;
      };
      expect(cardSc.card.revision).toBe(4);
      expect(cardSc.card.workflowEvidence.commitSha).toBe("abc1234");
      expect(cardSc.approvals).toHaveLength(1);
      expect(cardSc.availableTransitions[0]).toMatchObject({
        toLaneId: "deploying",
        canActAsAgent: false,
        approvalStatus: "missing",
      });

      // 4. update_card moves to custom lane with workflowEvidence
      const moveRes = await client.callTool({
        name: "update_card",
        arguments: {
          boardId,
          cardId,
          column: "deploying",
          workflowEvidence: {
            commitSha: "abc1234",
            ciStatus: "passed",
            deploymentEnvironment: "staging",
          },
        },
      });
      expect(moveRes.isError).toBeUndefined();
      expect((moveRes.structuredContent as { card: { column: string } }).card.column).toBe(
        "deploying",
      );

      // 5. submit_for_review forwards workflowEvidence
      const submitRes = await client.callTool({
        name: "submit_for_review",
        arguments: {
          boardId,
          cardId,
          summary: "Submitted with evidence",
          workflowEvidence: { commitSha: "def5678", ciStatus: "passed" },
        },
      });
      expect(submitRes.isError).toBeUndefined();
      expect(
        recordedCalls.some(
          (c) =>
            c.method === "POST" &&
            c.pathname === `/v1/boards/${boardId}/cards/${cardId}/submit-review` &&
            (c.body as { workflowEvidence?: { commitSha?: string } })?.workflowEvidence
              ?.commitSha === "def5678",
        ),
      ).toBe(true);

      // 6. Denied transition returns actionable error with reasons & allowedTransitions
      const deniedRes = await client.callTool({
        name: "update_card",
        arguments: { boardId, cardId, column: "done" },
      });
      expect(deniedRes.isError).toBe(true);
      const deniedText = (deniedRes.content as Array<{ text?: string }>)[0]?.text ?? "";
      const deniedJson = JSON.parse(deniedText) as {
        error: {
          code: string;
          status: number;
          action?: string;
          details?: { reasons?: string[]; allowedTransitions?: unknown[]; approvalStatus?: string };
        };
      };
      expect(deniedJson.error.code).toBe("FORBIDDEN");
      expect(deniedJson.error.status).toBe(403);
      expect(deniedJson.error.action).toContain("availableTransitions");
      expect(deniedJson.error.details?.reasons?.[0]).toContain("human_only");
      expect(deniedJson.error.details?.allowedTransitions).toHaveLength(1);
      expect(deniedJson.error.details?.approvalStatus).toBe("missing");

      // 7. Every upstream request included X-Arti-Client: mcp
      expect(recordedCalls.length).toBeGreaterThan(0);
      expect(recordedCalls.every((c) => c.clientHeader === "mcp")).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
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

describe("artifact image assets (stdio)", () => {
  const artifactId = "art_01HZX8K3J5M7N9P2Q4R6S8T0VW";
  const now = "2026-01-15T12:00:00.000Z";
  const uploadUrl = `http://localhost:4000/v1/artifacts/${artifactId}/assets/upload?ticket=a.b.c`;
  const hero = { path: "assets/hero.avif", sizeBytes: 2048, mimeType: "image/avif" };

  async function withClient(
    run: (
      callTool: (
        name: string,
        args: Record<string, unknown>,
      ) => Promise<{ isError: boolean; text: string; structured: Record<string, unknown> }>,
      requests: Array<{ path: string; body: unknown }>,
    ) => Promise<void>,
  ): Promise<void> {
    const requests: Array<{ path: string; body: unknown }> = [];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    const fetchFn: FetchFn = async (input, init) => {
      const { pathname } = new URL(String(input));
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ path: pathname, body });
      if (pathname.endsWith("/assets/upload-ticket")) {
        return json(
          {
            ticket: "a.b.c",
            uploadUrl,
            expiresAt: now,
            artifactId,
            paths: body.paths,
            maxBytes: 25 * 1024 * 1024,
            maxAssetBytes: 10 * 1024 * 1024,
            allowedMimeTypes: ["image/png", "image/avif"],
          },
          201,
        );
      }
      if (pathname === `/v1/artifacts/${artifactId}`) {
        return json({
          artifact: { id: artifactId, title: "App", visibility: "private", slug: null },
          latestVersion: { id: "ver_1", versionNumber: 1 },
          files: [{ path: "App.tsx", sizeBytes: 6, mimeType: "text/typescript" }, hero],
        });
      }
      if (pathname.endsWith("/files/App.tsx")) return new Response("source");
      if (pathname === "/v1/artifacts/validate") {
        return json({ ok: true, durationMs: 1, diagnostics: [] });
      }
      return json({ error: { code: "NOT_FOUND", message: pathname } }, 404);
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
      await run(async (name, args) => {
        const result = await client.callTool({ name, arguments: args });
        const content = result.content as Array<{ text?: string }>;
        return {
          isError: result.isError === true,
          text: content[0]?.text ?? "",
          structured: (result.structuredContent ?? {}) as Record<string, unknown>,
        };
      }, requests);
    } finally {
      await client.close();
      await server.close();
    }
  }

  it("mints an upload ticket and returns a ready-to-run curl command", async () => {
    await withClient(async (callTool, requests) => {
      const result = await callTool("create_artifact_asset_upload_ticket", {
        artifactId,
        paths: ["assets/hero.avif"],
        maxBytes: 4096,
      });
      const command = `curl -sSf -X POST '${uploadUrl}' -F 'assets/hero.avif=@./hero.avif'`;
      expect(result.isError).toBe(false);
      expect(result.text).toContain(command);
      expect(result.text).toContain(`Expires at: ${now} (single-use)`);
      expect(result.text).toContain("Do NOT read the files or repeat their content");
      expect(result.structured).toMatchObject({ uploadUrl, uploadCommand: command });
      expect(requests).toEqual([
        {
          path: `/v1/artifacts/${artifactId}/assets/upload-ticket`,
          body: { paths: ["assets/hero.avif"], maxBytes: 4096 },
        },
      ]);
    });
  });

  it("rejects invalid paths and paths curl cannot send, without minting a ticket", async () => {
    await withClient(async (callTool, requests) => {
      for (const path of ["assets/a=b.png", "../up.png"]) {
        const result = await callTool("create_artifact_asset_upload_ticket", {
          artifactId,
          paths: [path],
        });
        expect(result.isError).toBe(true);
      }
      expect(requests).toEqual([]);
    });
  });

  it("lists assets in get_artifact without downloading them as text", async () => {
    await withClient(async (callTool, requests) => {
      const all = await callTool("get_artifact", { artifactId });
      expect(all.structured.contents).toEqual({ "App.tsx": "source" });
      expect(all.structured.files).toHaveLength(2);
      expect(all.structured.assets).toEqual([hero]);
      expect(all.structured.notes).toBeUndefined();

      const requested = await callTool("get_artifact", {
        artifactId,
        paths: ["assets/hero.avif"],
      });
      expect(requested.structured.contents).toEqual({});
      expect(requested.text).toContain("is a binary asset (image/avif, 2 KiB)");
      expect(requests.some((r) => r.path.includes("/files/assets"))).toBe(false);
    });
  });

  it("passes assetPaths to validation", async () => {
    await withClient(async (callTool, requests) => {
      const input = {
        mimeType: "application/vnd.arti.react",
        content: 'import hero from "./assets/hero.avif";',
        assetPaths: ["assets/hero.avif"],
      };
      await callTool("validate_artifact", input);
      expect(requests).toEqual([{ path: "/v1/artifacts/validate", body: input }]);
    });
  });
});
