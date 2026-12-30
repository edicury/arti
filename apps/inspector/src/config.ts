import { z } from "zod";

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === "string" && value.trim().length === 0) {
    return undefined;
  }
  return value;
};

const envInt = (defaultValue: number, max?: number) => {
  let numSchema = z.coerce.number().int().positive();
  if (max !== undefined) {
    numSchema = numSchema.max(max);
  }
  return z.preprocess(emptyToUndefined, numSchema.default(defaultValue));
};

const envNonNegativeInt = (defaultValue: number, max?: number) => {
  let numSchema = z.coerce.number().int().nonnegative();
  if (max !== undefined) {
    numSchema = numSchema.max(max);
  }
  return z.preprocess(emptyToUndefined, numSchema.default(defaultValue));
};

const envString = (defaultValue: string) =>
  z.preprocess(emptyToUndefined, z.string().min(1).default(defaultValue));

const envUrl = (defaultValue: string) =>
  z.preprocess(emptyToUndefined, z.string().url().default(defaultValue));

export const DEFAULT_ALLOWED_CDN_ORIGINS = ["https://esm.sh", "https://cdn.jsdelivr.net"] as const;

function parseAllowedCdnOrigins(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return [...DEFAULT_ALLOWED_CDN_ORIGINS];
  }
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === "none") {
    return [];
  }
  return trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export const inspectorConfigSchema = z.object({
  inspectorPort: envInt(4003, 65535),
  previewOrigin: envUrl("http://localhost:4001"),
  allowedCdnOrigins: z.preprocess(parseAllowedCdnOrigins, z.array(z.string().min(1))),
  concurrency: envInt(2, 32),
  timeoutMs: envInt(15_000, 120_000),
  idleCloseMs: envNonNegativeInt(300_000, 3_600_000),
  internalToken: envString("arti-dev-inspector-token"),
  maxConsoleEntries: envInt(100, 1_000),
  maxScreenshotBytes: envInt(2_097_152, 10_485_760),
});

export type InspectorConfig = z.infer<typeof inspectorConfigSchema>;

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

export function parseInspectorConfig(env: NodeJS.ProcessEnv = process.env): InspectorConfig {
  return inspectorConfigSchema.parse({
    inspectorPort: env.INSPECTOR_PORT,
    previewOrigin: originFromPort(env.PREVIEW_ORIGIN, env.PREVIEW_PORT),
    allowedCdnOrigins: env.INSPECTOR_ALLOWED_CDN_ORIGINS,
    concurrency: env.INSPECTOR_CONCURRENCY,
    timeoutMs: env.INSPECTOR_TIMEOUT_MS,
    idleCloseMs: env.INSPECTOR_IDLE_CLOSE_MS,
    internalToken: env.INSPECTOR_INTERNAL_TOKEN,
    maxConsoleEntries: env.INSPECTOR_MAX_CONSOLE_ENTRIES,
    maxScreenshotBytes: env.INSPECTOR_MAX_SCREENSHOT_BYTES,
  });
}
