import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";

export const DEFAULT_API_URL = "http://localhost:4000" as const;

export const cliConfigSchema = z.object({
  apiUrl: z.string().url().optional(),
  apiKey: z.string().min(1).optional(),
  webUrl: z.string().url().optional(),
  mcpUrl: z.string().url().optional(),
});

export type CliConfig = z.infer<typeof cliConfigSchema>;

export interface RuntimeConfigFlags {
  readonly url?: string | undefined;
  readonly apiUrl?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly configPath?: string | undefined;
}

export type ConfigValueSource = "flag" | "env" | "config" | "default" | "none";

export interface ResolvedRuntimeConfig {
  readonly apiUrl: string;
  readonly apiKey: string | undefined;
  readonly webUrl: string | undefined;
  readonly mcpUrl: string | undefined;
  readonly configPath: string;
  readonly apiUrlSource: ConfigValueSource;
  readonly apiKeySource: ConfigValueSource;
}

function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "");
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveConfigPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  explicitPath?: string,
): string {
  const fromFlag = nonEmpty(explicitPath);
  if (fromFlag !== undefined) {
    return path.resolve(fromFlag);
  }

  const fromEnv = nonEmpty(env.ARTI_CONFIG);
  if (fromEnv !== undefined) {
    return path.resolve(fromEnv);
  }

  const xdgConfigHome = nonEmpty(env.XDG_CONFIG_HOME);
  const configBase = xdgConfigHome ?? path.join(homedir(), ".config");
  return path.join(configBase, "arti", "config.json");
}

export function loadStoredConfig(configPath: string = resolveConfigPath()): CliConfig {
  if (!existsSync(configPath)) {
    return {};
  }

  const raw = readFileSync(configPath, "utf8").trim();
  if (raw.length === 0) {
    return {};
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Invalid JSON in config file "${configPath}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const parsed = cliConfigSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new Error(`Invalid config schema in "${configPath}": ${parsed.error.message}`);
  }

  return parsed.data;
}

export function saveStoredConfig(
  config: CliConfig,
  configPath: string = resolveConfigPath(),
): void {
  const normalized: CliConfig = {};
  if (config.apiUrl !== undefined) {
    normalized.apiUrl = normalizeBaseUrl(config.apiUrl);
  }
  if (config.apiKey !== undefined) {
    normalized.apiKey = config.apiKey.trim();
  }
  if (config.webUrl !== undefined) {
    normalized.webUrl = normalizeBaseUrl(config.webUrl);
  }
  if (config.mcpUrl !== undefined) {
    normalized.mcpUrl = normalizeBaseUrl(config.mcpUrl);
  }

  const validated = cliConfigSchema.parse(normalized);
  const parentDir = path.dirname(configPath);
  mkdirSync(parentDir, { recursive: true, mode: 0o700 });

  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  writeFileSync(configPath, serialized, { encoding: "utf8", mode: 0o600 });
  chmodSync(configPath, 0o600);
}

export function clearStoredConfig(configPath: string = resolveConfigPath()): boolean {
  if (!existsSync(configPath)) {
    return false;
  }
  rmSync(configPath, { force: true });
  return true;
}

export function resolveRuntimeConfig(
  flags: RuntimeConfigFlags = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  configPath?: string,
): ResolvedRuntimeConfig {
  const resolvedPath = resolveConfigPath(env, flags.configPath ?? configPath);
  const stored = loadStoredConfig(resolvedPath);

  const flagUrl = nonEmpty(flags.url) ?? nonEmpty(flags.apiUrl);
  const envUrl = nonEmpty(env.ARTI_API_URL);
  const storedUrl = nonEmpty(stored.apiUrl);

  let apiUrl: string = DEFAULT_API_URL;
  let apiUrlSource: ConfigValueSource = "default";
  if (flagUrl !== undefined) {
    apiUrl = normalizeBaseUrl(flagUrl);
    apiUrlSource = "flag";
  } else if (envUrl !== undefined) {
    apiUrl = normalizeBaseUrl(envUrl);
    apiUrlSource = "env";
  } else if (storedUrl !== undefined) {
    apiUrl = normalizeBaseUrl(storedUrl);
    apiUrlSource = "config";
  }

  const flagKey = nonEmpty(flags.apiKey);
  const envKey = nonEmpty(env.ARTI_API_KEY);
  const storedKey = nonEmpty(stored.apiKey);

  let apiKey: string | undefined;
  let apiKeySource: ConfigValueSource = "none";
  if (flagKey !== undefined) {
    apiKey = flagKey;
    apiKeySource = "flag";
  } else if (envKey !== undefined) {
    apiKey = envKey;
    apiKeySource = "env";
  } else if (storedKey !== undefined) {
    apiKey = storedKey;
    apiKeySource = "config";
  }

  return {
    apiUrl,
    apiKey,
    webUrl: nonEmpty(env.ARTI_WEB_URL) ?? nonEmpty(stored.webUrl),
    mcpUrl: nonEmpty(env.ARTI_MCP_URL) ?? nonEmpty(stored.mcpUrl),
    configPath: resolvedPath,
    apiUrlSource,
    apiKeySource,
  };
}

const KNOWN_KEY_PREFIX_RE = /^(arti_(?:live|test)_[a-zA-Z0-9]*?)(?:_|$)/;

export function redactApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length === 0) {
    return "****";
  }

  if (trimmed.startsWith("arti_live_")) {
    return "arti_live_****";
  }
  if (trimmed.startsWith("arti_test_")) {
    return "arti_test_****";
  }
  if (trimmed.startsWith("arti_")) {
    return "arti_****";
  }

  const match = KNOWN_KEY_PREFIX_RE.exec(trimmed);
  if (match?.[1] !== undefined) {
    return `${match[1]}****`;
  }

  if (trimmed.length <= 4) {
    return "****";
  }

  return `${trimmed.slice(0, 4)}****`;
}

export function redactSensitiveText(text: string, apiKey?: string): string {
  let sanitized = text.replace(/arti_(?:live|test)_[A-Za-z0-9_-]+/g, (match) =>
    redactApiKey(match),
  );
  if (apiKey !== undefined && apiKey.length >= 6) {
    sanitized = sanitized.split(apiKey).join(redactApiKey(apiKey));
  }
  return sanitized;
}
