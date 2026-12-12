import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { artifactVersions } from "./artifact-versions.js";
import { artifacts } from "./artifacts.js";

export const shareLinks = pgTable(
  "share_links",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull().unique(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    pinnedVersionId: text("pinned_version_id").references(() => artifactVersions.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("share_links_artifact_id_idx").on(table.artifactId)],
);

export type ShareLinkRow = typeof shareLinks.$inferSelect;
export type NewShareLinkRow = typeof shareLinks.$inferInsert;
