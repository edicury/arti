import { jwtVerify } from "jose";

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
