import { API_SCOPES, type ApiScope } from "@arti/shared";
import { jwtVerify, SignJWT } from "jose";
import { unauthorized } from "../errors.js";

export const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 900;

export interface AccessTokenPayload {
  readonly userId: string;
  readonly workspaceId: string;
  readonly email: string;
  readonly name: string;
  readonly scopes: readonly ApiScope[];
}

const VALID_SCOPE_SET: ReadonlySet<string> = new Set(API_SCOPES);

function isApiScope(value: unknown): value is ApiScope {
  return typeof value === "string" && VALID_SCOPE_SET.has(value);
}

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signAccessToken(
  payload: AccessTokenPayload,
  secret: string,
  ttlSeconds = DEFAULT_ACCESS_TOKEN_TTL_SECONDS,
): Promise<string> {
  return new SignJWT({
    workspaceId: payload.workspaceId,
    email: payload.email,
    name: payload.name,
    scopes: [...payload.scopes],
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(encodeSecret(secret));
}

export async function verifyAccessToken(
  token: string,
  secret: string,
): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ["HS256"],
    });

    const userId = payload.sub;
    const workspaceId = payload.workspaceId;
    const email = payload.email;
    const name = payload.name;
    const rawScopes = payload.scopes;

    if (
      typeof userId !== "string" ||
      userId.length === 0 ||
      typeof workspaceId !== "string" ||
      workspaceId.length === 0 ||
      typeof email !== "string" ||
      email.length === 0 ||
      typeof name !== "string" ||
      !Array.isArray(rawScopes)
    ) {
      throw unauthorized("Invalid access token claims");
    }

    const scopes = rawScopes.filter(isApiScope);
    if (scopes.length !== rawScopes.length) {
      throw unauthorized("Invalid access token scopes");
    }

    return {
      userId,
      workspaceId,
      email,
      name,
      scopes,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AppError") {
      throw err;
    }
    throw unauthorized("Invalid or expired access token");
  }
}
