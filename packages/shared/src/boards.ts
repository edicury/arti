import { z } from "zod";
import {
  BOARD_COLUMNS,
  type BoardCardApproval,
  type BoardColumn,
  type BoardLaneId,
  type BoardWorkflowConfig,
  boardCardApprovalSchema,
  boardColumnSchema,
  boardLaneIdSchema,
  boardWorkflowConfigSchema,
  type CardTransitionOption,
  type CardWorkflowEvidence,
  cardTransitionOptionSchema,
  cardWorkflowEvidenceSchema,
  workflowPresetIdSchema,
} from "./board-workflow.js";
import { isoTimestampSchema, visibilitySchema } from "./domain.js";
import { sha256HexSchema } from "./hash.js";
import {
  artifactIdSchema,
  attachmentIdSchema,
  boardCardEventIdSchema,
  boardCardIdSchema,
  boardIdSchema,
  folderIdSchema,
  workspaceIdSchema,
} from "./ids.js";
import { customSlugSchema } from "./sharing.js";

export * from "./board-workflow.js";

export const CARD_PRIORITIES = ["p0", "p1", "p2", "p3"] as const;

export type CardPriority = (typeof CARD_PRIORITIES)[number];

export const cardPrioritySchema = z.enum(CARD_PRIORITIES);

export const CARD_AGENT_STATUSES = ["idle", "working", "waiting_input", "blocked"] as const;

export type CardAgentStatus = (typeof CARD_AGENT_STATUSES)[number];

export const cardAgentStatusSchema = z.enum(CARD_AGENT_STATUSES);

export const CARD_INPUT_KINDS = ["text", "choice", "approval"] as const;

export type CardInputKind = (typeof CARD_INPUT_KINDS)[number];

export const cardInputKindSchema = z.enum(CARD_INPUT_KINDS);

export const cardInputRequestSchema = z.object({
  question: z.string().min(1).max(2000),
  kind: cardInputKindSchema,
  options: z.array(z.string().min(1).max(200)).max(20).optional(),
  answer: z.string().max(4000).optional(),
  answeredBy: z.string().min(1).max(120).optional(),
  answeredAt: isoTimestampSchema.optional(),
});

export type CardInputRequest = z.infer<typeof cardInputRequestSchema>;

export const cardExternalLinkSchema = z.object({
  label: z.string().min(1).max(120),
  url: z.string().min(1).max(2048),
});

export type CardExternalLink = z.infer<typeof cardExternalLinkSchema>;

export const CARD_EVENT_KINDS = [
  "comment",
  "status_change",
  "claimed",
  "released",
  "input_requested",
  "input_answered",
  "review_submitted",
  "review_decision",
  "spec_synced",
  "attachment_added",
  "attachment_removed",
  "approval_granted",
  "approval_revoked",
  "approval_invalidated",
  "workflow_updated",
] as const;

export type CardEventKind = (typeof CARD_EVENT_KINDS)[number];

export const cardEventKindSchema = z.enum(CARD_EVENT_KINDS);

export const CARD_ACTOR_TYPES = ["human", "agent"] as const;

export type CardActorType = (typeof CARD_ACTOR_TYPES)[number];

export const cardActorTypeSchema = z.enum(CARD_ACTOR_TYPES);

export const boardColumnCountsSchema = z.record(boardLaneIdSchema, z.number().int().nonnegative());

export type BoardColumnCounts = Record<BoardLaneId, number>;

export const boardSchema = z.object({
  id: boardIdSchema,
  workspaceId: workspaceIdSchema,
  ownerId: z.string().min(1).nullable(),
  folderId: folderIdSchema.nullable(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable(),
  specArtifactId: artifactIdSchema.nullable(),
  visibility: visibilitySchema,
  slug: z.string().nullable(),
  workflow: boardWorkflowConfigSchema,
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  deletedAt: isoTimestampSchema.nullable(),
});

export type Board = z.infer<typeof boardSchema>;

export const boardSummarySchema = boardSchema.extend({
  cardCounts: boardColumnCountsSchema,
  needsInputCount: z.number().int().nonnegative(),
});

export type BoardSummary = z.infer<typeof boardSummarySchema>;

export const MAX_BOARD_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_BOARD_ATTACHMENTS_PER_CARD = 200;
export const MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_BOARD_ATTACHMENT_FILENAME_LENGTH = 240;

export const BOARD_ATTACHMENT_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type BoardAttachmentImageMimeType = (typeof BOARD_ATTACHMENT_IMAGE_MIME_TYPES)[number];

export const BOARD_ATTACHMENT_MIME_TYPES = [
  ...BOARD_ATTACHMENT_IMAGE_MIME_TYPES,
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
] as const;

export type BoardCardAttachmentMimeType = (typeof BOARD_ATTACHMENT_MIME_TYPES)[number];

export const boardCardAttachmentMimeTypeSchema = z.enum(BOARD_ATTACHMENT_MIME_TYPES);

export const boardCardAttachmentSchema = z.object({
  id: attachmentIdSchema,
  cardId: boardCardIdSchema,
  filename: z.string().min(1).max(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH),
  detectedMimeType: boardCardAttachmentMimeTypeSchema,
  sizeBytes: z.number().int().nonnegative().max(MAX_BOARD_ATTACHMENT_BYTES),
  sha256: sha256HexSchema,
  createdBy: z.string().min(1).max(120),
  createdAt: isoTimestampSchema,
});

export type BoardCardAttachment = z.infer<typeof boardCardAttachmentSchema>;

export const listBoardCardAttachmentsResponseSchema = z.object({
  attachments: z.array(boardCardAttachmentSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});

export type ListBoardCardAttachmentsResponse = z.infer<
  typeof listBoardCardAttachmentsResponseSchema
>;

export const MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS = 300;
export const DEFAULT_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS = 120;

export const boardCardAttachmentUploadTicketRequestSchema = z.object({
  maxBytes: z.number().int().positive().max(MAX_BOARD_ATTACHMENT_BYTES).optional(),
  ttlSeconds: z.number().int().min(30).max(MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS).optional(),
});

export type BoardCardAttachmentUploadTicketRequest = z.infer<
  typeof boardCardAttachmentUploadTicketRequestSchema
>;

export const boardCardAttachmentUploadTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  uploadUrl: z.string().url(),
  expiresAt: isoTimestampSchema,
  boardId: boardIdSchema,
  cardId: boardCardIdSchema,
  maxBytes: z.number().int().positive().max(MAX_BOARD_ATTACHMENT_BYTES),
  allowedMimeTypes: z.array(boardCardAttachmentMimeTypeSchema).min(1),
});

export type BoardCardAttachmentUploadTicketResponse = z.infer<
  typeof boardCardAttachmentUploadTicketResponseSchema
>;

export const boardCardSchema = z.object({
  id: boardCardIdSchema,
  boardId: boardIdSchema,
  column: boardColumnSchema,
  position: z.number().int().nonnegative(),
  title: z.string().min(1).max(240),
  description: z.string().max(16000).nullable(),
  priority: cardPrioritySchema,
  tags: z.array(z.string().min(1).max(48)).max(32),
  claimedBy: z.string().min(1).max(120).nullable(),
  claimedAt: isoTimestampSchema.nullable(),
  leaseExpiresAt: isoTimestampSchema.nullable(),
  agentStatus: cardAgentStatusSchema,
  progressNote: z.string().max(2000).nullable(),
  inputRequest: cardInputRequestSchema.nullable(),
  linkedArtifactIds: z.array(artifactIdSchema).max(64),
  externalLinks: z.array(cardExternalLinkSchema).max(64),
  specPhaseId: z.string().min(1).max(120).nullable(),
  blocked: z.boolean().default(false),
  blockedReason: z.string().nullable(),
  blockedByCardIds: z.array(boardCardIdSchema),
  attachmentCount: z.number().int().min(0).default(0),
  revision: z.number().int().positive().default(1),
  workflowEvidence: cardWorkflowEvidenceSchema.nullable().default(null),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  deletedAt: isoTimestampSchema.nullable().optional(),
});

export type BoardCard = z.infer<typeof boardCardSchema>;

export const boardCardEventSchema = z.object({
  id: boardCardEventIdSchema,
  cardId: boardCardIdSchema,
  actorType: cardActorTypeSchema,
  actorName: z.string().min(1).max(120),
  kind: cardEventKindSchema,
  body: z.string().max(8000).nullable(),
  createdAt: isoTimestampSchema,
});

export type BoardCardEvent = z.infer<typeof boardCardEventSchema>;

// Request schemas

export const createBoardRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  folderId: folderIdSchema.nullable().optional(),
  specArtifactId: artifactIdSchema.nullable().optional(),
  visibility: visibilitySchema.optional(),
  slug: customSlugSchema.optional(),
  workflowPresetId: workflowPresetIdSchema.optional(),
  workflow: boardWorkflowConfigSchema.optional(),
});

export type CreateBoardRequest = z.infer<typeof createBoardRequestSchema>;

export const updateBoardRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).nullable().optional(),
  folderId: folderIdSchema.nullable().optional(),
  specArtifactId: artifactIdSchema.nullable().optional(),
  visibility: visibilitySchema.optional(),
  slug: customSlugSchema.nullable().optional(),
});

export type UpdateBoardRequest = z.infer<typeof updateBoardRequestSchema>;

export const createBoardCardRequestSchema = z.object({
  title: z.string().trim().min(1).max(240),
  description: z.string().max(16000).nullable().optional(),
  column: boardColumnSchema.optional(),
  priority: cardPrioritySchema.optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(32).optional(),
  linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
  externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
  specPhaseId: z.string().trim().min(1).max(120).nullable().optional(),
  blocked: z.boolean().optional(),
  blockedReason: z.string().max(500).nullable().optional(),
  blockedByCardIds: z.array(boardCardIdSchema).max(20).optional(),
  workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
  actorType: cardActorTypeSchema.optional(),
  actorName: z.string().trim().min(1).max(120).optional(),
});

export type CreateBoardCardRequest = z.infer<typeof createBoardCardRequestSchema>;

export const updateBoardCardRequestSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().max(16000).nullable().optional(),
  column: boardColumnSchema.optional(),
  position: z.number().int().nonnegative().optional(),
  priority: cardPrioritySchema.optional(),
  tags: z.array(z.string().trim().min(1).max(48)).max(32).optional(),
  linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
  externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
  progressNote: z.string().max(2000).nullable().optional(),
  agentStatus: cardAgentStatusSchema.optional(),
  blocked: z.boolean().optional(),
  blockedReason: z.string().max(500).nullable().optional(),
  blockedByCardIds: z.array(boardCardIdSchema).max(20).optional(),
  workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
  actorType: cardActorTypeSchema.optional(),
  actorName: z.string().trim().min(1).max(120).optional(),
});

export type UpdateBoardCardRequest = z.infer<typeof updateBoardCardRequestSchema>;

export const claimCardRequestSchema = z.object({
  agentName: z.string().trim().min(1).max(120),
  leaseSeconds: z.number().int().min(30).max(86400).optional(),
});

export type ClaimCardRequest = z.infer<typeof claimCardRequestSchema>;

export const heartbeatCardRequestSchema = z.object({
  agentName: z.string().trim().min(1).max(120),
  leaseSeconds: z.number().int().min(30).max(86400).optional(),
  progressNote: z.string().max(2000).nullable().optional(),
  agentStatus: cardAgentStatusSchema.optional(),
});

export type HeartbeatCardRequest = z.infer<typeof heartbeatCardRequestSchema>;

export const releaseCardRequestSchema = z.object({
  agentName: z.string().trim().min(1).max(120).optional(),
  requeue: z.boolean().optional(),
  reason: z.string().max(2000).optional(),
});

export type ReleaseCardRequest = z.infer<typeof releaseCardRequestSchema>;

export const requestInputSchema = z.object({
  agentName: z.string().trim().min(1).max(120).optional(),
  question: z.string().trim().min(1).max(2000),
  kind: cardInputKindSchema.default("text"),
  options: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
});

export type RequestInput = z.infer<typeof requestInputSchema>;

export const answerInputSchema = z.object({
  answer: z.string().trim().min(1).max(4000),
  answeredBy: z.string().trim().min(1).max(120).optional(),
  requeueColumn: boardColumnSchema.optional(),
  releaseClaim: z.boolean().optional(),
});

export type AnswerInput = z.infer<typeof answerInputSchema>;

export const submitReviewSchema = z.object({
  agentName: z.string().trim().min(1).max(120).optional(),
  summary: z.string().trim().min(1).max(8000),
  linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
  externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
  workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
});

export type SubmitReview = z.infer<typeof submitReviewSchema>;

export const reviewDecisionSchema = z.object({
  decision: z.enum(["approve", "request_changes"]),
  feedback: z.string().max(8000).optional(),
  reviewerName: z.string().trim().min(1).max(120).optional(),
});

export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;

export const addCardCommentSchema = z.object({
  actorType: cardActorTypeSchema,
  actorName: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(8000),
});

export type AddCardComment = z.infer<typeof addCardCommentSchema>;

export const syncBoardFromSpecRequestSchema = z.object({
  specArtifactId: artifactIdSchema.optional(),
});

export type SyncBoardFromSpecRequest = z.infer<typeof syncBoardFromSpecRequestSchema>;

// Response schemas

export const listBoardsResponseSchema = z.object({
  items: z.array(boardSummarySchema),
});

export type ListBoardsResponse = z.infer<typeof listBoardsResponseSchema>;

export const boardDetailResponseSchema = z.object({
  board: boardSummarySchema,
  cards: z.array(boardCardSchema),
});

export type BoardDetailResponse = z.infer<typeof boardDetailResponseSchema>;

export const boardCardDetailResponseSchema = z.object({
  card: boardCardSchema,
  events: z.array(boardCardEventSchema),
  approvals: z.array(boardCardApprovalSchema).default([]),
  availableTransitions: z.array(cardTransitionOptionSchema).default([]),
});

export type BoardCardDetailResponse = {
  card: BoardCard;
  events: BoardCardEvent[];
  approvals: BoardCardApproval[];
  availableTransitions: CardTransitionOption[];
};

export const claimNextCardResponseSchema = z.object({
  card: boardCardSchema.nullable(),
});

export type ClaimNextCardResponse = z.infer<typeof claimNextCardResponseSchema>;

export const boardInboxItemSchema = z.object({
  boardId: boardIdSchema,
  boardTitle: z.string(),
  card: boardCardSchema,
});

export type BoardInboxItem = z.infer<typeof boardInboxItemSchema>;

export const boardInboxResponseSchema = z.object({
  items: z.array(boardInboxItemSchema),
  totalNeedsInput: z.number().int().nonnegative(),
});

export type BoardInboxResponse = z.infer<typeof boardInboxResponseSchema>;

export const syncBoardFromSpecResponseSchema = z.object({
  syncedCount: z.number().int().nonnegative(),
  createdCount: z.number().int().nonnegative(),
  updatedCount: z.number().int().nonnegative(),
  cards: z.array(boardCardSchema),
});

export type SyncBoardFromSpecResponse = z.infer<typeof syncBoardFromSpecResponseSchema>;

// Board lane soft-delete / restore schemas

export const BOARD_LANE_GROUP_BY = ["topic", "priority", "agent"] as const;

export type BoardLaneGroupBy = (typeof BOARD_LANE_GROUP_BY)[number];

export const boardLaneGroupBySchema = z.enum(BOARD_LANE_GROUP_BY);

export const softDeleteBoardLaneRequestSchema = z.object({
  groupBy: boardLaneGroupBySchema,
  laneId: z.string().min(1),
});

export type SoftDeleteBoardLaneRequest = z.infer<typeof softDeleteBoardLaneRequestSchema>;

export const softDeleteBoardLaneResponseSchema = z.object({
  deletedCount: z.number().int().min(0),
  laneId: z.string(),
  groupBy: boardLaneGroupBySchema,
});

export type SoftDeleteBoardLaneResponse = z.infer<typeof softDeleteBoardLaneResponseSchema>;

export const restoreBoardLaneRequestSchema = z.object({
  groupBy: boardLaneGroupBySchema,
  laneId: z.string().min(1),
});

export type RestoreBoardLaneRequest = z.infer<typeof restoreBoardLaneRequestSchema>;

export const restoreBoardLaneResponseSchema = z.object({
  restoredCount: z.number().int().min(0),
  laneId: z.string(),
  groupBy: boardLaneGroupBySchema,
});

export type RestoreBoardLaneResponse = z.infer<typeof restoreBoardLaneResponseSchema>;

export const deletedLaneSummarySchema = z.object({
  laneId: z.string(),
  label: z.string(),
  cardCount: z.number().int().nonnegative(),
  deletedAt: isoTimestampSchema,
});

export type DeletedLaneSummary = z.infer<typeof deletedLaneSummarySchema>;

export const listDeletedLanesResponseSchema = z.object({
  items: z.array(deletedLaneSummarySchema),
});

export type ListDeletedLanesResponse = z.infer<typeof listDeletedLanesResponseSchema>;
