import { char, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const blobs = pgTable("blobs", {
  sha256: char("sha256", { length: 64 }).primaryKey(),
  sizeBytes: integer("size_bytes").notNull(),
  contentType: text("content_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type BlobRow = typeof blobs.$inferSelect;
export type NewBlobRow = typeof blobs.$inferInsert;
