import { z } from "zod";
import { artifactFileSchema, artifactVersionSchema, isoTimestampSchema } from "./domain.js";
import { artifactIdSchema } from "./ids.js";
import { vfsPathSchema } from "./vfs.js";

const MIB = 1024 * 1024;

/** Largest single binary asset. */
export const MAX_ARTIFACT_ASSET_BYTES = 10 * MIB;
/** Largest sum of asset bytes accepted by one upload request. */
export const MAX_ARTIFACT_ASSET_UPLOAD_BYTES = 25 * MIB;
/** Largest sum of asset bytes in one version (separate from MAX_ARTIFACT_BYTES, which covers text). */
export const MAX_ARTIFACT_ASSETS_TOTAL_BYTES = 50 * MIB;
export const MAX_ARTIFACT_ASSETS_PER_UPLOAD = 20;

export const MAX_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS = 300;
export const DEFAULT_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS = 120;

/**
 * Raster images only. SVG is text and goes through the normal `files` API; it is excluded here
 * because it can carry script.
 */
export const ARTIFACT_ASSET_EXTENSIONS = {
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "image/avif": [".avif"],
} as const;

export type ArtifactAssetMimeType = keyof typeof ARTIFACT_ASSET_EXTENSIONS;

export const ARTIFACT_ASSET_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
] as const satisfies readonly ArtifactAssetMimeType[];

export const artifactAssetMimeTypeSchema = z.enum(ARTIFACT_ASSET_MIME_TYPES);

/** True for files stored as binary assets, which must never be decoded as text. */
export function isArtifactAssetMimeType(mimeType: string): mimeType is ArtifactAssetMimeType {
  const essence = (mimeType.split(";")[0] ?? "").trim().toLowerCase();
  return Object.hasOwn(ARTIFACT_ASSET_EXTENSIONS, essence);
}

/** MIME type implied by an asset path's extension, or null when it is not an asset extension. */
export function artifactAssetMimeTypeForPath(path: string): ArtifactAssetMimeType | null {
  const lower = path.toLowerCase();
  for (const mimeType of ARTIFACT_ASSET_MIME_TYPES) {
    if (ARTIFACT_ASSET_EXTENSIONS[mimeType].some((ext) => lower.endsWith(ext))) {
      return mimeType;
    }
  }
  return null;
}

export const artifactAssetPathSchema = vfsPathSchema.refine(
  // zod still runs refinements after vfsPathSchema's transform fails, with a non-string value.
  (path: unknown) => typeof path !== "string" || artifactAssetMimeTypeForPath(path) !== null,
  { message: "Asset path must end in .png, .jpg, .jpeg, .gif, .webp, or .avif" },
);

export const artifactAssetUploadTicketRequestSchema = z.object({
  paths: z.array(artifactAssetPathSchema).min(1).max(MAX_ARTIFACT_ASSETS_PER_UPLOAD),
  changeSummary: z.string().max(500).optional(),
  maxBytes: z.number().int().positive().max(MAX_ARTIFACT_ASSET_UPLOAD_BYTES).optional(),
  ttlSeconds: z.number().int().min(30).max(MAX_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS).optional(),
});

export type ArtifactAssetUploadTicketRequest = z.infer<
  typeof artifactAssetUploadTicketRequestSchema
>;

export const artifactAssetUploadTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  uploadUrl: z.string().url(),
  expiresAt: isoTimestampSchema,
  artifactId: artifactIdSchema,
  paths: z.array(artifactAssetPathSchema).min(1),
  maxBytes: z.number().int().positive(),
  maxAssetBytes: z.number().int().positive(),
  allowedMimeTypes: z.array(artifactAssetMimeTypeSchema).min(1),
});

export type ArtifactAssetUploadTicketResponse = z.infer<
  typeof artifactAssetUploadTicketResponseSchema
>;

/** Returned by both upload routes. `assets` holds only the files written by this request. */
export const artifactAssetUploadResponseSchema = z.object({
  artifactId: artifactIdSchema,
  version: artifactVersionSchema,
  assets: z.array(artifactFileSchema).min(1),
});

export type ArtifactAssetUploadResponse = z.infer<typeof artifactAssetUploadResponseSchema>;
