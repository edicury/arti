import { z } from "zod";
import {
  artifactFileSchema,
  artifactSchema,
  artifactVersionSchema,
  createCursorPageSchema,
  visibilitySchema,
} from "../domain.js";
import { folderIdSchema } from "../ids.js";
import { artifactMimeTypeSchema } from "../mime.js";
import { vfsPathSchema } from "../vfs.js";

export const createArtifactRequestSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(2000).optional(),
    mimeType: artifactMimeTypeSchema,
    entrypoint: vfsPathSchema.optional(),
    visibility: visibilitySchema.default("private"),
    tags: z.array(z.string().min(1).max(48)).max(20).optional(),
    folderId: folderIdSchema.nullable().optional(),
    changeSummary: z.string().max(500).optional(),
    content: z.string().optional(),
    files: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    const hasContent = data.content !== undefined;
    const hasFiles = data.files !== undefined;

    if (hasContent && hasFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either 'content' or 'files', not both",
        path: ["content"],
      });
      return;
    }

    if (!hasContent && !hasFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Either 'content' or 'files' must be provided",
        path: ["content"],
      });
      return;
    }

    if (data.files !== undefined && Object.keys(data.files).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "'files' must contain at least one file",
        path: ["files"],
      });
    }
  });

export type CreateArtifactRequest = z.infer<typeof createArtifactRequestSchema>;
export type CreateArtifactRequestInput = z.input<typeof createArtifactRequestSchema>;

export const updateArtifactRequestSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  tags: z.array(z.string().min(1).max(48)).max(20).optional(),
  visibility: visibilitySchema.optional(),
  folderId: folderIdSchema.nullable().optional(),
});

export type UpdateArtifactRequest = z.infer<typeof updateArtifactRequestSchema>;

export const ARTIFACT_SORT_FIELDS = ["updatedAt", "createdAt", "title"] as const;

export type ArtifactSortField = (typeof ARTIFACT_SORT_FIELDS)[number];

export const artifactSortFieldSchema = z.enum(ARTIFACT_SORT_FIELDS);

export const SORT_ORDERS = ["asc", "desc"] as const;

export type SortOrder = (typeof SORT_ORDERS)[number];

export const sortOrderSchema = z.enum(SORT_ORDERS);

export const listArtifactsQuerySchema = z.object({
  q: z.string().min(1).max(200).optional(),
  mimeType: artifactMimeTypeSchema.optional(),
  tag: z.string().min(1).max(48).optional(),
  visibility: visibilitySchema.optional(),
  folderId: z.union([folderIdSchema, z.literal("root")]).optional(),
  sort: artifactSortFieldSchema.default("updatedAt"),
  order: sortOrderSchema.default("desc"),
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type ListArtifactsQuery = z.infer<typeof listArtifactsQuerySchema>;
export type ListArtifactsQueryInput = z.input<typeof listArtifactsQuerySchema>;

export const artifactListResponseSchema = createCursorPageSchema(artifactSchema);

export type ArtifactListResponse = z.infer<typeof artifactListResponseSchema>;

export const artifactDetailResponseSchema = z.object({
  artifact: artifactSchema,
  latestVersion: artifactVersionSchema,
  files: z.array(artifactFileSchema).optional(),
});

export type ArtifactDetailResponse = z.infer<typeof artifactDetailResponseSchema>;
