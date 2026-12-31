import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { folders } from "./folders.js";
import { workspaces } from "./workspaces.js";

export const artifacts = pgTable(
  "artifacts",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id),
    folderId: text("folder_id").references(() => folders.id, { onDelete: "set null" }),
    ownerId: text("owner_id"),
    title: text("title").notNull(),
    description: text("description"),
    mimeType: text("mime_type").notNull(),
    entrypoint: text("entrypoint").notNull(),
    visibility: text("visibility").notNull().default("private"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    latestVersionNumber: integer("latest_version_number").notNull().default(0),
    latestVersionId: text("latest_version_id"),
    slug: text("slug").unique(),
    siteName: text("site_name"),
    sitePasswordHash: text("site_password_hash"),
    publishedVersionId: text("published_version_id"),
    forkCount: integer("fork_count").notNull().default(0),
    forkedFromArtifactId: text("forked_from_artifact_id"),
    forkedFromVersionId: text("forked_from_version_id"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("artifacts_workspace_deleted_updated_idx").on(
      table.workspaceId,
      table.deletedAt,
      table.updatedAt,
    ),
    // Unique per workspace; deleting an artifact frees its name.
    uniqueIndex("artifacts_workspace_site_name_idx")
      .on(table.workspaceId, table.siteName)
      .where(sql`${table.deletedAt} is null`),
    index("artifacts_visibility_idx").on(table.visibility),
    index("artifacts_workspace_folder_idx").on(table.workspaceId, table.folderId),
  ],
);

export type ArtifactRow = typeof artifacts.$inferSelect;
export type NewArtifactRow = typeof artifacts.$inferInsert;
