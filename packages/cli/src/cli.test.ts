import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ArtifactDetailResponse,
  type AuthMeResponse,
  artiManifestSchema,
  createArtifactId,
  createInspectionId,
  createStreamSessionId,
  createVersionId,
  createWorkspaceId,
  type InspectArtifactResponse,
  MCP_TOOL_NAMES,
  type PublishArtifactResponse,
  type ValidateArtifactResponse,
} from "@arti/shared";
import { afterEach, describe, expect, it } from "vitest";
import { EXIT_AUTH_ERROR, EXIT_OK, EXIT_VALIDATION_ERROR, type FetchFn } from "./client.js";
import { runCli } from "./commands.js";
import {
  clearStoredConfig,
  DEFAULT_API_URL,
  loadStoredConfig,
  redactApiKey,
  resolveRuntimeConfig,
  saveStoredConfig,
} from "./config.js";
import { buildMcpClientConfig, mergeMcpConfigFile } from "./mcp-config.js";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface CliRunResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function execCli(
  argv: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly fetchFn?: FetchFn;
    readonly configPath?: string;
    readonly stdin?: string;
    readonly devSignal?: AbortSignal;
  } = {},
): Promise<CliRunResult> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    cwd: options.cwd,
    env: options.env ?? {},
    fetchFn: options.fetchFn,
    configPath: options.configPath,
    stdin: options.stdin,
    devSignal: options.devSignal,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, stdout, stderr };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("config store & credential hygiene", () => {
  it("writes config with 0o600 permissions, enforces precedence, and redacts API keys", () => {
    const dir = createTempDir("arti-cli-config-");
    const configPath = path.join(dir, "nested", "config.json");
    const rawKey = "arti_live_supersecretvalue123456";

    saveStoredConfig({ apiUrl: "https://stored.arti.test/", apiKey: rawKey }, configPath);

    const mode = statSync(configPath).mode & 0o777;
    expect(mode).toBe(0o600);

    const loaded = loadStoredConfig(configPath);
    expect(loaded.apiUrl).toBe("https://stored.arti.test");
    expect(loaded.apiKey).toBe(rawKey);

    // Stored fallback when no env or flags
    const fromStored = resolveRuntimeConfig({}, {}, configPath);
    expect(fromStored.apiUrl).toBe("https://stored.arti.test");
    expect(fromStored.apiUrlSource).toBe("config");
    expect(fromStored.apiKey).toBe(rawKey);
    expect(fromStored.apiKeySource).toBe("config");

    // Env overrides stored
    const fromEnv = resolveRuntimeConfig(
      {},
      { ARTI_API_URL: "https://env.arti.test/", ARTI_API_KEY: "arti_test_envkey999" },
      configPath,
    );
    expect(fromEnv.apiUrl).toBe("https://env.arti.test");
    expect(fromEnv.apiUrlSource).toBe("env");
    expect(fromEnv.apiKey).toBe("arti_test_envkey999");
    expect(fromEnv.apiKeySource).toBe("env");

    // Flags override env and stored
    const fromFlags = resolveRuntimeConfig(
      { url: "https://flag.arti.test/", apiKey: "arti_live_flagkey999" },
      { ARTI_API_URL: "https://env.arti.test", ARTI_API_KEY: "arti_test_envkey999" },
      configPath,
    );
    expect(fromFlags.apiUrl).toBe("https://flag.arti.test");
    expect(fromFlags.apiUrlSource).toBe("flag");
    expect(fromFlags.apiKey).toBe("arti_live_flagkey999");
    expect(fromFlags.apiKeySource).toBe("flag");

    // Clear and verify default URL
    expect(clearStoredConfig(configPath)).toBe(true);
    const defaults = resolveRuntimeConfig({}, {}, configPath);
    expect(defaults.apiUrl).toBe(DEFAULT_API_URL);
    expect(defaults.apiUrlSource).toBe("default");
    expect(defaults.apiKey).toBeUndefined();

    // Redaction
    expect(redactApiKey("arti_live_abc123xyz")).toBe("arti_live_****");
    expect(redactApiKey("arti_test_abc123xyz")).toBe("arti_test_****");
    expect(redactApiKey("sk_custom_secret")).toBe("sk_c****");
    expect(redactApiKey("abc")).toBe("****");
  });
});

describe("CLI commands end-to-end with injectable fetch", () => {
  it("runs init, create --json, validate --json (0 and 2), publish --json, inspect --json --save-screenshot, and whoami redaction", async () => {
    const workDir = createTempDir("arti-cli-work-");
    const configPath = path.join(workDir, ".config-test.json");
    const artifactId = createArtifactId();
    const versionId = createVersionId();
    const workspaceId = createWorkspaceId();
    const inspectionId = createInspectionId();
    const now = new Date().toISOString();
    const secretKey = "arti_live_topsecret987654321";

    // 1. init
    const initRes = await execCli(
      ["init", "--title", "Sales Dashboard", "--type", "application/vnd.arti.react", "--json"],
      { cwd: workDir, configPath },
    );
    expect(initRes.code).toBe(EXIT_OK);
    const initJson = JSON.parse(initRes.stdout) as { ok: boolean; data: { manifest: unknown } };
    expect(initJson.ok).toBe(true);
    expect(existsSync(path.join(workDir, "arti.json"))).toBe(true);
    expect(existsSync(path.join(workDir, "App.tsx"))).toBe(true);
    const parsedManifest = artiManifestSchema.parse(
      JSON.parse(readFileSync(path.join(workDir, "arti.json"), "utf8")),
    );
    expect(parsedManifest.title).toBe("Sales Dashboard");

    // Mock API fetch
    let validateShouldFail = false;
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const pngBase64 = pngBytes.toString("base64");

    const fetchFn: FetchFn = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const method = init?.method ?? "GET";

      if (method === "POST" && url.pathname === "/v1/artifacts") {
        const detail: ArtifactDetailResponse = {
          artifact: {
            id: artifactId,
            workspaceId,
            folderId: null,
            ownerId: "usr_local",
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
            totalBytes: 120,
            fileCount: 1,
            parentVersionId: null,
            createdBy: "usr_local",
            createdAt: now,
          },
          files: [],
        };
        return jsonResponse(detail, 201);
      }

      if (method === "POST" && url.pathname === "/v1/artifacts/validate") {
        const payload: ValidateArtifactResponse = validateShouldFail
          ? {
              ok: false,
              diagnostics: [
                {
                  file: "App.tsx",
                  line: 3,
                  column: 12,
                  message: "Unexpected token",
                  severity: "error",
                },
              ],
              durationMs: 12,
            }
          : {
              ok: true,
              diagnostics: [],
              durationMs: 8,
            };
        return jsonResponse(payload, 200);
      }

      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/publish`) {
        const published: PublishArtifactResponse = {
          artifact: {
            id: artifactId,
            workspaceId,
            folderId: null,
            ownerId: "usr_local",
            title: "Sales Dashboard",
            description: null,
            mimeType: "application/vnd.arti.react",
            entrypoint: "App.tsx",
            visibility: "public",
            tags: [],
            slug: "sales-dashboard",
            forkCount: 0,
            forkedFromArtifactId: null,
            forkedFromVersionId: null,
            latestVersionNumber: 1,
            latestVersionId: versionId,
            publishedVersionId: versionId,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
          publishedVersionId: versionId,
          slug: "sales-dashboard",
          publicUrl: "http://localhost:3000/s/sales-dashboard",
          embedUrl: "http://localhost:3000/embed/sales-dashboard",
        };
        return jsonResponse(published, 200);
      }

      if (method === "POST" && url.pathname === `/v1/artifacts/${artifactId}/inspect`) {
        const inspected: InspectArtifactResponse = {
          inspectionId,
          artifactId,
          versionId,
          report: {
            status: "passed",
            viewport: "mobile",
            consoleEntries: [],
            pageErrors: [],
            failedRequests: [],
            layout: {
              rootWidth: 390,
              rootHeight: 844,
              hasHorizontalOverflow: false,
              elementCount: 14,
              blankRender: false,
            },
            a11ySummary: null,
            durationMs: 210,
          },
          screenshotUrl: `http://localhost:4000/v1/artifacts/${artifactId}/inspections/${inspectionId}/screenshot`,
          screenshotBase64: pngBase64,
        };
        return jsonResponse(inspected, 200);
      }

      if (method === "GET" && url.pathname === "/v1/auth/me") {
        const me: AuthMeResponse = {
          mode: "multi-user",
          user: {
            id: "usr_01",
            email: "alice@arti.dev",
            name: "Alice",
            workspaceId,
            createdAt: now,
          },
          scopes: ["artifacts:read", "artifacts:write"],
        };
        return jsonResponse(me, 200);
      }

      return jsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    };

    // 2. create --json (reads arti.json and persists artifactId back)
    const createRes = await execCli(["create", "--json"], {
      cwd: workDir,
      configPath,
      fetchFn,
    });
    expect(createRes.code).toBe(EXIT_OK);
    const createJson = JSON.parse(createRes.stdout) as {
      ok: boolean;
      data: ArtifactDetailResponse;
    };
    expect(createJson.ok).toBe(true);
    expect(createJson.data.artifact.id).toBe(artifactId);

    const updatedManifest = artiManifestSchema.parse(
      JSON.parse(readFileSync(path.join(workDir, "arti.json"), "utf8")),
    );
    expect(updatedManifest.artifactId).toBe(artifactId);

    // 3. validate --json (valid -> exit 0)
    validateShouldFail = false;
    const validRes = await execCli(["validate", "--json"], {
      cwd: workDir,
      configPath,
      fetchFn,
    });
    expect(validRes.code).toBe(EXIT_OK);
    expect((JSON.parse(validRes.stdout) as { ok: boolean }).ok).toBe(true);

    // 4. validate --json (invalid -> exit 2)
    validateShouldFail = true;
    const invalidRes = await execCli(["validate", "--json"], {
      cwd: workDir,
      configPath,
      fetchFn,
    });
    expect(invalidRes.code).toBe(EXIT_VALIDATION_ERROR);
    const invalidJson = JSON.parse(invalidRes.stdout) as {
      ok: boolean;
      data: ValidateArtifactResponse;
    };
    expect(invalidJson.ok).toBe(false);
    expect(invalidJson.data.diagnostics).toHaveLength(1);

    // 5. publish --json (uses artifactId from arti.json)
    const publishRes = await execCli(["publish", "--visibility", "public", "--json"], {
      cwd: workDir,
      configPath,
      fetchFn,
    });
    expect(publishRes.code).toBe(EXIT_OK);
    const publishJson = JSON.parse(publishRes.stdout) as {
      ok: boolean;
      data: PublishArtifactResponse;
    };
    expect(publishJson.ok).toBe(true);
    expect(publishJson.data.publicUrl).toBe("http://localhost:3000/s/sales-dashboard");

    // 6. inspect --json --viewport mobile --save-screenshot
    const screenshotOut = path.join(workDir, "shots", "mobile.png");
    const inspectRes = await execCli(
      ["inspect", "--viewport", "mobile", "--save-screenshot", screenshotOut, "--json"],
      {
        cwd: workDir,
        configPath,
        fetchFn,
      },
    );
    expect(inspectRes.code).toBe(EXIT_OK);
    const inspectJson = JSON.parse(inspectRes.stdout) as {
      ok: boolean;
      data: InspectArtifactResponse & { savedScreenshot: string };
    };
    expect(inspectJson.ok).toBe(true);
    expect(inspectJson.data.savedScreenshot).toBe(screenshotOut);
    expect(existsSync(screenshotOut)).toBe(true);
    expect(readFileSync(screenshotOut).equals(pngBytes)).toBe(true);

    // 7. whoami redacts API key
    const whoamiRes = await execCli(["whoami", "--json"], {
      cwd: workDir,
      configPath,
      env: { ARTI_API_KEY: secretKey },
      fetchFn,
    });
    expect(whoamiRes.code).toBe(EXIT_OK);
    expect(whoamiRes.stdout).not.toContain(secretKey);
    const whoamiJson = JSON.parse(whoamiRes.stdout) as {
      ok: boolean;
      data: { apiKey: string; user: { email: string } };
    };
    expect(whoamiJson.data.apiKey).toBe("arti_live_****");
    expect(whoamiJson.data.user.email).toBe("alice@arti.dev");
  });

  it("maps HTTP 401 responses to deterministic EXIT_AUTH_ERROR (3)", async () => {
    const workDir = createTempDir("arti-cli-auth-");
    const fetchFn: FetchFn = async () =>
      jsonResponse(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid API key arti_live_leakedsecret",
          },
        },
        401,
      );

    const res = await execCli(["whoami", "--json"], {
      cwd: workDir,
      configPath: path.join(workDir, "config.json"),
      env: { ARTI_API_KEY: "arti_live_leakedsecret" },
      fetchFn,
    });

    expect(res.code).toBe(EXIT_AUTH_ERROR);
    expect(res.stdout).not.toContain("arti_live_leakedsecret");
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      error: { code: string; message: string };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.error.code).toBe("UNAUTHORIZED");
    expect(parsed.error.message).toContain("arti_live_****");
  });

  it("finalizes arti dev stream cleanly when aborted", async () => {
    const workDir = createTempDir("arti-cli-dev-");
    const artifactId = createArtifactId();
    const sessionId = createStreamSessionId();
    const versionId = createVersionId();
    const now = new Date().toISOString();

    writeFileSync(
      path.join(workDir, "arti.json"),
      JSON.stringify({
        artifactId,
        title: "Live App",
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
      }),
      "utf8",
    );
    writeFileSync(
      path.join(workDir, "App.tsx"),
      "export default function App() { return <div />; }\n",
      "utf8",
    );

    const calls: string[] = [];
    const fetchFn: FetchFn = async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      calls.push(`${init?.method ?? "GET"} ${url.pathname}`);

      if (url.pathname === `/v1/artifacts/${artifactId}/stream/start`) {
        return jsonResponse(
          {
            id: sessionId,
            artifactId,
            createdBy: "usr_local",
            status: "active",
            baseVersionId: null,
            resultVersionId: null,
            lastSeq: 0,
            startedAt: now,
            updatedAt: now,
            endedAt: null,
          },
          201,
        );
      }
      if (url.pathname === `/v1/artifacts/${artifactId}/stream/${sessionId}/chunk`) {
        return jsonResponse({ sessionId, seq: 1, path: "App.tsx", totalBytes: 48 }, 200);
      }
      if (url.pathname === `/v1/artifacts/${artifactId}/stream/${sessionId}/complete`) {
        return jsonResponse(
          {
            session: {
              id: sessionId,
              artifactId,
              createdBy: "usr_local",
              status: "completed",
              baseVersionId: null,
              resultVersionId: versionId,
              lastSeq: 2,
              startedAt: now,
              updatedAt: now,
              endedAt: now,
            },
            version: {
              id: versionId,
              artifactId,
              versionNumber: 2,
              entrypoint: "App.tsx",
              treeHash: "b".repeat(64),
              changeSummary: "arti dev session",
              parentVersionId: null,
              createdBy: "usr_local",
              createdAt: now,
            },
            files: [],
          },
          201,
        );
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    };

    const controller = new AbortController();
    controller.abort();

    const res = await execCli(["dev", "--json"], {
      cwd: workDir,
      configPath: path.join(workDir, "config.json"),
      fetchFn,
      devSignal: controller.signal,
    });

    expect(res.code).toBe(EXIT_OK);
    expect(calls).toEqual([
      `POST /v1/artifacts/${artifactId}/stream/start`,
      `POST /v1/artifacts/${artifactId}/stream/${sessionId}/chunk`,
      `POST /v1/artifacts/${artifactId}/stream/${sessionId}/complete`,
    ]);
  });
});

describe("mcp-config generation and safe JSON merge", () => {
  it("generates claude-code config and preserves unrelated existing MCP servers on --write", async () => {
    const workDir = createTempDir("arti-cli-mcp-");
    const targetFile = path.join(workDir, ".mcp.json");

    writeFileSync(
      targetFile,
      `${JSON.stringify(
        {
          customTopLevel: true,
          mcpServers: {
            postgres: {
              command: "npx",
              args: ["-y", "@modelcontextprotocol/server-postgres"],
            },
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );

    const built = buildMcpClientConfig({
      client: "claude-code",
      transport: "http",
      apiUrl: "http://localhost:4000",
      mcpUrl: "http://localhost:4002/mcp",
    });
    expect(built.configFragment.mcpServers.arti).toEqual({
      type: "http",
      url: "http://localhost:4002/mcp",
    });

    // Direct merge helper check
    const merged = mergeMcpConfigFile(targetFile, "arti", built.serverConfig);
    expect(merged.customTopLevel).toBe(true);
    const mergedServers = merged.mcpServers as Record<string, unknown>;
    expect(mergedServers.postgres).toBeDefined();
    expect(mergedServers.arti).toEqual({
      type: "http",
      url: "http://localhost:4002/mcp",
    });

    // CLI invocation with --client claude-code --write
    const res = await execCli(
      [
        "mcp-config",
        "--client",
        "claude-code",
        "--transport",
        "stdio",
        "--write",
        targetFile,
        "--json",
      ],
      {
        cwd: workDir,
        configPath: path.join(workDir, "config.json"),
      },
    );
    expect(res.code).toBe(EXIT_OK);
    const parsedOut = JSON.parse(res.stdout) as { ok: boolean; data: { written: boolean } };
    expect(parsedOut.ok).toBe(true);
    expect(parsedOut.data.written).toBe(true);

    const diskJson = JSON.parse(readFileSync(targetFile, "utf8")) as {
      customTopLevel: boolean;
      mcpServers: Record<string, unknown>;
    };
    expect(diskJson.customTopLevel).toBe(true);
    expect(diskJson.mcpServers.postgres).toEqual({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-postgres"],
    });
    expect(diskJson.mcpServers.arti).toEqual({
      command: "npx",
      args: ["-y", "@arti/mcp-stdio"],
      env: { ARTI_API_URL: "http://localhost:4000" },
    });
  });
});

describe("skills/arti documentation consistency", () => {
  it("documents all 15 MCP_TOOL_NAMES from @arti/shared in SKILL.md and references/mcp-tools.md", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const skillMdPath = path.join(repoRoot, "skills", "arti", "SKILL.md");
    const mcpToolsMdPath = path.join(repoRoot, "skills", "arti", "references", "mcp-tools.md");

    const skillMd = readFileSync(skillMdPath, "utf8");
    const mcpToolsMd = readFileSync(mcpToolsMdPath, "utf8");

    expect(MCP_TOOL_NAMES).toHaveLength(15);
    for (const toolName of MCP_TOOL_NAMES) {
      expect(skillMd, `skills/arti/SKILL.md missing MCP tool "${toolName}"`).toContain(toolName);
      expect(
        mcpToolsMd,
        `skills/arti/references/mcp-tools.md missing MCP tool "${toolName}"`,
      ).toContain(toolName);
    }
  });
});
