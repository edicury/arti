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

const envBoolean = (defaultValue: boolean) =>
  z.preprocess((value: unknown) => {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (typeof value === "boolean") {
      return value;
    }
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized.length === 0) {
        return undefined;
      }
      if (normalized === "true" || normalized === "1" || normalized === "yes") {
        return true;
      }
      if (normalized === "false" || normalized === "0" || normalized === "no") {
        return false;
      }
    }
    return value;
  }, z.boolean().default(defaultValue));

const envString = (defaultValue: string) =>
  z.preprocess(emptyToUndefined, z.string().min(1).default(defaultValue));

export const previewConfigSchema = z.object({
  previewPort: envInt(4001, 65535),
  apiOrigin: envString("http://localhost:4000"),
  webOrigin: envString("http://localhost:5173"),
  jwtSecret: envString("arti-dev-jwt-secret-change-in-production-32bytes"),
  allowPublicEmbeds: envBoolean(true),
  embedFrameAncestors: envString("*"),
});

export type PreviewConfig = z.infer<typeof previewConfigSchema>;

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

export function parsePreviewConfig(env: NodeJS.ProcessEnv = process.env): PreviewConfig {
  return previewConfigSchema.parse({
    previewPort: env.PREVIEW_PORT,
    apiOrigin: originFromPort(env.API_ORIGIN, env.API_PORT),
    webOrigin: originFromPort(env.WEB_ORIGIN, env.WEB_PORT),
    jwtSecret: env.JWT_SECRET,
    allowPublicEmbeds: env.ALLOW_PUBLIC_EMBEDS,
    embedFrameAncestors: env.EMBED_FRAME_ANCESTORS,
  });
}
