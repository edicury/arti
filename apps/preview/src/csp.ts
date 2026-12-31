import { randomBytes } from "node:crypto";
import type { ArtifactMimeType } from "@arti/shared";
import type { Context } from "hono";

export interface BuildCspOptions {
  readonly nonce: string;
  readonly frameAncestors: string;
  readonly cdnBaseUrl?: string | undefined;
  /** The page has a <base> injected by a renderer. HTML artifacts always allow one. */
  readonly hasAssetBase?: boolean | undefined;
}

function normalizeCspOrigin(rawUrl: string | undefined, fallback: string): string {
  if (rawUrl === undefined || rawUrl.trim().length === 0) {
    return fallback;
  }
  try {
    return new URL(rawUrl).origin;
  } catch {
    return rawUrl.trim().replace(/\/+$/, "");
  }
}

export function generateNonce(): string {
  return randomBytes(16).toString("base64");
}

export function buildCspHeader(mimeType: ArtifactMimeType, opts: BuildCspOptions): string {
  const isReactOrMdx = mimeType === "application/vnd.arti.react" || mimeType === "text/mdx";
  const isVegaLite = mimeType === "application/vnd.arti.vega-lite";
  const isHtml = mimeType === "text/html";

  const scriptSources: string[] = [];
  if (isHtml) {
    const cdnOrigin = normalizeCspOrigin(opts.cdnBaseUrl, "https://esm.sh");
    scriptSources.push("'self'", "'unsafe-inline'", "blob:", cdnOrigin);
    if (cdnOrigin !== "https://cdn.jsdelivr.net") {
      scriptSources.push("https://cdn.jsdelivr.net");
    }
  } else {
    scriptSources.push(`'nonce-${opts.nonce}'`);
    if (isReactOrMdx) {
      const cdnOrigin = normalizeCspOrigin(opts.cdnBaseUrl, "https://esm.sh");
      scriptSources.push("'self'", cdnOrigin);
      if (cdnOrigin !== "https://cdn.jsdelivr.net") {
        scriptSources.push("https://cdn.jsdelivr.net");
      }
      scriptSources.push("blob:");
    } else if (mimeType === "text/vnd.mermaid" || isVegaLite) {
      scriptSources.push("https://cdn.jsdelivr.net");
    }
  }

  const directives = [
    "default-src 'none'",
    isHtml || opts.hasAssetBase === true ? "base-uri 'self'" : "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    `frame-ancestors ${opts.frameAncestors}`,
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https:",
    "connect-src 'none'",
  ];

  return directives.join("; ");
}

export function applySecurityHeaders(c: Context, csp: string): void {
  c.header("Content-Security-Policy", csp);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("Cross-Origin-Resource-Policy", "cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("X-Robots-Tag", "noindex, nofollow");
}
