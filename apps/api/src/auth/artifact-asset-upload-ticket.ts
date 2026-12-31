import { createHash, randomUUID } from "node:crypto";
import {
  DEFAULT_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS,
  MAX_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS,
} from "@arti/shared";
import { jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../errors.js";

export const ARTIFACT_ASSET_UPLOAD_TICKET_PURPOSE = "artifact_asset_upload" as const;
export const MIN_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS = 30;

export interface MintArtifactAssetUploadTicketInput {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly actorId: string | null;
  readonly paths: readonly string[];
  readonly changeSummary: string | null;
  /** Version the upload must be based on, or null for whatever is latest. */
  readonly baseVersion: number | null;
  /** Limit on the sum of asset bytes in the upload. */
  readonly maxBytes: number;
}

/** The ticket travels in a URL, so it carries a digest of the paths instead of the list. */
export interface ArtifactAssetUploadTicketPayload
  extends Omit<MintArtifactAssetUploadTicketInput, "paths"> {
  readonly pathsSha256: string;
  readonly pathCount: number;
  readonly jti: string;
  readonly exp: number;
}

export interface MintedArtifactAssetUploadTicket {
  readonly ticket: string;
  readonly expiresAt: string;
  readonly jti: string;
}

/** Digest of a set of normalized paths, independent of their order. */
export function digestUploadPaths(paths: Iterable<string>): string {
  return createHash("sha256")
    .update(JSON.stringify(Array.from(paths).sort()))
    .digest("hex");
}

export async function mintArtifactAssetUploadTicket(
  input: MintArtifactAssetUploadTicketInput,
  secret: string,
  ttlSeconds = DEFAULT_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS,
): Promise<MintedArtifactAssetUploadTicket> {
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < MIN_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS ||
    ttlSeconds > MAX_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS
  ) {
    throw new RangeError(
      `Asset upload ticket TTL must be an integer between ${MIN_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS} and ${MAX_ARTIFACT_ASSET_UPLOAD_TICKET_TTL_SECONDS} seconds`,
    );
  }
  if (!Number.isInteger(input.maxBytes) || input.maxBytes <= 0) {
    throw new RangeError("Asset upload ticket maxBytes must be a positive integer");
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = nowSeconds + ttlSeconds;
  const jti = randomUUID();

  const ticket = await new SignJWT({
    purpose: ARTIFACT_ASSET_UPLOAD_TICKET_PURPOSE,
    workspaceId: input.workspaceId,
    artifactId: input.artifactId,
    actorId: input.actorId,
    pathsSha256: digestUploadPaths(input.paths),
    pathCount: input.paths.length,
    changeSummary: input.changeSummary,
    baseVersion: input.baseVersion,
    maxBytes: input.maxBytes,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setJti(jti)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(expSeconds)
    .sign(new TextEncoder().encode(secret));

  return { ticket, expiresAt: new Date(expSeconds * 1000).toISOString(), jti };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export async function verifyArtifactAssetUploadTicket(
  ticket: string,
  secret: string,
): Promise<ArtifactAssetUploadTicketPayload> {
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(ticket, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });
    payload = verified.payload;
  } catch {
    throw unauthorized("Invalid or expired asset upload ticket");
  }

  const { purpose, workspaceId, artifactId, actorId, changeSummary, maxBytes, jti, exp } = payload;
  const { pathsSha256, pathCount } = payload;
  const baseVersion = payload.baseVersion ?? null;

  if (
    purpose !== ARTIFACT_ASSET_UPLOAD_TICKET_PURPOSE ||
    !isNonEmptyString(workspaceId) ||
    !isNonEmptyString(artifactId) ||
    (actorId !== null && !isNonEmptyString(actorId)) ||
    !isNonEmptyString(pathsSha256) ||
    typeof pathCount !== "number" ||
    (changeSummary !== null && typeof changeSummary !== "string") ||
    (baseVersion !== null && typeof baseVersion !== "number") ||
    typeof maxBytes !== "number" ||
    !Number.isInteger(maxBytes) ||
    maxBytes <= 0 ||
    !isNonEmptyString(jti) ||
    typeof exp !== "number" ||
    !Number.isFinite(exp)
  ) {
    throw unauthorized("Invalid asset upload ticket claims");
  }

  return {
    workspaceId,
    artifactId,
    actorId,
    pathsSha256,
    pathCount,
    changeSummary,
    baseVersion,
    maxBytes,
    jti,
    exp,
  };
}
