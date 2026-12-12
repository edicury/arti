import { char, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { artifacts } from "./artifacts.js";

export const artifactVersions = pgTable(
  "artifact_versions",
  {
    id: text("id").primaryKey(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    parentVersionId: text("parent_version_id"),
    treeHash: char("tree_hash", { length: 64 }).notNull(),
    changeSummary: text("change_summary"),
    totalBytes: integer("total_bytes").notNull(),
    fileCount: integer("file_count").notNull(),
    thumbnailStorageKey: text("thumbnail_storage_key"),
    thumbnailStatus: text("thumbnail_status").notNull().default("pending"),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("artifact_versions_artifact_version_uidx").on(
      table.artifactId,
      table.versionNumber,
    ),
  ],
);

export type ArtifactVersionRow = typeof artifactVersions.$inferSelect;
export type NewArtifactVersionRow = typeof artifactVersions.$inferInsert;
