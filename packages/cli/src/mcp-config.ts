import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const MCP_CLIENTS = [
  "claude-code",
  "cursor",
  "codex",
  "claude-desktop",
  "windsurf",
] as const;

export type McpClient = (typeof MCP_CLIENTS)[number];

export const MCP_TRANSPORTS = ["http", "stdio"] as const;

export type McpTransport = (typeof MCP_TRANSPORTS)[number];

export function isMcpClient(value: string): value is McpClient {
  return (MCP_CLIENTS as readonly string[]).includes(value);
}

export function isMcpTransport(value: string): value is McpTransport {
  return (MCP_TRANSPORTS as readonly string[]).includes(value);
}

export interface BuildMcpClientConfigInput {
  readonly client: McpClient;
  readonly transport: McpTransport;
  readonly apiUrl: string;
  readonly mcpUrl?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly entryName?: string | undefined;
}

export interface BuiltMcpClientConfig {
  readonly client: McpClient;
  readonly transport: McpTransport;
  readonly entryName: string;
  readonly defaultConfigPath: string;
  readonly serverConfig: Record<string, unknown>;
  readonly configFragment: {
    readonly mcpServers: Record<string, Record<string, unknown>>;
  };
}

export function deriveDefaultMcpUrl(apiUrl: string): string {
  const normalized = apiUrl.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(normalized);
    if (parsed.port === "4000") {
      parsed.port = "4002";
      parsed.pathname = "/mcp";
      return parsed.toString();
    }
    parsed.pathname = "/mcp";
    return parsed.toString();
  } catch {
    return `${normalized}/mcp`;
  }
}

export function resolveDefaultMcpConfigPath(
  client: McpClient,
  options?: {
    readonly cwd?: string;
    readonly homeDir?: string;
    readonly platform?: NodeJS.Platform;
  },
): string {
  const cwd = options?.cwd ?? process.cwd();
  const home = options?.homeDir ?? homedir();
  const platform = options?.platform ?? process.platform;

  switch (client) {
    case "claude-code":
      return path.join(cwd, ".mcp.json");
    case "cursor":
      return path.join(cwd, ".cursor", "mcp.json");
    case "codex":
      return path.join(home, ".codex", "mcp.json");
    case "claude-desktop":
      if (platform === "darwin") {
        return path.join(
          home,
          "Library",
          "Application Support",
          "Claude",
          "claude_desktop_config.json",
        );
      }
      if (platform === "win32") {
        return path.join(home, "AppData", "Roaming", "Claude", "claude_desktop_config.json");
      }
      return path.join(home, ".config", "Claude", "claude_desktop_config.json");
    case "windsurf":
      return path.join(home, ".codeium", "windsurf", "mcp_config.json");
  }
}

export function buildMcpClientConfig(input: BuildMcpClientConfigInput): BuiltMcpClientConfig {
  const entryName = input.entryName ?? "arti";
  const normalizedApiUrl = input.apiUrl.trim().replace(/\/+$/, "");
  const resolvedMcpUrl =
    input.mcpUrl !== undefined && input.mcpUrl.trim().length > 0
      ? input.mcpUrl.trim()
      : deriveDefaultMcpUrl(normalizedApiUrl);

  let serverConfig: Record<string, unknown>;

  if (input.transport === "stdio") {
    const env: Record<string, string> = {
      ARTI_API_URL: normalizedApiUrl,
    };
    if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      env.ARTI_API_KEY = input.apiKey.trim();
    }
    serverConfig = {
      command: "npx",
      args: ["-y", "@arti/mcp-stdio"],
      env,
    };
  } else {
    const headers: Record<string, string> = {};
    if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      headers.Authorization = `Bearer ${input.apiKey.trim()}`;
    }

    if (input.client === "claude-code" || input.client === "codex") {
      serverConfig =
        Object.keys(headers).length > 0
          ? { type: "http", url: resolvedMcpUrl, headers }
          : { type: "http", url: resolvedMcpUrl };
    } else if (input.client === "windsurf") {
      serverConfig =
        Object.keys(headers).length > 0
          ? { serverUrl: resolvedMcpUrl, headers }
          : { serverUrl: resolvedMcpUrl };
    } else {
      serverConfig =
        Object.keys(headers).length > 0
          ? { url: resolvedMcpUrl, headers }
          : { url: resolvedMcpUrl };
    }
  }

  return {
    client: input.client,
    transport: input.transport,
    entryName,
    defaultConfigPath: resolveDefaultMcpConfigPath(input.client),
    serverConfig,
    configFragment: {
      mcpServers: {
        [entryName]: serverConfig,
      },
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function mergeMcpConfigFile(
  filePath: string,
  entryName: string,
  serverConfig: Record<string, unknown>,
): Record<string, unknown> {
  let existingRoot: Record<string, unknown> = {};

  if (existsSync(filePath)) {
    const raw = readFileSync(filePath, "utf8").trim();
    if (raw.length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new Error(
          `Existing MCP config "${filePath}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (!isPlainObject(parsed)) {
        throw new Error(`Existing MCP config "${filePath}" must be a JSON object`);
      }
      existingRoot = parsed;
    }
  }

  const existingServersRaw = existingRoot.mcpServers;
  const existingServers: Record<string, unknown> = isPlainObject(existingServersRaw)
    ? { ...existingServersRaw }
    : {};

  const merged: Record<string, unknown> = {
    ...existingRoot,
    mcpServers: {
      ...existingServers,
      [entryName]: serverConfig,
    },
  };

  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
  return merged;
}
