import type {
  ApprovalDecision,
  ApprovalScope,
  BoardCardAttachmentMimeType,
  BoardColumn,
  BoardWorkflowConfig,
  CardActorType,
  CardAgentStatus,
  CardEventKind,
  CardExternalLink,
  CardInputRequest,
  CardPriority,
  CardWorkflowEvidence,
  Visibility,
} from "@arti/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { artifacts } from "./artifacts.js";
import { blobs } from "./blobs.js";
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
    workflowConfig: jsonb("workflow_config").$type<BoardWorkflowConfig | null>(),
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
    revision: integer("revision").notNull().default(1),
    workflowEvidence: jsonb("workflow_evidence").$type<CardWorkflowEvidence | null>(),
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

export const boardCardAttachments = pgTable(
  "board_card_attachments",
  {
    id: text("id").primaryKey(),
    cardId: text("card_id")
      .notNull()
      .references(() => boardCards.id, { onDelete: "cascade" }),
    blobSha256: char("blob_sha256", { length: 64 })
      .notNull()
      .references(() => blobs.sha256, { onDelete: "restrict" }),
    filename: text("filename").notNull(),
    detectedMimeType: text("detected_mime_type").$type<BoardCardAttachmentMimeType>().notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    clientIdempotencyKey: text("client_idempotency_key"),
  },
  (table) => [
    index("board_card_attachments_card_deleted_created_idx").on(
      table.cardId,
      table.deletedAt,
      table.createdAt,
    ),
    index("board_card_attachments_blob_sha256_idx").on(table.blobSha256),
    uniqueIndex("board_card_attachments_card_idempotency_uidx")
      .on(table.cardId, table.clientIdempotencyKey)
      .where(sql`${table.clientIdempotencyKey} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
);

export const boardCardApprovals = pgTable(
  "board_card_approvals",
  {
    id: text("id").primaryKey(),
    boardId: text("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    cardId: text("card_id")
      .notNull()
      .references(() => boardCards.id, { onDelete: "cascade" }),
    fromLaneId: text("from_lane_id").notNull(),
    toLaneId: text("to_lane_id").notNull(),
    scope: text("scope").$type<ApprovalScope>().notNull().default("transition"),
    decision: text("decision").$type<ApprovalDecision>().notNull().default("approved"),
    approverType: text("approver_type").$type<"human">().notNull().default("human"),
    approverId: text("approver_id"),
    approverName: text("approver_name").notNull(),
    cardRevision: integer("card_revision").notNull().default(1),
    commitSha: text("commit_sha"),
    evidence: jsonb("evidence").$type<CardWorkflowEvidence | null>(),
    stale: boolean("stale").notNull().default(false),
    staleReason: text("stale_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("board_card_approvals_card_created_idx").on(table.cardId, table.createdAt),
    index("board_card_approvals_board_card_stale_idx").on(table.boardId, table.cardId, table.stale),
  ],
);

export type BoardRow = typeof boards.$inferSelect;
export type NewBoardRow = typeof boards.$inferInsert;

export type BoardCardRow = typeof boardCards.$inferSelect;
export type NewBoardCardRow = typeof boardCards.$inferInsert;

export type BoardCardEventRow = typeof boardCardEvents.$inferSelect;
export type NewBoardCardEventRow = typeof boardCardEvents.$inferInsert;

export type BoardCardAttachmentRow = typeof boardCardAttachments.$inferSelect;
export type NewBoardCardAttachmentRow = typeof boardCardAttachments.$inferInsert;

export type BoardCardApprovalRow = typeof boardCardApprovals.$inferSelect;
export type NewBoardCardApprovalRow = typeof boardCardApprovals.$inferInsert;
