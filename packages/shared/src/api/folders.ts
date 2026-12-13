import { z } from "zod";
import {
  artifactSchema,
  folderSchema,
  folderSummarySchema,
  isoTimestampSchema,
  visibilitySchema,
} from "../domain.js";
import { folderIdSchema } from "../ids.js";
import { customSlugSchema } from "../sharing.js";

export const folderBreadcrumbSchema = z.object({
  id: folderIdSchema,
  name: z.string(),
  slug: z.string().nullable(),
});

export type FolderBreadcrumb = z.infer<typeof folderBreadcrumbSchema>;

export const createFolderRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  parentId: folderIdSchema.nullable().optional(),
  visibility: visibilitySchema.optional(),
  slug: customSlugSchema.optional(),
});

export type CreateFolderRequest = z.infer<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  parentId: folderIdSchema.nullable().optional(),
  visibility: visibilitySchema.optional(),
  slug: customSlugSchema.nullable().optional(),
});

export type UpdateFolderRequest = z.infer<typeof updateFolderRequestSchema>;

export const moveFolderRequestSchema = z.object({
  parentId: folderIdSchema.nullable(),
});

export type MoveFolderRequest = z.infer<typeof moveFolderRequestSchema>;

export const publishFolderRequestSchema = z.object({
  visibility: z.enum(["public", "unlisted"]).default("unlisted"),
  slug: customSlugSchema.optional(),
});

export type PublishFolderRequest = z.infer<typeof publishFolderRequestSchema>;
export type PublishFolderRequestInput = z.input<typeof publishFolderRequestSchema>;

export const publishFolderResponseSchema = z.object({
  folder: folderSchema,
  slug: z.string(),
  publicUrl: z.string(),
});

export type PublishFolderResponse = z.infer<typeof publishFolderResponseSchema>;

export const listFoldersResponseSchema = z.object({
  items: z.array(folderSummarySchema),
});

export type ListFoldersResponse = z.infer<typeof listFoldersResponseSchema>;

export const getFolderResponseSchema = z.object({
  folder: folderSummarySchema,
  ancestors: z.array(folderBreadcrumbSchema),
  children: z.array(folderSummarySchema),
  artifacts: z.array(artifactSchema),
});

export type GetFolderResponse = z.infer<typeof getFolderResponseSchema>;

export const publicFolderItemSchema = z.object({
  id: folderIdSchema,
  parentId: folderIdSchema.nullable(),
  name: z.string(),
  slug: z.string().nullable(),
  artifactCount: z.number().int().min(0),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

export type PublicFolderItem = z.infer<typeof publicFolderItemSchema>;

export const publicFolderResponseSchema = z.object({
  folder: folderSchema
    .pick({
      id: true,
      parentId: true,
      name: true,
      slug: true,
      createdAt: true,
      updatedAt: true,
    })
    .extend({
      visibility: z.enum(["public", "unlisted"]),
    }),
  folders: z.array(publicFolderItemSchema),
  artifacts: z.array(artifactSchema),
});

export type PublicFolderResponse = z.infer<typeof publicFolderResponseSchema>;
