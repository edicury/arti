import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { artifacts } from "./artifacts.js";

export const artifactStreamSessions = pgTable(
  "artifact_stream_sessions",
  {
    id: text("id").primaryKey(),
    artifactId: text("artifact_id")
      .notNull()
      .references(() => artifacts.id, { onDelete: "cascade" }),
    createdBy: text("created_by"),
    status: text("status").notNull().default("active"),
    baseVersionId: text("base_version_id"),
    resultVersionId: text("result_version_id"),
    lastSeq: integer("last_seq").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [
    index("artifact_stream_sessions_artifact_status_idx").on(table.artifactId, table.status),
  ],
);

export type ArtifactStreamSessionRow = typeof artifactStreamSessions.$inferSelect;
export type NewArtifactStreamSessionRow = typeof artifactStreamSessions.$inferInsert;
