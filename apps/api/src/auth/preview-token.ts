import { jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../errors.js";

export const DEFAULT_PREVIEW_TOKEN_TTL_SECONDS = 300;
export const MAX_PREVIEW_TOKEN_TTL_SECONDS = 300;

export interface PreviewTokenPayload {
  readonly purpose: "preview";
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly workspaceId: string;
}

export interface MintPreviewTokenInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly workspaceId: string;
}

export interface MintedPreviewToken {
  readonly token: string;
  readonly expiresAt: string;
}

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function mintPreviewToken(
  input: MintPreviewTokenInput,
  secret: string,
  ttlSeconds = DEFAULT_PREVIEW_TOKEN_TTL_SECONDS,
): Promise<MintedPreviewToken> {
  if (
    !Number.isFinite(ttlSeconds) ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds <= 0 ||
    ttlSeconds > MAX_PREVIEW_TOKEN_TTL_SECONDS
  ) {
    throw new RangeError(
      `Preview token TTL must be a positive integer <= ${MAX_PREVIEW_TOKEN_TTL_SECONDS} seconds`,
    );
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = nowSeconds + ttlSeconds;

  const token = await new SignJWT({
    purpose: "preview",
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
    workspaceId: input.workspaceId,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(nowSeconds)
    .setExpirationTime(expSeconds)
    .sign(encodeSecret(secret));

  return {
    token,
    expiresAt: new Date(expSeconds * 1000).toISOString(),
  };
}

export async function verifyPreviewToken(
  token: string,
  secret: string,
): Promise<PreviewTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ["HS256"],
    });

    const purpose = payload.purpose;
    const artifactId = payload.artifactId;
    const versionNumber = payload.versionNumber;
    const workspaceId = payload.workspaceId;

    if (
      purpose !== "preview" ||
      typeof artifactId !== "string" ||
      artifactId.length === 0 ||
      typeof versionNumber !== "number" ||
      !Number.isInteger(versionNumber) ||
      versionNumber < 1 ||
      typeof workspaceId !== "string" ||
      workspaceId.length === 0
    ) {
      throw unauthorized("Invalid preview token claims");
    }

    return {
      purpose: "preview",
      artifactId,
      versionNumber,
      workspaceId,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AppError") {
      throw err;
    }
    throw unauthorized("Invalid or expired preview token");
  }
}
