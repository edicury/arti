import { z } from "zod";
import { sha256HexSchema } from "./hash.js";
import { artifactIdSchema, shareLinkIdSchema, versionIdSchema, workspaceIdSchema } from "./ids.js";
import { artifactMimeTypeSchema } from "./mime.js";
import { vfsPathSchema } from "./vfs.js";

export const VISIBILITIES = ["private", "unlisted", "public"] as const;

export type Visibility = (typeof VISIBILITIES)[number];

export const visibilitySchema = z.enum(VISIBILITIES);

export const isoTimestampSchema = z.string().datetime({ offset: true });

export const workspaceSchema = z.object({
  id: workspaceIdSchema,
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Workspace slug must be lowercase kebab-case"),
  name: z.string().min(1).max(120),
  ownerId: z.string().min(1).nullable(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

export type Workspace = z.infer<typeof workspaceSchema>;

export const artifactMetadataSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).nullable(),
  mimeType: artifactMimeTypeSchema,
  entrypoint: vfsPathSchema,
  visibility: visibilitySchema,
  tags: z.array(z.string().min(1).max(48)).max(32),
});

export type ArtifactMetadata = z.infer<typeof artifactMetadataSchema>;

export const artifactSchema = artifactMetadataSchema.extend({
  id: artifactIdSchema,
  workspaceId: workspaceIdSchema,
  ownerId: z.string().min(1).nullable(),
  latestVersionNumber: z.number().int().nonnegative(),
  latestVersionId: versionIdSchema.nullable(),
  slug: z.string().nullable().default(null),
  publishedVersionId: z.string().nullable().default(null),
  forkCount: z.number().int().min(0).default(0),
  forkedFromArtifactId: artifactIdSchema.nullable(),
  forkedFromVersionId: versionIdSchema.nullable(),
  deletedAt: isoTimestampSchema.nullable(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

export type Artifact = z.infer<typeof artifactSchema>;

export const artifactVersionSchema = z.object({
  id: versionIdSchema,
  artifactId: artifactIdSchema,
  versionNumber: z.number().int().positive(),
  parentVersionId: versionIdSchema.nullable(),
  treeHash: sha256HexSchema,
  changeSummary: z.string().max(500).nullable(),
  totalBytes: z.number().int().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  createdBy: z.string().min(1).nullable(),
  createdAt: isoTimestampSchema,
});

export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;

export const artifactFileSchema = z.object({
  versionId: versionIdSchema,
  path: vfsPathSchema,
  blobSha256: sha256HexSchema,
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string().min(1).max(128),
});

export type ArtifactFile = z.infer<typeof artifactFileSchema>;

export const shareLinkSchema = z.object({
  id: shareLinkIdSchema,
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "Share link slug must be URL-safe"),
  artifactId: artifactIdSchema,
  pinnedVersionId: versionIdSchema.nullable(),
  expiresAt: isoTimestampSchema.nullable(),
  revokedAt: isoTimestampSchema.nullable(),
  createdAt: isoTimestampSchema,
});

export type ShareLink = z.infer<typeof shareLinkSchema>;

export const blobMetaSchema = z.object({
  sha256: sha256HexSchema,
  sizeBytes: z.number().int().nonnegative(),
  contentType: z.string().min(1).max(128).nullable(),
  createdAt: isoTimestampSchema,
});

export type BlobMeta = z.infer<typeof blobMetaSchema>;

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export function createCursorPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().min(1).nullable(),
    hasMore: z.boolean(),
  });
}
