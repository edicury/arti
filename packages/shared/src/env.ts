export const MIN_JWT_SECRET_BYTES = 32;
export const DEV_DEFAULT_JWT_SECRET = "arti-dev-jwt-secret-change-in-production-32bytes";
export const DEV_DEFAULT_INSPECTOR_TOKEN = "arti-dev-inspector-token";

export interface ProductionEnvInput {
  readonly nodeEnv?: string | undefined;
  readonly authMode?: string | undefined;
  readonly jwtSecret?: string | undefined;
  readonly databaseUrl?: string | undefined;
  readonly webOrigin?: string | undefined;
  readonly apiOrigin?: string | undefined;
  readonly previewOrigin?: string | undefined;
  readonly inspectorUrl?: string | undefined;
  readonly inspectorInternalToken?: string | undefined;
}

export class EnvValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid production environment configuration:\n- ${issues.join("\n- ")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function normalizeNonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isInMemoryDatabaseUrl(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return (
    normalized === "memory" ||
    normalized === ":memory:" ||
    normalized === "memory://" ||
    normalized === "pglite://memory" ||
    normalized === "pglite://:memory:" ||
    normalized.startsWith("pglite://memory?") ||
    normalized.startsWith("pglite://:memory:?")
  );
}

function parseOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function validateProductionEnv(input: ProductionEnvInput): void {
  const nodeEnv = normalizeNonEmpty(input.nodeEnv)?.toLowerCase() ?? "development";
  const authMode = normalizeNonEmpty(input.authMode)?.toLowerCase() ?? "local";

  const isProduction = nodeEnv === "production";
  const isMultiUser = authMode === "multi-user";

  if (!isProduction && !isMultiUser) {
    return;
  }

  const issues: string[] = [];

  const jwtSecret = normalizeNonEmpty(input.jwtSecret);
  if (
    jwtSecret === undefined ||
    utf8ByteLength(jwtSecret) < MIN_JWT_SECRET_BYTES ||
    jwtSecret === DEV_DEFAULT_JWT_SECRET
  ) {
    issues.push(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_BYTES} bytes and must not use the development default. Generate a strong secret (e.g. "openssl rand -hex 32").`,
    );
  }

  const databaseUrl = normalizeNonEmpty(input.databaseUrl);
  if (databaseUrl === undefined || isInMemoryDatabaseUrl(databaseUrl)) {
    issues.push(
      "DATABASE_URL is required in production/multi-user mode and must point to a persistent database (e.g. postgres://... or a persistent pglite:// path, not in-memory).",
    );
  }

  const previewOriginRaw = normalizeNonEmpty(input.previewOrigin);
  const webOriginRaw = normalizeNonEmpty(input.webOrigin);
  const apiOriginRaw = normalizeNonEmpty(input.apiOrigin);

  if (previewOriginRaw !== undefined) {
    const previewOrigin = parseOrigin(previewOriginRaw);
    if (previewOrigin === null) {
      issues.push(
        `PREVIEW_ORIGIN ("${previewOriginRaw}") must be a valid http:// or https:// origin URL.`,
      );
    } else {
      if (webOriginRaw !== undefined) {
        const webOrigin = parseOrigin(webOriginRaw);
        if (webOrigin !== null && previewOrigin === webOrigin) {
          issues.push(
            `PREVIEW_ORIGIN (${previewOriginRaw}) must not share the same origin (scheme + host + port) as WEB_ORIGIN (${webOriginRaw}). Configure a separate preview host (e.g. https://preview.example.com or *.preview.example.com) to enforce iframe sandbox isolation.`,
          );
        }
      }

      if (apiOriginRaw !== undefined) {
        const apiOrigin = parseOrigin(apiOriginRaw);
        if (apiOrigin !== null && previewOrigin === apiOrigin) {
          issues.push(
            `PREVIEW_ORIGIN (${previewOriginRaw}) must not share the same origin (scheme + host + port) as API_ORIGIN (${apiOriginRaw}). Configure a separate preview host (e.g. https://preview.example.com or *.preview.example.com) to isolate cookies and API credentials.`,
          );
        }
      }
    }
  }

  const inspectorUrl = normalizeNonEmpty(input.inspectorUrl);
  if (inspectorUrl !== undefined) {
    const inspectorToken = normalizeNonEmpty(input.inspectorInternalToken);
    if (
      inspectorToken === undefined ||
      (isProduction && inspectorToken === DEV_DEFAULT_INSPECTOR_TOKEN)
    ) {
      issues.push(
        "INSPECTOR_INTERNAL_TOKEN must be set to a non-default secret whenever INSPECTOR_URL is configured in production/multi-user mode.",
      );
    }
  }

  if (issues.length > 0) {
    throw new EnvValidationError(issues);
  }
}
