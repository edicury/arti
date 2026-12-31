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

const SCOPED_SUBDOMAIN_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function validatePreviewFrameAncestorOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("PREVIEW_FRAME_ANCESTORS entries must be non-empty origins");
  }
  if (trimmed.includes("?") || trimmed.includes("#")) {
    throw new Error(
      `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": query strings and fragments are not allowed`,
    );
  }

  // Allow narrowly-scoped HTTPS subdomain wildcards (e.g. https://*.web-sandbox.oaiusercontent.com)
  // for MCP hosts with ephemeral/derived sandbox subdomains, while strictly rejecting bare *,
  // scheme-only wildcards, single-label TLDs (https://*.com), http:// wildcards, paths, or extra *.
  if (trimmed.includes("*")) {
    if (!trimmed.toLowerCase().startsWith("https://*.")) {
      throw new Error(
        `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": only narrowly-scoped https://*.<domain> wildcards are allowed`,
      );
    }
    const baseDomain = trimmed.slice("https://*.".length);
    if (
      baseDomain.includes("*") ||
      baseDomain.includes("/") ||
      baseDomain.includes("@") ||
      baseDomain.includes(":") ||
      !SCOPED_SUBDOMAIN_HOST_RE.test(baseDomain)
    ) {
      throw new Error(
        `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": wildcard must target a valid multi-label domain without path, port, or credentials`,
      );
    }
    return `https://*.${baseDomain.toLowerCase()}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": must be a valid http(s) origin`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": only http: and https: origins are allowed`,
    );
  }

  if (parsed.origin === "null" || parsed.hostname.length === 0) {
    throw new Error(`Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": must have a valid host`);
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error(
      `Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": credentials are not allowed`,
    );
  }

  const afterScheme = trimmed.slice(parsed.protocol.length + 2);
  if (parsed.pathname !== "/" || afterScheme.includes("/")) {
    throw new Error(`Invalid PREVIEW_FRAME_ANCESTORS origin "${trimmed}": paths are not allowed`);
  }

  return parsed.origin;
}

const previewFrameAncestorsSchema = z.preprocess(
  (value: unknown) => {
    if (value === undefined || value === null) {
      return [];
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        return [];
      }
      return trimmed.split(/[\s,]+/).filter((entry) => entry.length > 0);
    }
    return value;
  },
  z
    .array(z.string())
    .transform((entries, ctx) => {
      const normalized: string[] = [];
      const seen = new Set<string>();
      for (const entry of entries) {
        try {
          const origin = validatePreviewFrameAncestorOrigin(entry);
          if (!seen.has(origin)) {
            seen.add(origin);
            normalized.push(origin);
          }
        } catch (err) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : `Invalid origin "${entry}"`,
          });
        }
      }
      return normalized;
    })
    .default([]),
);

export const previewConfigSchema = z.object({
  previewPort: envInt(4001, 65535),
  apiOrigin: envString("http://localhost:4000"),
  webOrigin: envString("http://localhost:5173"),
  previewOrigin: envString("http://localhost:4001"),
  /** Render every artifact on its own subdomain of previewOrigin. */
  previewIsolation: envBoolean(false),
  /** Parent origin of readable site addresses, e.g. https://example.com for <site>.example.com. */
  sitesOrigin: z.string().url().optional(),
  jwtSecret: envString("arti-dev-jwt-secret-change-in-production-32bytes"),
  allowPublicEmbeds: envBoolean(true),
  embedFrameAncestors: envString("*"),
  previewFrameAncestors: previewFrameAncestorsSchema,
});

export type PreviewConfig = z.infer<typeof previewConfigSchema>;

export function buildPrivateFrameAncestors(
  config: Pick<PreviewConfig, "webOrigin" | "previewFrameAncestors">,
): readonly string[] {
  let normalizedWebOrigin = config.webOrigin.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(normalizedWebOrigin);
    if (parsed.origin !== "null") {
      normalizedWebOrigin = parsed.origin;
    }
  } catch {
    // Keep trimmed fallback if webOrigin is non-standard in tests.
  }

  const seen = new Set<string>([normalizedWebOrigin]);
  const result: string[] = [normalizedWebOrigin];
  for (const origin of config.previewFrameAncestors) {
    if (!seen.has(origin)) {
      seen.add(origin);
      result.push(origin);
    }
  }
  return result;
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

export function parsePreviewConfig(env: NodeJS.ProcessEnv = process.env): PreviewConfig {
  return previewConfigSchema.parse({
    previewPort: env.PREVIEW_PORT,
    apiOrigin: originFromPort(env.API_ORIGIN, env.API_PORT),
    webOrigin: originFromPort(env.WEB_ORIGIN, env.WEB_PORT),
    previewOrigin: originFromPort(env.PREVIEW_ORIGIN, env.PREVIEW_PORT),
    previewIsolation: env.PREVIEW_ISOLATION,
    sitesOrigin: nonEmpty(env.SITES_ORIGIN),
    jwtSecret: env.JWT_SECRET,
    allowPublicEmbeds: env.ALLOW_PUBLIC_EMBEDS,
    embedFrameAncestors: env.EMBED_FRAME_ANCESTORS,
    previewFrameAncestors: env.PREVIEW_FRAME_ANCESTORS,
  });
}
