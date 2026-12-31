import {
  artifactPreviewOrigin,
  isOpaquePreviewUrl,
  type PublicSiteResponse,
  parsePreviewHost,
} from "@arti/shared";
import type { Context, MiddlewareHandler } from "hono";
import type { PreviewConfig } from "./config.js";
import { generateNonce } from "./csp.js";
import { PreviewFetchError, type PreviewFetcher } from "./fetcher.js";
import { escapeHtml } from "./renderers/sanitize.js";

const ARTIFACT_PATH_RE = /^\/p\/([^/]+)\//;
const SHARE_PATH_RE = /^\/(?:s|embed)\/([^/]+)/;

const OPAQUE_SANDBOX =
  "sandbox allow-scripts allow-forms allow-downloads allow-popups allow-modals";

/** Pages at site addresses frame share pages, so they must be allowed to when embeds are off. */
export function shareFrameAncestors(config: PreviewConfig): string {
  if (config.allowPublicEmbeds) {
    return "*";
  }
  return config.previewIsolation && config.sitesOrigin !== undefined
    ? `${config.webOrigin} ${config.sitesOrigin.replace("://", "://*.")}`
    : config.webOrigin;
}

function notFound(c: Context): Response {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return c.text("Not found", 404);
}

/** Page at a site address. It holds no artifact code, only a frame around it. */
function renderSitePage(c: Context, config: PreviewConfig, site: PublicSiteResponse): Response {
  const origin = artifactPreviewOrigin(config.previewOrigin, site.artifactId);
  if (origin === null) {
    return notFound(c);
  }
  const nonce = generateNonce();
  const frameUrl = JSON.stringify(`${origin}/s/${encodeURIComponent(site.slug)}`);
  c.header(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      `frame-src ${origin}`,
      `script-src 'nonce-${nonce}'`,
      "style-src 'unsafe-inline'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${config.allowPublicEmbeds ? "*" : config.webOrigin}`,
    ].join("; "),
  );
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Cache-Control", "public, max-age=60");
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(site.title)}</title>
  <style>html, body { margin: 0; height: 100%; } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
</head>
<body>
  <iframe id="artifact" title="${escapeHtml(site.title)}" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals"></iframe>
  <script nonce="${nonce}">document.getElementById("artifact").src = ${frameUrl} + location.search + location.hash;</script>
</body>
</html>`);
}

/**
 * Keeps each artifact on its own origin when isolation is enabled. Artifact pages requested on the
 * shared origin are redirected or, with ?opaque=1, forced into an opaque origin by their CSP. An
 * artifact's origin never serves anything that belongs to another artifact. Hosts outside
 * previewOrigin and sitesOrigin, such as the inspector's internal one, are left alone.
 */
export function createIsolationMiddleware(
  config: PreviewConfig,
  fetcher: PreviewFetcher,
): MiddlewareHandler {
  return async (c, next) => {
    const url = new URL(c.req.url);
    const host = parsePreviewHost(config, url.host);
    if (host.kind === "other") {
      return next();
    }
    if (host.kind === "unknown") {
      return notFound(c);
    }

    try {
      if (host.kind === "site") {
        const site = url.pathname === "/" ? await fetcher.fetchSite(host.label) : null;
        return site === null ? notFound(c) : renderSitePage(c, config, site);
      }

      const slug = SHARE_PATH_RE.exec(url.pathname)?.[1];
      const artifactId =
        slug === undefined
          ? ARTIFACT_PATH_RE.exec(`${url.pathname}/`)?.[1]
          : ((await fetcher.fetchShareArtifactId(decodeURIComponent(slug))) ?? undefined);

      if (host.kind === "artifact") {
        const servesArtifact = slug !== undefined || url.pathname.startsWith("/p/");
        if (servesArtifact && artifactId !== host.artifactId) {
          return notFound(c);
        }
        c.header("Origin-Agent-Cluster", "?1");
        return next();
      }

      if (slug === undefined && !url.pathname.startsWith("/p/")) {
        return next();
      }
      const origin =
        artifactId === undefined ? null : artifactPreviewOrigin(config.previewOrigin, artifactId);
      if (origin !== null && !isOpaquePreviewUrl(url) && !url.pathname.includes("/assets/")) {
        c.header("Cache-Control", "no-store");
        c.header("Referrer-Policy", "no-referrer");
        return c.redirect(`${origin}${url.pathname}${url.search}`, 302);
      }
    } catch (err) {
      if (err instanceof PreviewFetchError || err instanceof URIError) {
        return notFound(c);
      }
      throw err;
    }

    await next();
    const csp = c.res.headers.get("content-security-policy");
    c.res.headers.set(
      "Content-Security-Policy",
      csp === null ? OPAQUE_SANDBOX : `${csp}; ${OPAQUE_SANDBOX}`,
    );
  };
}
