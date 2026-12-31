import {
  MAX_ARTIFACT_ASSET_BYTES,
  MAX_ARTIFACT_ASSETS_TOTAL_BYTES,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
} from "@arti/shared";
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

const envOptionalString = () => z.preprocess(emptyToUndefined, z.string().min(1).optional());

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const AUTH_MODES = ["local", "multi-user"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export const apiConfigSchema = z.object({
  apiPort: envInt(4000, 65535),
  databaseUrl: envString("pglite://./data/pgdata"),
  storageDriver: z.preprocess(emptyToUndefined, z.enum(["local", "s3"]).default("local")),
  storageLocalDir: envString("./data/blobs"),
  maxArtifactBytes: envInt(5_242_880),
  maxArtifactAssetBytes: envInt(MAX_ARTIFACT_ASSET_BYTES, MAX_ARTIFACT_ASSET_BYTES),
  maxArtifactAssetsTotalBytes: envInt(
    MAX_ARTIFACT_ASSETS_TOTAL_BYTES,
    MAX_ARTIFACT_ASSETS_TOTAL_BYTES,
  ),
  maxBoardAttachmentBytes: envInt(MAX_BOARD_ATTACHMENT_BYTES),
  maxBoardAttachmentsPerCard: envInt(MAX_BOARD_ATTACHMENTS_PER_CARD),
  maxBoardCardAttachmentsTotalBytes: envInt(MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES),
  enableApiDocs: envBoolean(true),
  corsOrigin: envString("*"),
  authMode: z.preprocess(emptyToUndefined, z.enum(AUTH_MODES).default("local")),
  artiApiKey: envOptionalString(),
  allowRegistration: envBoolean(true),
  jwtSecret: envString("arti-dev-jwt-secret-change-in-production-32bytes"),
  apiOrigin: envString("http://localhost:4000"),
  previewOrigin: envString("http://localhost:4001"),
  previewIsolation: envBoolean(false),
  sitesOrigin: envOptionalString(),
  mcpOrigin: envString("http://localhost:4002"),
  webOrigin: envString("http://localhost:5173"),
  inspectorUrl: envOptionalString(),
  inspectorPreviewOrigin: envOptionalString(),
  inspectorInternalToken: envString("arti-dev-inspector-token"),
  nodeEnv: envString("development"),
  logLevel: z.preprocess(emptyToUndefined, z.enum(LOG_LEVELS).default("info")),
});

export type ApiConfig = z.infer<typeof apiConfigSchema>;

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

export function parseApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  return apiConfigSchema.parse({
    apiPort: env.API_PORT,
    databaseUrl: env.DATABASE_URL,
    storageDriver: env.STORAGE_DRIVER,
    storageLocalDir: env.STORAGE_LOCAL_DIR,
    maxArtifactBytes: env.MAX_ARTIFACT_BYTES,
    maxArtifactAssetBytes: env.MAX_ARTIFACT_ASSET_BYTES,
    maxArtifactAssetsTotalBytes: env.MAX_ARTIFACT_ASSETS_TOTAL_BYTES,
    maxBoardAttachmentBytes: env.MAX_BOARD_ATTACHMENT_BYTES,
    maxBoardAttachmentsPerCard: env.MAX_BOARD_ATTACHMENTS_PER_CARD,
    maxBoardCardAttachmentsTotalBytes: env.MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
    enableApiDocs: env.ENABLE_API_DOCS,
    corsOrigin: env.CORS_ORIGIN,
    authMode: env.AUTH_MODE,
    artiApiKey: env.ARTI_API_KEY,
    allowRegistration: env.ALLOW_REGISTRATION,
    jwtSecret: env.JWT_SECRET,
    apiOrigin: originFromPort(env.API_ORIGIN, env.API_PORT),
    previewOrigin: originFromPort(env.PREVIEW_ORIGIN, env.PREVIEW_PORT),
    previewIsolation: env.PREVIEW_ISOLATION,
    sitesOrigin: env.SITES_ORIGIN,
    mcpOrigin: originFromPort(env.MCP_ORIGIN, env.MCP_PORT),
    webOrigin: originFromPort(env.WEB_ORIGIN, env.WEB_PORT),
    inspectorUrl: env.INSPECTOR_URL,
    inspectorPreviewOrigin: env.INSPECTOR_PREVIEW_ORIGIN,
    inspectorInternalToken: env.INSPECTOR_INTERNAL_TOKEN,
    nodeEnv: env.NODE_ENV,
    logLevel: env.LOG_LEVEL,
  });
}
