import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === "string" && value.trim().length === 0) {
    return undefined;
  }
  return value;
};

const stripTrailingSlash = (value: string): string => value.replace(/\/+$/, "");

const envInt = (defaultValue: number, max?: number) => {
  let numSchema = z.coerce.number().int().positive();
  if (max !== undefined) {
    numSchema = numSchema.max(max);
  }
  return z.preprocess(emptyToUndefined, numSchema.default(defaultValue));
};

const envOrigin = (defaultValue: string) =>
  z.preprocess(
    emptyToUndefined,
    z.string().url().default(defaultValue).transform(stripTrailingSlash),
  );

const envOptionalOrigin = () =>
  z.preprocess(
    emptyToUndefined,
    z
      .string()
      .url()
      .optional()
      .transform((value) => (value !== undefined ? stripTrailingSlash(value) : undefined)),
  );

const envOptionalString = () => z.preprocess(emptyToUndefined, z.string().min(1).optional());

const envAllowedOrigins = () =>
  z.preprocess((value: unknown) => {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (Array.isArray(value)) {
      const normalized = value
        .filter((item): item is string => typeof item === "string")
        .map((item) => stripTrailingSlash(item.trim()))
        .filter((item) => item.length > 0);
      return normalized.length > 0 ? normalized : undefined;
    }
    if (typeof value === "string") {
      const normalized = value
        .split(",")
        .map((item) => stripTrailingSlash(item.trim()))
        .filter((item) => item.length > 0);
      return normalized.length > 0 ? normalized : undefined;
    }
    return value;
  }, z.array(z.string().url()).optional());

export const AUTH_MODES = ["local", "multi-user"] as const;
export type McpAuthMode = (typeof AUTH_MODES)[number];

export const mcpConfigSchema = z.object({
  mcpPort: envInt(4002, 65535),
  mcpOrigin: envOptionalOrigin(),
  apiOrigin: envOrigin("http://localhost:4000"),
  webOrigin: envOrigin("http://localhost:5173"),
  previewOrigin: envOrigin("http://localhost:4001"),
  authMode: z.preprocess(emptyToUndefined, z.enum(AUTH_MODES).default("local")),
  artiApiKey: envOptionalString(),
  inspectorUrl: envOptionalOrigin(),
  allowedOrigins: envAllowedOrigins(),
});

export type McpConfig = z.infer<typeof mcpConfigSchema>;

export function resolveMcpOrigin(config: McpConfig): string {
  return config.mcpOrigin ?? `http://localhost:${config.mcpPort}`;
}

const nonEmpty = (value: string | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const originFromPort = (
  origin: string | undefined,
  port: string | undefined,
): string | undefined => {
  const explicit = nonEmpty(origin);
  if (explicit !== undefined) {
    return explicit;
  }
  const explicitPort = nonEmpty(port);
  return explicitPort !== undefined ? `http://localhost:${explicitPort}` : undefined;
};

export function parseMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  return mcpConfigSchema.parse({
    mcpPort: env.MCP_PORT,
    mcpOrigin: env.MCP_ORIGIN,
    apiOrigin: originFromPort(env.API_ORIGIN ?? env.ARTI_API_URL, env.API_PORT),
    webOrigin: originFromPort(env.WEB_ORIGIN, env.WEB_PORT),
    previewOrigin: originFromPort(env.PREVIEW_ORIGIN, env.PREVIEW_PORT),
    authMode: env.AUTH_MODE,
    artiApiKey: env.ARTI_API_KEY,
    inspectorUrl: env.INSPECTOR_URL,
    allowedOrigins: env.MCP_ALLOWED_ORIGINS ?? env.ALLOWED_ORIGINS,
  });
}
