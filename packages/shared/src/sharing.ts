import { z } from "zod";
import { versionRefSchema } from "./api/versions.js";
import {
  artifactFileSchema,
  artifactSchema,
  artifactVersionSchema,
  isoTimestampSchema,
  visibilitySchema,
} from "./domain.js";
import { siteNameSchema, sitePasswordSchema } from "./preview-host.js";

export const RESERVED_SLUGS = [
  "api",
  "embed",
  "login",
  "register",
  "settings",
  "new",
  "oauth",
  "health",
  "docs",
] as const;

export type ReservedSlug = (typeof RESERVED_SLUGS)[number];

const RESERVED_SLUG_SET: ReadonlySet<string> = new Set(RESERVED_SLUGS);

export const CUSTOM_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,63}$/;

export const customSlugSchema = z
  .string()
  .regex(
    CUSTOM_SLUG_REGEX,
    "Slug must be 3-64 lowercase alphanumeric characters or hyphens, starting with a letter or digit",
  )
  .refine((value) => !RESERVED_SLUG_SET.has(value), {
    message: "Slug is reserved and cannot be used",
  });

export const publishArtifactRequestSchema = z.object({
  /** "private" publishes to the site address only, behind sitePassword. */
  visibility: z.enum(["public", "unlisted", "private"]).default("public"),
  version: versionRefSchema.optional(),
  slug: customSlugSchema.optional(),
  /** Readable site address within the workspace; null removes it. */
  siteName: siteNameSchema.nullable().optional(),
  /** Password for a private site. Omit to keep the current one. */
  sitePassword: sitePasswordSchema.optional(),
});

export type PublishArtifactRequest = z.infer<typeof publishArtifactRequestSchema>;
export type PublishArtifactRequestInput = z.input<typeof publishArtifactRequestSchema>;

export const publishArtifactResponseSchema = z.object({
  artifact: artifactSchema,
  publishedVersionId: z.string(),
  slug: z.string(),
  publicUrl: z.string(),
  embedUrl: z.string(),
  /** Readable address, when the artifact has a site name and sites are enabled. */
  siteUrl: z.string().optional(),
});

export type PublishArtifactResponse = z.infer<typeof publishArtifactResponseSchema>;

export const updateVisibilityRequestSchema = z.object({
  visibility: visibilitySchema,
});

export type UpdateVisibilityRequest = z.infer<typeof updateVisibilityRequestSchema>;

export const lineageParentSchema = z.object({
  artifactId: z.string(),
  versionId: z.string().nullable(),
  available: z.boolean(),
  title: z.string().nullable(),
  slug: z.string().nullable(),
});

export type LineageParent = z.infer<typeof lineageParentSchema>;

export const lineageForkSummarySchema = z.object({
  artifactId: z.string(),
  title: z.string(),
  slug: z.string().nullable(),
  createdAt: isoTimestampSchema,
});

export type LineageForkSummary = z.infer<typeof lineageForkSummarySchema>;

export const artifactLineageResponseSchema = z.object({
  artifactId: z.string(),
  forkCount: z.number().int(),
  parent: lineageParentSchema.nullable(),
  publicForks: z.array(lineageForkSummarySchema),
});

export type ArtifactLineageResponse = z.infer<typeof artifactLineageResponseSchema>;

export const publicArtifactResponseSchema = z.object({
  artifact: artifactSchema,
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
  visibility: z.enum(["public", "unlisted"]),
});

export type PublicArtifactResponse = z.infer<typeof publicArtifactResponseSchema>;
