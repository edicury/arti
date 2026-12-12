import { z } from "zod";
import { artifactFileSchema, artifactVersionSchema, visibilitySchema } from "../domain.js";
import { sha256HexSchema } from "../hash.js";
import { artifactIdSchema } from "../ids.js";
import { vfsPathSchema } from "../vfs.js";

export const versionRefSchema = z.union([z.number().int().min(1), z.string().min(1)]);

export type VersionRef = z.infer<typeof versionRefSchema>;

export const createVersionRequestSchema = z
  .object({
    baseVersion: z.number().int().min(1).optional(),
    changeSummary: z.string().max(500).optional(),
    entrypoint: vfsPathSchema.optional(),
    content: z.string().optional(),
    files: z.record(z.string(), z.string()).optional(),
    upsertFiles: z.record(z.string(), z.string()).optional(),
    deleteFiles: z.array(z.string().min(1)).optional(),
  })
  .superRefine((data, ctx) => {
    const hasContent = data.content !== undefined;
    const hasFiles = data.files !== undefined;
    const hasSnapshot = hasContent || hasFiles;

    const hasUpsert = data.upsertFiles !== undefined;
    const hasDelete = data.deleteFiles !== undefined;
    const hasPatch = hasUpsert || hasDelete;

    if (hasSnapshot && hasPatch) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Cannot combine full snapshot ('content'/'files') with patch ('upsertFiles'/'deleteFiles')",
        path: ["content"],
      });
      return;
    }

    if (!hasSnapshot && !hasPatch) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide either a full snapshot ('content' or 'files') or a patch ('upsertFiles' or 'deleteFiles')",
        path: ["content"],
      });
      return;
    }

    if (hasContent && hasFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either 'content' or 'files', not both",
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
      return;
    }

    if (hasPatch) {
      const upsertCount = data.upsertFiles !== undefined ? Object.keys(data.upsertFiles).length : 0;
      const deleteCount = data.deleteFiles !== undefined ? data.deleteFiles.length : 0;

      if (upsertCount === 0 && deleteCount === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Patch must include at least one entry in 'upsertFiles' or 'deleteFiles'",
          path: ["upsertFiles"],
        });
      }
    }
  });

export type CreateVersionRequest = z.infer<typeof createVersionRequestSchema>;

export const versionDetailResponseSchema = z.object({
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
});

export type VersionDetailResponse = z.infer<typeof versionDetailResponseSchema>;

export const listVersionsResponseSchema = z.object({
  items: z.array(artifactVersionSchema),
});

export type ListVersionsResponse = z.infer<typeof listVersionsResponseSchema>;

export const diffQuerySchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export type DiffQuery = z.infer<typeof diffQuerySchema>;

export const DIFF_FILE_STATUSES = ["added", "removed", "modified"] as const;

export type DiffFileStatus = (typeof DIFF_FILE_STATUSES)[number];

export const diffFileStatusSchema = z.enum(DIFF_FILE_STATUSES);

export const diffFileEntrySchema = z.object({
  path: vfsPathSchema,
  status: diffFileStatusSchema,
  oldSha256: sha256HexSchema.nullable(),
  newSha256: sha256HexSchema.nullable(),
  patch: z.string(),
});

export type DiffFileEntry = z.infer<typeof diffFileEntrySchema>;

export const versionDiffResponseSchema = z.object({
  artifactId: artifactIdSchema,
  fromVersion: z.number().int().min(1),
  toVersion: z.number().int().min(1),
  files: z.array(diffFileEntrySchema),
});

export type VersionDiffResponse = z.infer<typeof versionDiffResponseSchema>;

export const restoreVersionRequestSchema = z.object({
  targetVersion: versionRefSchema,
  changeSummary: z.string().max(500).optional(),
});

export type RestoreVersionRequest = z.infer<typeof restoreVersionRequestSchema>;

export const forkArtifactRequestSchema = z.object({
  version: versionRefSchema.optional(),
  title: z.string().min(1).max(200).optional(),
  visibility: visibilitySchema.optional(),
});

export type ForkArtifactRequest = z.infer<typeof forkArtifactRequestSchema>;
