import { decodeJwt, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREVIEW_TOKEN_TTL_SECONDS,
  MAX_PREVIEW_TOKEN_TTL_SECONDS,
  mintPreviewToken,
  verifyPreviewToken,
} from "./preview-token.js";

const TEST_SECRET = "test-api-preview-token-secret-must-be-at-least-32-bytes";

describe("apps/api preview capability token", () => {
  it("mints HS256 preview tokens with default TTL <= 300s and exact claims", async () => {
    const { token, expiresAt } = await mintPreviewToken(
      {
        artifactId: "art_01test123456",
        versionNumber: 3,
        workspaceId: "ws_01test123456",
      },
      TEST_SECRET,
    );

    const decoded = decodeJwt(token);
    expect(typeof decoded.iat).toBe("number");
    expect(typeof decoded.exp).toBe("number");
    const ttl = (decoded.exp as number) - (decoded.iat as number);
    expect(ttl).toBe(DEFAULT_PREVIEW_TOKEN_TTL_SECONDS);
    expect(ttl).toBeLessThanOrEqual(MAX_PREVIEW_TOKEN_TTL_SECONDS);
    expect(expiresAt).toBe(new Date((decoded.exp as number) * 1000).toISOString());

    const verified = await verifyPreviewToken(token, TEST_SECRET);
    expect(verified).toEqual({
      purpose: "preview",
      artifactId: "art_01test123456",
      versionNumber: 3,
      workspaceId: "ws_01test123456",
    });
  });

  it("rejects TTL > 300s, <= 0, or non-integer values", async () => {
    const input = {
      artifactId: "art_01test123456",
      versionNumber: 1,
      workspaceId: "ws_01test123456",
    };

    await expect(mintPreviewToken(input, TEST_SECRET, 301)).rejects.toThrow(RangeError);
    await expect(mintPreviewToken(input, TEST_SECRET, 0)).rejects.toThrow(RangeError);
    await expect(mintPreviewToken(input, TEST_SECRET, -10)).rejects.toThrow(RangeError);
    await expect(mintPreviewToken(input, TEST_SECRET, 12.5)).rejects.toThrow(RangeError);
    await expect(mintPreviewToken(input, TEST_SECRET, Number.NaN)).rejects.toThrow(RangeError);
  });

  it("rejects expired, wrong-secret, wrong-purpose, and malformed-claim tokens", async () => {
    const secretBytes = new TextEncoder().encode(TEST_SECRET);
    const nowSeconds = Math.floor(Date.now() / 1000);

    const expiredToken = await new SignJWT({
      purpose: "preview",
      artifactId: "art_01test123456",
      versionNumber: 1,
      workspaceId: "ws_01test123456",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(nowSeconds - 120)
      .setExpirationTime(nowSeconds - 10)
      .sign(secretBytes);

    await expect(verifyPreviewToken(expiredToken, TEST_SECRET)).rejects.toThrow(
      /invalid or expired/i,
    );

    const { token: validToken } = await mintPreviewToken(
      {
        artifactId: "art_01test123456",
        versionNumber: 1,
        workspaceId: "ws_01test123456",
      },
      TEST_SECRET,
    );

    await expect(
      verifyPreviewToken(validToken, "different-secret-32-bytes-long-000"),
    ).rejects.toThrow(/invalid or expired/i);

    const wrongPurposeToken = await new SignJWT({
      purpose: "access",
      artifactId: "art_01test123456",
      versionNumber: 1,
      workspaceId: "ws_01test123456",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + 60)
      .sign(secretBytes);

    await expect(verifyPreviewToken(wrongPurposeToken, TEST_SECRET)).rejects.toThrow(
      /invalid preview token claims/i,
    );

    const missingWorkspaceToken = await new SignJWT({
      purpose: "preview",
      artifactId: "art_01test123456",
      versionNumber: 1,
      workspaceId: "",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + 60)
      .sign(secretBytes);

    await expect(verifyPreviewToken(missingWorkspaceToken, TEST_SECRET)).rejects.toThrow(
      /invalid preview token claims/i,
    );
  });
});
