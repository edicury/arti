export interface SsrfCheckResult {
  allowed: boolean;
  reason?: string;
}

export class PreviewTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PreviewTargetError";
  }
}

function parseOrigin(rawOrigin: string): string | null {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Strict SSRF & egress allowlist for Playwright network interception.
 *
 * Allows ONLY:
 * - Requests whose exact origin matches `allowedPreviewOrigin`
 * - `data:` URLs
 * - `blob:` URLs
 *
 * All other hosts (loopback, RFC 1918 private networks, cloud metadata IPs,
 * IPv6 loopback, arbitrary public hosts, and non-HTTP schemes) are blocked.
 */
export function isAllowedInspectorRequestUrl(
  rawUrl: string,
  allowedPreviewOrigin: string,
): SsrfCheckResult {
  const expectedOrigin = parseOrigin(allowedPreviewOrigin);
  if (expectedOrigin === null) {
    return {
      allowed: false,
      reason: "Invalid allowed preview origin configuration",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      allowed: false,
      reason: "Malformed request URL",
    };
  }

  if (parsed.protocol === "data:" || parsed.protocol === "blob:") {
    return { allowed: true };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      allowed: false,
      reason: `Disallowed URL protocol: ${parsed.protocol}`,
    };
  }

  if (parsed.origin === expectedOrigin) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Blocked request to disallowed origin ${parsed.origin} (only ${expectedOrigin} is permitted)`,
  };
}

/**
 * Validates that a top-level inspection/thumbnail target URL belongs strictly
 * to `allowedPreviewOrigin` over HTTP(S).
 */
export function assertAllowedPreviewTarget(previewUrl: string, allowedPreviewOrigin: string): void {
  const expectedOrigin = parseOrigin(allowedPreviewOrigin);
  if (expectedOrigin === null) {
    throw new PreviewTargetError("Invalid allowed preview origin configuration");
  }

  let target: URL;
  try {
    target = new URL(previewUrl);
  } catch {
    throw new PreviewTargetError("Invalid previewUrl: must be a valid URL");
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new PreviewTargetError(
      `Invalid previewUrl protocol ${target.protocol}: must be http: or https:`,
    );
  }

  if (target.origin !== expectedOrigin) {
    throw new PreviewTargetError(
      `Disallowed previewUrl origin ${target.origin}: expected ${expectedOrigin}`,
    );
  }
}
