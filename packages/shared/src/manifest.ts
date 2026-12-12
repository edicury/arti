import { z } from "zod";
import { visibilitySchema } from "./domain.js";
import { artifactIdSchema } from "./ids.js";
import { artifactMimeTypeSchema } from "./mime.js";
import { vfsPathSchema } from "./vfs.js";

export const artiManifestSchema = z.object({
  artifactId: artifactIdSchema.optional(),
  title: z.string().min(1).max(200),
  mimeType: artifactMimeTypeSchema,
  entrypoint: vfsPathSchema,
  visibility: visibilitySchema.optional(),
  tags: z.array(z.string().min(1).max(48)).max(20).optional(),
});

export type ArtiManifest = z.infer<typeof artiManifestSchema>;
export type ArtiManifestInput = z.input<typeof artiManifestSchema>;
