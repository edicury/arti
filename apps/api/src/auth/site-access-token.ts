import { jwtVerify, SignJWT } from "jose";
import { sha256Token, timingSafeEqualStr } from "./password.js";

const PURPOSE = "site_access";
export const SITE_ACCESS_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** Ties a token to the password it was issued for, so changing the password revokes it. */
function passwordFingerprint(passwordHash: string): string {
  return sha256Token(passwordHash);
}

export async function mintSiteAccessToken(
  artifactId: string,
  passwordHash: string,
  secret: string,
): Promise<string> {
  return new SignJWT({ purpose: PURPOSE, artifactId, pwd: passwordFingerprint(passwordHash) })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(`${SITE_ACCESS_MAX_AGE_SECONDS}s`)
    .sign(new TextEncoder().encode(secret));
}

export async function isSiteAccessTokenValid(
  token: string,
  artifactId: string,
  passwordHash: string,
  secret: string,
): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });
    return (
      payload.purpose === PURPOSE &&
      payload.artifactId === artifactId &&
      typeof payload.pwd === "string" &&
      timingSafeEqualStr(payload.pwd, passwordFingerprint(passwordHash))
    );
  } catch {
    return false;
  }
}
