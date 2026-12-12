import { char, index, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { artifactVersions } from "./artifact-versions.js";
import { blobs } from "./blobs.js";

export const artifactFiles = pgTable(
  "artifact_files",
  {
    versionId: text("version_id")
      .notNull()
      .references(() => artifactVersions.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    blobSha256: char("blob_sha256", { length: 64 })
      .notNull()
      .references(() => blobs.sha256),
    sizeBytes: integer("size_bytes").notNull(),
    mimeType: text("mime_type").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.versionId, table.path] }),
    index("artifact_files_blob_sha256_idx").on(table.blobSha256),
  ],
);

export type ArtifactFileRow = typeof artifactFiles.$inferSelect;
export type NewArtifactFileRow = typeof artifactFiles.$inferInsert;
