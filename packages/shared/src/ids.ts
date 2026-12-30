import { z } from "zod";

const CROCKFORD_BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";
const ULID_TIME_LEN = 10;
const ULID_RANDOM_LEN = 16;
const ULID_PATTERN = "[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}";

export const ID_PREFIXES = {
  artifact: "art",
  version: "ver",
  workspace: "wks",
  shareLink: "shr",
  auditEvent: "aud",
  user: "usr",
  session: "ses",
  apiKey: "key",
  oauthToken: "oat",
  oauthClient: "ocl",
  streamSession: "str",
  inspection: "ins",
  folder: "fld",
  board: "brd",
  boardCard: "crd",
  boardCardEvent: "cev",
  boardCardApproval: "apr",
  attachment: "att",
} as const;

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES];

/**
 * Generates a 26-character lexicographically sortable Crockford Base32 ULID
 * using `globalThis.crypto.getRandomValues` (browser and Node compatible).
 */
export function generateUlid(now: number = Date.now()): string {
  if (!Number.isInteger(now) || now < 0 || now > 0xffff_ffff_ffff) {
    throw new RangeError("ULID timestamp must be an integer between 0 and 2^48 - 1");
  }

  let remainingTime = now;
  const timeChars = new Array<string>(ULID_TIME_LEN);
  for (let i = ULID_TIME_LEN - 1; i >= 0; i--) {
    timeChars[i] = CROCKFORD_BASE32.charAt(remainingTime % 32);
    remainingTime = Math.floor(remainingTime / 32);
  }

  const randomBytes = new Uint8Array(ULID_RANDOM_LEN);
  globalThis.crypto.getRandomValues(randomBytes);

  const randomChars = new Array<string>(ULID_RANDOM_LEN);
  for (let i = 0; i < ULID_RANDOM_LEN; i++) {
    const byte = randomBytes[i] ?? 0;
    randomChars[i] = CROCKFORD_BASE32.charAt(byte & 31);
  }

  return `${timeChars.join("")}${randomChars.join("")}`;
}

export const artifactIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.artifact}_${ULID_PATTERN}$`), "Invalid artifact ID");

export const versionIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.version}_${ULID_PATTERN}$`), "Invalid version ID");

export const workspaceIdSchema = z
  .string()
  .regex(
    new RegExp(`^${ID_PREFIXES.workspace}_(?:local|${ULID_PATTERN})$`),
    "Invalid workspace ID",
  );

export const shareLinkIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.shareLink}_${ULID_PATTERN}$`), "Invalid share link ID");

export const auditEventIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.auditEvent}_${ULID_PATTERN}$`), "Invalid audit event ID");

export const userIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.user}_${ULID_PATTERN}$`), "Invalid user ID");

export const sessionIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.session}_${ULID_PATTERN}$`), "Invalid session ID");

export const apiKeyIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.apiKey}_${ULID_PATTERN}$`), "Invalid API key ID");

export const oauthTokenIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.oauthToken}_${ULID_PATTERN}$`), "Invalid OAuth token ID");

export const oauthClientIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.oauthClient}_${ULID_PATTERN}$`), "Invalid OAuth client ID");

export const streamSessionIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.streamSession}_${ULID_PATTERN}$`), "Invalid stream session ID");

export const inspectionIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.inspection}_${ULID_PATTERN}$`), "Invalid inspection ID");

export const folderIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.folder}_${ULID_PATTERN}$`), "Invalid folder ID");

export const boardIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.board}_${ULID_PATTERN}$`), "Invalid board ID");

export const boardCardIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.boardCard}_${ULID_PATTERN}$`), "Invalid board card ID");

export const boardCardEventIdSchema = z
  .string()
  .regex(
    new RegExp(`^${ID_PREFIXES.boardCardEvent}_${ULID_PATTERN}$`),
    "Invalid board card event ID",
  );

export const boardCardApprovalIdSchema = z
  .string()
  .regex(
    new RegExp(`^${ID_PREFIXES.boardCardApproval}_${ULID_PATTERN}$`),
    "Invalid board card approval ID",
  );

export const attachmentIdSchema = z
  .string()
  .regex(new RegExp(`^${ID_PREFIXES.attachment}_${ULID_PATTERN}$`), "Invalid attachment ID");

export type ArtifactId = z.infer<typeof artifactIdSchema>;
export type VersionId = z.infer<typeof versionIdSchema>;
export type WorkspaceId = z.infer<typeof workspaceIdSchema>;
export type ShareLinkId = z.infer<typeof shareLinkIdSchema>;
export type AuditEventId = z.infer<typeof auditEventIdSchema>;
export type UserId = z.infer<typeof userIdSchema>;
export type SessionId = z.infer<typeof sessionIdSchema>;
export type ApiKeyId = z.infer<typeof apiKeyIdSchema>;
export type OAuthTokenId = z.infer<typeof oauthTokenIdSchema>;
export type OAuthClientId = z.infer<typeof oauthClientIdSchema>;
export type StreamSessionId = z.infer<typeof streamSessionIdSchema>;
export type InspectionId = z.infer<typeof inspectionIdSchema>;
export type FolderId = z.infer<typeof folderIdSchema>;
export type BoardId = z.infer<typeof boardIdSchema>;
export type BoardCardId = z.infer<typeof boardCardIdSchema>;
export type BoardCardEventId = z.infer<typeof boardCardEventIdSchema>;
export type BoardCardApprovalId = z.infer<typeof boardCardApprovalIdSchema>;
export type AttachmentId = z.infer<typeof attachmentIdSchema>;

export function createArtifactId(now?: number): ArtifactId {
  return `${ID_PREFIXES.artifact}_${generateUlid(now)}`;
}

export function createVersionId(now?: number): VersionId {
  return `${ID_PREFIXES.version}_${generateUlid(now)}`;
}

export function createWorkspaceId(now?: number): WorkspaceId {
  return `${ID_PREFIXES.workspace}_${generateUlid(now)}`;
}

export function createShareLinkId(now?: number): ShareLinkId {
  return `${ID_PREFIXES.shareLink}_${generateUlid(now)}`;
}

export function createAuditEventId(now?: number): AuditEventId {
  return `${ID_PREFIXES.auditEvent}_${generateUlid(now)}`;
}

export function createUserId(now?: number): UserId {
  return `${ID_PREFIXES.user}_${generateUlid(now)}`;
}

export function createSessionId(now?: number): SessionId {
  return `${ID_PREFIXES.session}_${generateUlid(now)}`;
}

export function createApiKeyId(now?: number): ApiKeyId {
  return `${ID_PREFIXES.apiKey}_${generateUlid(now)}`;
}

export function createOAuthTokenId(now?: number): OAuthTokenId {
  return `${ID_PREFIXES.oauthToken}_${generateUlid(now)}`;
}

export function createOAuthClientId(now?: number): OAuthClientId {
  return `${ID_PREFIXES.oauthClient}_${generateUlid(now)}`;
}

export function createStreamSessionId(now?: number): StreamSessionId {
  return `${ID_PREFIXES.streamSession}_${generateUlid(now)}`;
}

export function createInspectionId(now?: number): InspectionId {
  return `${ID_PREFIXES.inspection}_${generateUlid(now)}`;
}

export function createFolderId(now?: number): FolderId {
  return `${ID_PREFIXES.folder}_${generateUlid(now)}`;
}

export function createBoardId(now?: number): BoardId {
  return `${ID_PREFIXES.board}_${generateUlid(now)}`;
}

export function createBoardCardId(now?: number): BoardCardId {
  return `${ID_PREFIXES.boardCard}_${generateUlid(now)}`;
}

export function createBoardCardEventId(now?: number): BoardCardEventId {
  return `${ID_PREFIXES.boardCardEvent}_${generateUlid(now)}`;
}

export function createBoardCardApprovalId(now?: number): BoardCardApprovalId {
  return `${ID_PREFIXES.boardCardApproval}_${generateUlid(now)}`;
}

export function createAttachmentId(now?: number): AttachmentId {
  return `${ID_PREFIXES.attachment}_${generateUlid(now)}`;
}
