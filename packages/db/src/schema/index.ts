import { artifactFiles } from "./artifact-files.js";
import { artifactVersions } from "./artifact-versions.js";
import { artifacts } from "./artifacts.js";
import { auditEvents } from "./audit-events.js";
import { apiKeys, oauthAuthCodes, oauthClients, oauthTokens, sessions, users } from "./auth.js";
import { blobs } from "./blobs.js";
import {
  boardCardApprovals,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
} from "./boards.js";
import { folders } from "./folders.js";
import { idempotencyKeys } from "./idempotency-keys.js";
import { artifactInspections } from "./inspector.js";
import { shareLinks } from "./share-links.js";
import { artifactStreamSessions } from "./streaming.js";
import { workspaces } from "./workspaces.js";

export {
  type ArtifactFileRow,
  artifactFiles,
  type NewArtifactFileRow,
} from "./artifact-files.js";
export {
  type ArtifactVersionRow,
  artifactVersions,
  type NewArtifactVersionRow,
} from "./artifact-versions.js";
export {
  type ArtifactRow,
  artifacts,
  type NewArtifactRow,
} from "./artifacts.js";
export {
  type AuditEventRow,
  auditEvents,
  type NewAuditEventRow,
} from "./audit-events.js";
export {
  type ApiKeyRow,
  apiKeys,
  type NewApiKeyRow,
  type NewOAuthAuthCodeRow,
  type NewOAuthClientRow,
  type NewOAuthTokenRow,
  type NewSessionRow,
  type NewUserRow,
  type OAuthAuthCodeRow,
  type OAuthClientRow,
  type OAuthTokenRow,
  oauthAuthCodes,
  oauthClients,
  oauthTokens,
  type SessionRow,
  sessions,
  type UserRow,
  users,
} from "./auth.js";
export {
  type BlobRow,
  blobs,
  type NewBlobRow,
} from "./blobs.js";
export {
  type BoardCardApprovalRow,
  type BoardCardAttachmentRow,
  type BoardCardEventRow,
  type BoardCardRow,
  type BoardRow,
  boardCardApprovals,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
  type NewBoardCardApprovalRow,
  type NewBoardCardAttachmentRow,
  type NewBoardCardEventRow,
  type NewBoardCardRow,
  type NewBoardRow,
} from "./boards.js";
export {
  type FolderRow,
  folders,
  type NewFolderRow,
} from "./folders.js";
export {
  type IdempotencyKeyRow,
  idempotencyKeys,
  type NewIdempotencyKeyRow,
} from "./idempotency-keys.js";
export {
  type ArtifactInspectionRow,
  artifactInspections,
  type NewArtifactInspectionRow,
} from "./inspector.js";
export {
  type NewShareLinkRow,
  type ShareLinkRow,
  shareLinks,
} from "./share-links.js";
export {
  type ArtifactStreamSessionRow,
  artifactStreamSessions,
  type NewArtifactStreamSessionRow,
} from "./streaming.js";
export {
  type NewWorkspaceRow,
  type WorkspaceRow,
  workspaces,
} from "./workspaces.js";

export const schema = {
  workspaces,
  blobs,
  folders,
  boards,
  boardCards,
  boardCardEvents,
  boardCardAttachments,
  boardCardApprovals,
  artifacts,
  artifactVersions,
  artifactFiles,
  shareLinks,
  idempotencyKeys,
  auditEvents,
  users,
  sessions,
  apiKeys,
  oauthClients,
  oauthAuthCodes,
  oauthTokens,
  artifactStreamSessions,
  artifactInspections,
} as const;

export type DbSchema = typeof schema;
