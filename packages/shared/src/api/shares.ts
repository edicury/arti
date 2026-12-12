import { z } from "zod";
import {
  artifactFileSchema,
  artifactSchema,
  artifactVersionSchema,
  isoTimestampSchema,
  shareLinkSchema,
} from "../domain.js";
import { versionRefSchema } from "./versions.js";

export const SHARE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,63}$/;

export const shareSlugSchema = z
  .string()
  .regex(
    SHARE_SLUG_REGEX,
    "Share slug must be 3-64 lowercase alphanumeric characters or hyphens, starting with an alphanumeric character",
  );

export const createShareRequestSchema = z.object({
  slug: shareSlugSchema.optional(),
  pinnedVersion: versionRefSchema.optional(),
  expiresAt: isoTimestampSchema.optional(),
});

export type CreateShareRequest = z.infer<typeof createShareRequestSchema>;

export const listSharesResponseSchema = z.object({
  items: z.array(shareLinkSchema),
});

export type ListSharesResponse = z.infer<typeof listSharesResponseSchema>;

export const publicShareResponseSchema = z.object({
  share: shareLinkSchema,
  artifact: artifactSchema,
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
});

export type PublicShareResponse = z.infer<typeof publicShareResponseSchema>;
