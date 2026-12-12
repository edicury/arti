import type { InspectionReport } from "@arti/shared";
import { boolean, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { artifactVersions } from "./artifact-versions.js";
import { artifacts } from "./artifacts.js";

export const artifactInspections = pgTable(
  "artifact_inspections",
  {
    id: text("id").primaryKey(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    versionId: text("version_id")
      .notNull()
      .references(() => artifactVersions.id, { onDelete: "cascade" }),
    viewport: text("viewport").notNull(),
    status: text("status").notNull(),
    consoleErrorsCount: integer("console_errors_count").notNull().default(0),
    pageErrorsCount: integer("page_errors_count").notNull().default(0),
    blankRender: boolean("blank_render").notNull().default(false),
    reportJson: jsonb("report_json").$type<InspectionReport>().notNull(),
    screenshotStorageKey: text("screenshot_storage_key"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("artifact_inspections_artifact_created_idx").on(table.artifactId, table.createdAt),
  ],
);

export type ArtifactInspectionRow = typeof artifactInspections.$inferSelect;
export type NewArtifactInspectionRow = typeof artifactInspections.$inferInsert;
