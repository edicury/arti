import { jwtVerify, SignJWT } from "jose";

export const PREVIEW_TOKEN_PURPOSE = "preview" as const;

export interface PreviewCapabilityClaims {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly workspaceId: string;
}

export class PreviewTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PreviewTokenError";
  }
}

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function verifyPreviewCapabilityToken(
  token: string,
  secret: string,
): Promise<PreviewCapabilityClaims> {
  if (token.trim().length === 0) {
    throw new PreviewTokenError("Preview token is required");
  }

  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ["HS256"],
    });

    const purpose = payload.purpose;
    if (purpose !== PREVIEW_TOKEN_PURPOSE) {
      throw new PreviewTokenError("Invalid preview token purpose");
    }

    const artifactId = payload.artifactId;
    const versionNumber = payload.versionNumber;
    const workspaceId = payload.workspaceId;

    if (
      typeof artifactId !== "string" ||
      artifactId.length === 0 ||
      typeof versionNumber !== "number" ||
      !Number.isInteger(versionNumber) ||
      versionNumber <= 0 ||
      typeof workspaceId !== "string" ||
      workspaceId.length === 0
    ) {
      throw new PreviewTokenError("Invalid preview token claims");
    }

    return {
      artifactId,
      versionNumber,
      workspaceId,
    };
  } catch (err) {
    if (err instanceof PreviewTokenError) {
      throw err;
    }
    throw new PreviewTokenError("Invalid or expired preview token");
  }
}

export const ASSET_TOKEN_PURPOSE = "preview_asset" as const;

/**
 * Asset tokens stay byte-identical for a whole window, so image URLs do too and the browser can
 * reuse what it has cached. A token is valid for one to two windows.
 */
export const ASSET_TOKEN_WINDOW_SECONDS = 12 * 60 * 60;

/** Covers only the internal request that a verified asset token leads to. */
const UPSTREAM_TOKEN_TTL_SECONDS = 60;

export interface AssetTokenClaims extends PreviewCapabilityClaims {
  /** Whether the token opens text files too, or only images. */
  readonly allFiles: boolean;
}

export async function mintAssetToken(
  claims: AssetTokenClaims,
  secret: string,
  nowMs = Date.now(),
): Promise<string> {
  const window = Math.floor(nowMs / 1000 / ASSET_TOKEN_WINDOW_SECONDS);
  // No issued-at claim: it would make every token different.
  return new SignJWT({
    purpose: ASSET_TOKEN_PURPOSE,
    artifactId: claims.artifactId,
    versionNumber: claims.versionNumber,
    workspaceId: claims.workspaceId,
    allFiles: claims.allFiles,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setExpirationTime((window + 2) * ASSET_TOKEN_WINDOW_SECONDS)
    .sign(encodeSecret(secret));
}

export async function verifyAssetToken(token: string, secret: string): Promise<AssetTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), { algorithms: ["HS256"] });
    const { purpose, artifactId, versionNumber, workspaceId, allFiles } = payload;
    if (
      purpose === ASSET_TOKEN_PURPOSE &&
      typeof artifactId === "string" &&
      typeof versionNumber === "number" &&
      typeof workspaceId === "string" &&
      typeof allFiles === "boolean"
    ) {
      return { artifactId, versionNumber, workspaceId, allFiles };
    }
  } catch {
    // Reported below, without saying which check failed.
  }
  throw new PreviewTokenError("Invalid or expired asset token");
}

/** Short-lived preview token for the API, which does not accept asset tokens. */
export async function mintUpstreamPreviewToken(
  claims: PreviewCapabilityClaims,
  secret: string,
): Promise<string> {
  return new SignJWT({
    purpose: PREVIEW_TOKEN_PURPOSE,
    artifactId: claims.artifactId,
    versionNumber: claims.versionNumber,
    workspaceId: claims.workspaceId,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(`${UPSTREAM_TOKEN_TTL_SECONDS}s`)
    .sign(encodeSecret(secret));
}
