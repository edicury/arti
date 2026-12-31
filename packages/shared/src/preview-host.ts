import { z } from "zod";
import { artifactSchema } from "./domain.js";
import { artifactIdSchema, ID_PREFIXES } from "./ids.js";

/**
 * With PREVIEW_ISOLATION on, every artifact renders on its own origin, a subdomain of
 * PREVIEW_ORIGIN named after its ID: https://<ulid>.preview.example.com.
 *
 * With SITES_ORIGIN set as well, a published artifact can have a readable address,
 * https://<name>-<workspace alias>.example.com. That host serves a page by Arti that frames the
 * artifact's ID origin. Artifact code never runs on the name itself, because another artifact may
 * take the name over later and must not inherit stored data.
 */
export type PreviewHost =
  | { readonly kind: "base" }
  | { readonly kind: "artifact"; readonly artifactId: string }
  | { readonly kind: "site"; readonly label: string }
  /** A subdomain that belongs to nothing; it must not serve anything. */
  | { readonly kind: "unknown" }
  /** Not a preview host at all, such as an internal service name. */
  | { readonly kind: "other" };

const MAX_DNS_LABEL_LENGTH = 63;
const ARTIFACT_ID_PREFIX = `${ID_PREFIXES.artifact}_`;

/** No hyphens, so that the last hyphen of a label always separates name and alias. */
export const workspaceAliasSchema = z
  .string()
  .regex(/^[a-z0-9]{2,30}$/, "Alias must be 2-30 lowercase letters or digits, without hyphens");

export const siteNameSchema = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/,
    "Site name must be 1-32 lowercase letters, digits, or hyphens, and not start or end with one",
  );

export const workspaceResponseSchema = z.object({
  id: z.string(),
  alias: workspaceAliasSchema.nullable(),
  /** Host that site addresses end in, or null when sites are disabled. */
  sitesHost: z.string().nullable(),
});

export type WorkspaceResponse = z.infer<typeof workspaceResponseSchema>;

export const updateWorkspaceRequestSchema = z.object({ alias: workspaceAliasSchema });

export const sitePasswordSchema = z.string().min(8).max(128);

/** What a site address may show the caller. A locked site reveals nothing about its artifact. */
export const publicSiteResponseSchema = z.discriminatedUnion("access", [
  z.object({
    access: z.literal("open"),
    artifactId: artifactIdSchema,
    slug: z.string(),
    title: artifactSchema.shape.title,
  }),
  z.object({ access: z.literal("locked"), hasPassword: z.boolean() }),
  z.object({
    access: z.literal("granted"),
    title: artifactSchema.shape.title,
    /** Short-lived private preview URL on the artifact's own origin. */
    previewUrl: z.string().url(),
  }),
]);

/** Carries the token from unlockSiteResponseSchema when resolving a site. */
export const SITE_ACCESS_HEADER = "X-Site-Access";

export const unlockSiteRequestSchema = z.object({ password: z.string().min(1).max(128) });

export const unlockSiteResponseSchema = z.object({
  accessToken: z.string().min(1),
  maxAgeSeconds: z.number().int().positive(),
});

export type UnlockSiteResponse = z.infer<typeof unlockSiteResponseSchema>;

export type PublicSiteResponse = z.infer<typeof publicSiteResponseSchema>;

function subdomainOrigin(origin: string, label: string): string {
  const base = new URL(origin);
  return `${base.protocol}//${label}.${base.host}`;
}

function artifactIdForLabel(label: string): string | null {
  const artifactId = `${ARTIFACT_ID_PREFIX}${label}`;
  return artifactIdSchema.safeParse(artifactId).success ? artifactId : null;
}

/** Origin an artifact renders on, or null for an ID that cannot be a lowercase host name. */
export function artifactPreviewOrigin(previewOrigin: string, artifactId: string): string | null {
  const label = artifactId.slice(ARTIFACT_ID_PREFIX.length);
  return label === label.toLowerCase() && artifactIdForLabel(label) === artifactId
    ? subdomainOrigin(previewOrigin, label)
    : null;
}

export function siteUrl(sitesOrigin: string, name: string, alias: string): string {
  return subdomainOrigin(sitesOrigin, `${name}-${alias}`);
}

export function parseSiteLabel(
  label: string,
): { readonly name: string; readonly alias: string } | null {
  const split = label.lastIndexOf("-");
  const name = label.slice(0, Math.max(split, 0));
  const alias = label.slice(split + 1);
  return split > 0 &&
    label.length <= MAX_DNS_LABEL_LENGTH &&
    siteNameSchema.safeParse(name).success &&
    workspaceAliasSchema.safeParse(alias).success
    ? { name, alias }
    : null;
}

function subdomainLabel(host: string, origin: string): string | null {
  const suffix = `.${new URL(origin).host}`;
  return host.endsWith(suffix) ? host.slice(0, -suffix.length) : null;
}

export function parsePreviewHost(
  origins: { readonly previewOrigin: string; readonly sitesOrigin?: string | undefined },
  hostHeader: string,
): PreviewHost {
  const host = hostHeader.trim().toLowerCase();
  if (host === new URL(origins.previewOrigin).host) {
    return { kind: "base" };
  }
  // PREVIEW_ORIGIN is usually below SITES_ORIGIN, so it has to be tried first.
  const artifactLabel = subdomainLabel(host, origins.previewOrigin);
  if (artifactLabel !== null) {
    const artifactId = artifactIdForLabel(artifactLabel);
    return artifactId === null ? { kind: "unknown" } : { kind: "artifact", artifactId };
  }
  if (origins.sitesOrigin === undefined) {
    return { kind: "other" };
  }
  const label = subdomainLabel(host, origins.sitesOrigin);
  if (label === null) {
    return { kind: "other" };
  }
  return parseSiteLabel(label) === null ? { kind: "unknown" } : { kind: "site", label };
}

const OPAQUE_PARAM = "opaque";

export function isOpaquePreviewUrl(url: URL): boolean {
  return url.searchParams.get(OPAQUE_PARAM) === "1";
}

/**
 * Moves an isolated preview URL back to the shared origin, for hosts that must name every framed
 * origin in advance. The preview server forces such pages into an opaque origin.
 */
export function toOpaquePreviewUrl(previewUrl: string, previewOrigin: string): string {
  const url = new URL(previewUrl);
  const base = new URL(previewOrigin);
  if (subdomainLabel(url.host, previewOrigin) === null) {
    return previewUrl;
  }
  url.host = base.host;
  url.searchParams.set(OPAQUE_PARAM, "1");
  return url.toString();
}
