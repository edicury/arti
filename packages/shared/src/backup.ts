import { z } from "zod";
import {
  boardCardApprovalSchema,
  boardCardAttachmentMimeTypeSchema,
  boardColumnSchema,
  boardWorkflowConfigSchema,
  cardActorTypeSchema,
  cardAgentStatusSchema,
  cardEventKindSchema,
  cardExternalLinkSchema,
  cardInputRequestSchema,
  cardPrioritySchema,
  cardWorkflowEvidenceSchema,
  MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
} from "./boards.js";
import { isoTimestampSchema, visibilitySchema } from "./domain.js";
import { sha256HexSchema } from "./hash.js";
import {
  artifactIdSchema,
  attachmentIdSchema,
  boardCardEventIdSchema,
  boardCardIdSchema,
  boardIdSchema,
  folderIdSchema,
  versionIdSchema,
  workspaceIdSchema,
} from "./ids.js";
import { artifactMimeTypeSchema } from "./mime.js";

export const BACKUP_FORMAT_VERSION = 1 as const;

export const BACKUP_VERSION_MODES = ["latest", "all"] as const;

export type BackupVersionMode = (typeof BACKUP_VERSION_MODES)[number];

export const backupVersionModeSchema = z.enum(BACKUP_VERSION_MODES);

export const BACKUP_CONFLICT_POLICIES = ["skip", "create_copy", "merge"] as const;

export type BackupConflictPolicy = (typeof BACKUP_CONFLICT_POLICIES)[number];

export const backupConflictPolicySchema = z.enum(BACKUP_CONFLICT_POLICIES);

export const backupWorkspaceInfoSchema = z.object({
  id: workspaceIdSchema,
  name: z.string().min(1),
  slug: z.string().min(1),
});

export type BackupWorkspaceInfo = z.infer<typeof backupWorkspaceInfoSchema>;

export const backupFolderEntrySchema = z.object({
  id: folderIdSchema,
  parentId: folderIdSchema.nullable(),
  name: z.string().min(1).max(120),
  slug: z.string().nullable(),
  visibility: visibilitySchema,
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
});

export type BackupFolderEntry = z.infer<typeof backupFolderEntrySchema>;

export const backupArtifactFileEntrySchema = z.object({
  path: z.string().min(1),
  archivePath: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string().min(1),
  sha256: sha256HexSchema,
});

export type BackupArtifactFileEntry = z.infer<typeof backupArtifactFileEntrySchema>;

export const backupArtifactVersionEntrySchema = z.object({
  id: versionIdSchema,
  versionNumber: z.number().int().positive(),
  parentVersionId: versionIdSchema.nullable(),
  treeHash: sha256HexSchema,
  changeSummary: z.string().nullable(),
  totalBytes: z.number().int().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  createdBy: z.string().nullable(),
  createdAt: isoTimestampSchema,
  files: z.array(backupArtifactFileEntrySchema),
});

export type BackupArtifactVersionEntry = z.infer<typeof backupArtifactVersionEntrySchema>;

export const backupArtifactEntrySchema = z.object({
  id: artifactIdSchema,
  folderId: folderIdSchema.nullable(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable(),
  mimeType: artifactMimeTypeSchema,
  entrypoint: z.string().min(1),
  visibility: visibilitySchema,
  tags: z.array(z.string()),
  latestVersionNumber: z.number().int().nonnegative(),
  latestVersionId: versionIdSchema.nullable(),
  publishedVersionId: versionIdSchema.nullable(),
  slug: z.string().nullable(),
  forkedFromArtifactId: artifactIdSchema.nullable(),
  forkedFromVersionId: versionIdSchema.nullable(),
  deletedAt: isoTimestampSchema.nullable().optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  versions: z.array(backupArtifactVersionEntrySchema),
});

export type BackupArtifactEntry = z.infer<typeof backupArtifactEntrySchema>;

export const backupBoardCardEventEntrySchema = z.object({
  id: boardCardEventIdSchema,
  actorType: cardActorTypeSchema,
  actorName: z.string().min(1),
  kind: cardEventKindSchema,
  body: z.string(),
  createdAt: isoTimestampSchema,
});

export type BackupBoardCardEventEntry = z.infer<typeof backupBoardCardEventEntrySchema>;

export const backupBoardCardAttachmentEntrySchema = z.object({
  id: attachmentIdSchema,
  filename: z.string().min(1).max(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH),
  detectedMimeType: boardCardAttachmentMimeTypeSchema,
  sizeBytes: z.number().int().nonnegative(),
  blobSha256: sha256HexSchema,
  createdBy: z.string().min(1).max(120),
  createdAt: isoTimestampSchema,
  deletedAt: isoTimestampSchema.nullable().optional(),
});

export type BackupBoardCardAttachmentEntry = z.infer<typeof backupBoardCardAttachmentEntrySchema>;

export const backupBoardCardEntrySchema = z.object({
  id: boardCardIdSchema,
  column: boardColumnSchema,
  position: z.number().int().nonnegative(),
  title: z.string().min(1).max(200),
  description: z.string().nullable(),
  priority: cardPrioritySchema,
  tags: z.array(z.string()),
  claimedBy: z.string().nullable(),
  claimedAt: isoTimestampSchema.nullable(),
  leaseExpiresAt: isoTimestampSchema.nullable(),
  agentStatus: cardAgentStatusSchema,
  progressNote: z.string().nullable(),
  inputRequest: cardInputRequestSchema.nullable(),
  linkedArtifactIds: z.array(z.string()),
  externalLinks: z.array(cardExternalLinkSchema),
  specPhaseId: z.string().nullable(),
  blocked: z.boolean(),
  blockedReason: z.string().nullable(),
  blockedByCardIds: z.array(z.string()),
  revision: z.number().int().positive().optional(),
  workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
  deletedAt: isoTimestampSchema.nullable(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  events: z.array(backupBoardCardEventEntrySchema),
  attachments: z.array(backupBoardCardAttachmentEntrySchema).default([]),
  approvals: z.array(boardCardApprovalSchema).default([]),
});

export type BackupBoardCardEntry = z.infer<typeof backupBoardCardEntrySchema>;

export const backupBoardEntrySchema = z.object({
  id: boardIdSchema,
  folderId: folderIdSchema.nullable(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).nullable(),
  specArtifactId: artifactIdSchema.nullable(),
  visibility: visibilitySchema,
  slug: z.string().nullable(),
  workflow: boardWorkflowConfigSchema.nullable().optional(),
  deletedAt: isoTimestampSchema.nullable().optional(),
  createdAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  cards: z.array(backupBoardCardEntrySchema),
});

export type BackupBoardEntry = z.infer<typeof backupBoardEntrySchema>;

export const backupStatsSchema = z.object({
  folderCount: z.number().int().nonnegative(),
  artifactCount: z.number().int().nonnegative(),
  versionCount: z.number().int().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  boardCount: z.number().int().nonnegative(),
  cardCount: z.number().int().nonnegative(),
  eventCount: z.number().int().nonnegative(),
  attachmentCount: z.number().int().nonnegative().optional(),
});

export type BackupStats = z.infer<typeof backupStatsSchema>;

export const backupManifestSchema = z.object({
  formatVersion: z.literal(BACKUP_FORMAT_VERSION),
  exportedAt: isoTimestampSchema,
  versionMode: backupVersionModeSchema,
  workspace: backupWorkspaceInfoSchema,
  stats: backupStatsSchema,
  folders: z.array(backupFolderEntrySchema),
  artifacts: z.array(backupArtifactEntrySchema),
  boards: z.array(backupBoardEntrySchema),
});

export type BackupManifest = z.infer<typeof backupManifestSchema>;

export const backupExportQuerySchema = z.object({
  versions: backupVersionModeSchema.default("latest"),
  includeDeleted: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((v) => v === true || v === "true"),
});

export type BackupExportQuery = z.infer<typeof backupExportQuerySchema>;

export const backupImportQuerySchema = z.object({
  conflictPolicy: backupConflictPolicySchema.default("skip"),
});

export type BackupImportQuery = z.infer<typeof backupImportQuerySchema>;

export const backupImportJsonRequestSchema = z.object({
  archiveBase64: z.string().min(1),
  conflictPolicy: backupConflictPolicySchema.optional(),
});

export type BackupImportJsonRequest = z.infer<typeof backupImportJsonRequestSchema>;

export const backupImportSummarySchema = z.object({
  foldersCreated: z.number().int().nonnegative(),
  foldersSkipped: z.number().int().nonnegative(),
  foldersMerged: z.number().int().nonnegative(),
  artifactsCreated: z.number().int().nonnegative(),
  artifactsSkipped: z.number().int().nonnegative(),
  artifactsMerged: z.number().int().nonnegative(),
  versionsCreated: z.number().int().nonnegative(),
  filesRestored: z.number().int().nonnegative(),
  boardsCreated: z.number().int().nonnegative(),
  boardsSkipped: z.number().int().nonnegative(),
  boardsMerged: z.number().int().nonnegative(),
  cardsCreated: z.number().int().nonnegative(),
  cardsMerged: z.number().int().nonnegative(),
  eventsCreated: z.number().int().nonnegative(),
  attachmentsRestored: z.number().int().nonnegative().optional(),
});

export type BackupImportSummary = z.infer<typeof backupImportSummarySchema>;

export const backupImportIdMapsSchema = z.object({
  folders: z.record(z.string(), z.string()),
  artifacts: z.record(z.string(), z.string()),
  versions: z.record(z.string(), z.string()),
  boards: z.record(z.string(), z.string()),
  cards: z.record(z.string(), z.string()),
  attachments: z.record(z.string(), z.string()).optional(),
});

export type BackupImportIdMaps = z.infer<typeof backupImportIdMapsSchema>;

export const backupImportResponseSchema = z.object({
  conflictPolicy: backupConflictPolicySchema,
  sourceWorkspace: backupWorkspaceInfoSchema,
  summary: backupImportSummarySchema,
  idMaps: backupImportIdMapsSchema,
  warnings: z.array(z.string()),
});

export type BackupImportResponse = z.infer<typeof backupImportResponseSchema>;
