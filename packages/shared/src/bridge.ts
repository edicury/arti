import { z } from "zod";
import { isoTimestampSchema } from "./domain.js";
import { artifactIdSchema } from "./ids.js";
import { vfsPathSchema } from "./vfs.js";

export const BRIDGE_PROTOCOL_VERSION = "arti.bridge.v1" as const;

export const bridgeProtocolSchema = z.literal(BRIDGE_PROTOCOL_VERSION);

export const BRIDGE_CONSOLE_LEVELS = ["log", "info", "warn", "error"] as const;
export const bridgeConsoleLevelSchema = z.enum(BRIDGE_CONSOLE_LEVELS);
export type BridgeConsoleLevel = z.infer<typeof bridgeConsoleLevelSchema>;

export const BRIDGE_EXPORT_FORMATS = ["svg", "png", "html", "pdf"] as const;
export const bridgeExportFormatSchema = z.enum(BRIDGE_EXPORT_FORMATS);
export type BridgeExportFormat = z.infer<typeof bridgeExportFormatSchema>;

export const BRIDGE_THEMES = ["light", "dark"] as const;
export const bridgeThemeSchema = z.enum(BRIDGE_THEMES);
export type BridgeTheme = z.infer<typeof bridgeThemeSchema>;

export const BRIDGE_HOST_MODES = ["studio", "share", "embed"] as const;
export const bridgeHostModeSchema = z.enum(BRIDGE_HOST_MODES);
export type BridgeHostMode = z.infer<typeof bridgeHostModeSchema>;

export const BRIDGE_SAVE_ERROR_CODES = [
  "CONFLICT",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "NETWORK_ERROR",
] as const;
export const bridgeSaveErrorCodeSchema = z.enum(BRIDGE_SAVE_ERROR_CODES);
export type BridgeSaveErrorCode = z.infer<typeof bridgeSaveErrorCodeSchema>;

export const MAX_BRIDGE_SAVE_FILE_BYTES = 2 * 1024 * 1024;

export const previewReadyMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:ready"),
  artifactId: z.string().min(1),
  versionNumber: z.number().int().positive(),
});

export const previewResizeMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:resize"),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});

export const previewErrorMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:error"),
  message: z.string().min(1),
  stack: z.string().optional(),
  source: z.string().optional(),
});

export const previewConsoleMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:console"),
  level: bridgeConsoleLevelSchema,
  args: z.array(z.string()),
});

export const previewExportResultMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:export-result"),
  format: bridgeExportFormatSchema,
  dataUrl: z.string().optional(),
  text: z.string().optional(),
  error: z.string().optional(),
});

export const previewSaveFileMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:save-file"),
  requestId: z.string().min(1),
  path: vfsPathSchema,
  content: z
    .string()
    .max(MAX_BRIDGE_SAVE_FILE_BYTES)
    .refine((value) => new TextEncoder().encode(value).byteLength <= MAX_BRIDGE_SAVE_FILE_BYTES, {
      message: `File content exceeds maximum size of ${MAX_BRIDGE_SAVE_FILE_BYTES} bytes`,
    }),
  changeSummary: z.string().max(500).optional(),
  baseVersion: z.number().int().positive().optional(),
});

export type PreviewSaveFileMessage = z.infer<typeof previewSaveFileMessageSchema>;

export const previewRequestForkMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:request-fork"),
});

export type PreviewRequestForkMessage = z.infer<typeof previewRequestForkMessageSchema>;

export const previewToHostMessageSchema = z.discriminatedUnion("type", [
  previewReadyMessageSchema,
  previewResizeMessageSchema,
  previewErrorMessageSchema,
  previewConsoleMessageSchema,
  previewExportResultMessageSchema,
  previewSaveFileMessageSchema,
  previewRequestForkMessageSchema,
]);

export type PreviewToHostMessage = z.infer<typeof previewToHostMessageSchema>;

export const hostSetThemeMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:set-theme"),
  theme: bridgeThemeSchema,
});

export const hostRequestExportMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:request-export"),
  format: bridgeExportFormatSchema,
});

export const hostReloadMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:reload"),
});

export const hostPreviewHotSwapMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:preview:hot-swap"),
  ephemeralBundleUrl: z.string().min(1),
  compileSeq: z.number().int().min(1),
});

export type HostPreviewHotSwapMessage = z.infer<typeof hostPreviewHotSwapMessageSchema>;

export const hostCapabilitiesMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:host-capabilities"),
  mode: bridgeHostModeSchema,
  canSave: z.boolean(),
  canFork: z.boolean(),
  versionNumber: z.number().int().positive(),
});

export type HostCapabilitiesMessage = z.infer<typeof hostCapabilitiesMessageSchema>;

export const hostSaveResultMessageSchema = z.object({
  protocol: bridgeProtocolSchema,
  type: z.literal("arti:save-result"),
  requestId: z.string().min(1),
  ok: z.boolean(),
  versionNumber: z.number().int().positive().optional(),
  error: z.string().optional(),
  code: bridgeSaveErrorCodeSchema.optional(),
});

export type HostSaveResultMessage = z.infer<typeof hostSaveResultMessageSchema>;

export const hostToPreviewMessageSchema = z.discriminatedUnion("type", [
  hostSetThemeMessageSchema,
  hostRequestExportMessageSchema,
  hostReloadMessageSchema,
  hostPreviewHotSwapMessageSchema,
  hostCapabilitiesMessageSchema,
  hostSaveResultMessageSchema,
]);

export type HostToPreviewMessage = z.infer<typeof hostToPreviewMessageSchema>;

export const previewTokenRequestSchema = z.object({
  version: z.union([z.number().int().positive(), z.string().min(1)]).optional(),
});

export type PreviewTokenRequest = z.infer<typeof previewTokenRequestSchema>;

export const previewTokenResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: isoTimestampSchema,
  previewUrl: z.string().url(),
  artifactId: artifactIdSchema,
  versionNumber: z.number().int().positive(),
});

export type PreviewTokenResponse = z.infer<typeof previewTokenResponseSchema>;

export function parsePreviewToHostMessage(data: unknown): PreviewToHostMessage | null {
  const result = previewToHostMessageSchema.safeParse(data);
  return result.success ? result.data : null;
}

export function parseHostToPreviewMessage(data: unknown): HostToPreviewMessage | null {
  const result = hostToPreviewMessageSchema.safeParse(data);
  return result.success ? result.data : null;
}

const WILDCARD_ORIGIN_RE = /^(https?):\/\/\*\.([a-z0-9.-]+)(?::(\d+))?$/i;

function parseHttpOrigin(raw: string): URL | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === "null" || trimmed === "*") {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  return parsed;
}

/**
 * Verifies that `origin` (e.g. `MessageEvent.origin`) matches one of the configured
 * `allowedOrigins`. Rejects `"null"`, `"*"`, non-HTTP(S) schemes, and origins with paths/queries.
 * Supports exact origins (e.g. `http://localhost:4001`) and wildcard subdomain patterns
 * (e.g. `https://*.arti-usercontent.com`).
 */
export function isAllowedOrigin(origin: string, allowedOrigins: readonly string[]): boolean {
  if (origin.length === 0 || origin === "null" || origin === "*") {
    return false;
  }

  const parsedOrigin = parseHttpOrigin(origin);
  if (parsedOrigin === null || parsedOrigin.origin !== origin) {
    return false;
  }

  for (const rawAllowed of allowedOrigins) {
    const allowed = rawAllowed.trim().replace(/\/+$/, "");
    if (allowed.length === 0 || allowed === "*" || allowed === "null") {
      continue;
    }

    const wildcardMatch = WILDCARD_ORIGIN_RE.exec(allowed);
    if (wildcardMatch !== null) {
      const scheme = `${(wildcardMatch[1] ?? "").toLowerCase()}:`;
      const baseHost = (wildcardMatch[2] ?? "").toLowerCase();
      const port = wildcardMatch[3] ?? "";

      if (
        parsedOrigin.protocol === scheme &&
        parsedOrigin.port === port &&
        baseHost.length > 0 &&
        parsedOrigin.hostname.toLowerCase().endsWith(`.${baseHost}`) &&
        parsedOrigin.hostname.length > baseHost.length + 1
      ) {
        return true;
      }
      continue;
    }

    const parsedAllowed = parseHttpOrigin(allowed);
    if (parsedAllowed !== null && parsedAllowed.origin === parsedOrigin.origin) {
      return true;
    }
  }

  return false;
}
