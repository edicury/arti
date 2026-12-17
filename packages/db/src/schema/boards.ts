import type {
  BoardColumn,
  CardActorType,
  CardAgentStatus,
  CardEventKind,
  CardExternalLink,
  CardInputRequest,
  CardPriority,
  Visibility,
} from "@arti/shared";
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { artifacts } from "./artifacts.js";
import { folders } from "./folders.js";
import { workspaces } from "./workspaces.js";

export const boards = pgTable(
  "boards",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerId: text("owner_id"),
    folderId: text("folder_id").references(() => folders.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description"),
    specArtifactId: text("spec_artifact_id").references(() => artifacts.id, {
      onDelete: "set null",
    }),
    visibility: text("visibility").$type<Visibility>().notNull().default("private"),
    slug: text("slug").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("boards_workspace_deleted_updated_idx").on(
      table.workspaceId,
      table.deletedAt,
      table.updatedAt,
    ),
    index("boards_workspace_folder_idx").on(table.workspaceId, table.folderId),
  ],
);

export const boardCards = pgTable(
  "board_cards",
  {
    id: text("id").primaryKey(),
    boardId: text("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    column: text("column").$type<BoardColumn>().notNull().default("backlog"),
    position: integer("position").notNull().default(0),
    title: text("title").notNull(),
    description: text("description"),
    priority: text("priority").$type<CardPriority>().notNull().default("p2"),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    claimedBy: text("claimed_by"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    agentStatus: text("agent_status").$type<CardAgentStatus>().notNull().default("idle"),
    progressNote: text("progress_note"),
    inputRequest: jsonb("input_request").$type<CardInputRequest | null>(),
    linkedArtifactIds: jsonb("linked_artifact_ids").$type<string[]>().notNull().default([]),
    externalLinks: jsonb("external_links").$type<CardExternalLink[]>().notNull().default([]),
    specPhaseId: text("spec_phase_id"),
    blocked: boolean("blocked").notNull().default(false),
    blockedReason: text("blocked_reason"),
    blockedByCardIds: jsonb("blocked_by_card_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("board_cards_board_column_pos_idx").on(table.boardId, table.column, table.position),
    index("board_cards_board_spec_phase_idx").on(table.boardId, table.specPhaseId),
    index("board_cards_column_updated_idx").on(table.column, table.updatedAt),
  ],
);

export const boardCardEvents = pgTable(
  "board_card_events",
  {
    id: text("id").primaryKey(),
    cardId: text("card_id")
      .notNull()
      .references(() => boardCards.id, { onDelete: "cascade" }),
    actorType: text("actor_type").$type<CardActorType>().notNull(),
    actorName: text("actor_name").notNull(),
    kind: text("kind").$type<CardEventKind>().notNull(),
    body: text("body"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("board_card_events_card_created_idx").on(table.cardId, table.createdAt)],
);

export type BoardRow = typeof boards.$inferSelect;
export type NewBoardRow = typeof boards.$inferInsert;

export type BoardCardRow = typeof boardCards.$inferSelect;
export type NewBoardCardRow = typeof boardCards.$inferInsert;

export type BoardCardEventRow = typeof boardCardEvents.$inferSelect;
export type NewBoardCardEventRow = typeof boardCardEvents.$inferInsert;
