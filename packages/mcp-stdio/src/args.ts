export const DEFAULT_API_URL = "http://localhost:4000";
export const DEFAULT_WEB_URL = "http://localhost:5173";

export interface StdioCliConfig {
  readonly apiUrl: string;
  readonly webUrl: string;
  readonly apiKey?: string;
}

function normalizeHttpUrl(raw: string, label: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid ${label} URL: "${raw}"`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid ${label} URL protocol "${parsed.protocol}": expected http: or https:`);
  }

  return trimmed.replace(/\/+$/, "");
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function consumeFlagValue(
  argv: readonly string[],
  index: number,
  flagName: string,
): { readonly value: string; readonly nextIndex: number } {
  const next = argv[index + 1];
  if (next === undefined || next.startsWith("--")) {
    throw new Error(`Missing value for flag ${flagName}`);
  }
  return { value: next, nextIndex: index + 1 };
}

export function parseCliArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): StdioCliConfig {
  let flagUrl: string | undefined;
  let flagApiKey: string | undefined;
  let flagWebUrl: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === "--url") {
      const consumed = consumeFlagValue(argv, i, "--url");
      flagUrl = consumed.value;
      i = consumed.nextIndex;
      continue;
    }
    if (token.startsWith("--url=")) {
      const value = token.slice("--url=".length);
      if (value.trim().length === 0) {
        throw new Error("Missing value for flag --url");
      }
      flagUrl = value;
      continue;
    }

    if (token === "--api-key") {
      const consumed = consumeFlagValue(argv, i, "--api-key");
      flagApiKey = consumed.value;
      i = consumed.nextIndex;
      continue;
    }
    if (token.startsWith("--api-key=")) {
      const value = token.slice("--api-key=".length);
      if (value.trim().length === 0) {
        throw new Error("Missing value for flag --api-key");
      }
      flagApiKey = value;
      continue;
    }

    if (token === "--web-url") {
      const consumed = consumeFlagValue(argv, i, "--web-url");
      flagWebUrl = consumed.value;
      i = consumed.nextIndex;
      continue;
    }
    if (token.startsWith("--web-url=")) {
      const value = token.slice("--web-url=".length);
      if (value.trim().length === 0) {
        throw new Error("Missing value for flag --web-url");
      }
      flagWebUrl = value;
      continue;
    }

    if (token.startsWith("-")) {
      throw new Error(`Unknown CLI flag: ${token}`);
    }
  }

  const rawApiUrl = nonEmpty(flagUrl) ?? nonEmpty(env.ARTI_API_URL) ?? DEFAULT_API_URL;
  const rawWebUrl = nonEmpty(flagWebUrl) ?? nonEmpty(env.ARTI_WEB_URL) ?? DEFAULT_WEB_URL;
  const resolvedApiKey = nonEmpty(flagApiKey) ?? nonEmpty(env.ARTI_API_KEY);

  const apiUrl = normalizeHttpUrl(rawApiUrl, "API");
  const webUrl = normalizeHttpUrl(rawWebUrl, "web");

  if (resolvedApiKey !== undefined) {
    return {
      apiUrl,
      webUrl,
      apiKey: resolvedApiKey,
    };
  }

  return {
    apiUrl,
    webUrl,
  };
}
