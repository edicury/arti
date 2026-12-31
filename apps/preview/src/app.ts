import { createHash, timingSafeEqual } from "node:crypto";
import { getShadcnModuleSource, MemoryLruCompileCache } from "@arti/compiler";
import {
  formatHealthzPayload,
  MetricsRegistry,
  normalizeVfsPath,
  PROMETHEUS_CONTENT_TYPE,
  VfsPathError,
} from "@arti/shared";
import { type Context, Hono } from "hono";
import { buildPrivateFrameAncestors, type PreviewConfig } from "./config.js";
import { applySecurityHeaders, buildCspHeader, generateNonce } from "./csp.js";
import { PreviewFetchError, type PreviewFetcher } from "./fetcher.js";
import { createIsolationMiddleware, shareFrameAncestors } from "./isolation.js";
import { buildBridgeScript } from "./renderers/bridge-script.js";
import { renderErrorDocument } from "./renderers/core.js";
import { renderArtifact } from "./renderers/registry.js";
import {
  type AssetTokenClaims,
  mintAssetToken,
  mintUpstreamPreviewToken,
  PreviewTokenError,
  verifyAssetToken,
  verifyPreviewCapabilityToken,
} from "./token.js";

export interface CreatePreviewAppOptions {
  readonly config: PreviewConfig;
  readonly fetcher: PreviewFetcher;
  readonly cdnBaseUrl?: string | undefined;
}

const POSITIVE_INT_REGEX = /^[1-9]\d*$/;
const PREVIEW_VERSION = "0.1.0";
const TOKEN_QUERY_PARAM_RE = /([?&]token=)[^&\s#]+/gi;
const TOKEN_PATH_SEGMENT_RE = /(\/p\/[^/\s?#]+\/[^/\s?#]+\/t\/)[^/\s?#"'<>]+/gi;

export function redactPreviewTokenFromText(input: string): string {
  return input
    .replace(TOKEN_QUERY_PARAM_RE, "$1[REDACTED]")
    .replace(TOKEN_PATH_SEGMENT_RE, "$1[REDACTED]");
}

function isAuthorizedMetricsRequest(
  authHeader: string | undefined,
  expectedToken: string,
): boolean {
  if (authHeader === undefined) {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  const provided = match?.[1];
  if (provided === undefined || provided.length === 0) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function parseVersionParam(raw: string | undefined): number | null {
  if (raw === undefined || !POSITIVE_INT_REGEX.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

function decodeAndNormalizeAssetPath(rawPath: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw new VfsPathError("Malformed percent-encoding in asset path");
  }
  return normalizeVfsPath(decoded);
}

function parseThemeQuery(raw: string | undefined): "light" | "dark" | undefined {
  if (raw === "light" || raw === "dark") {
    return raw;
  }
  return undefined;
}

function parseChromeQuery(raw: string | undefined): "none" | "minimal" {
  if (raw === "minimal") {
    return "minimal";
  }
  return "none";
}

function renderHtmlError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 500 | 502,
  params: {
    readonly title: string;
    readonly message: string;
    readonly frameAncestors: string;
    readonly targetOrigin: string;
    readonly allowedOrigins?: readonly string[] | undefined;
    readonly artifactId: string;
    readonly versionNumber: number;
  },
): Response {
  const nonce = generateNonce();
  const csp = buildCspHeader("text/html", { nonce, frameAncestors: params.frameAncestors });
  applySecurityHeaders(c, csp);
  c.header("Cache-Control", "no-store");
  const html = renderErrorDocument({
    title: params.title,
    message: params.message,
    nonce,
    targetOrigin: params.targetOrigin,
    allowedOrigins: params.allowedOrigins,
    artifactId: params.artifactId,
    versionNumber: params.versionNumber,
  });
  return c.html(html, status);
}

export function createPreviewApp(options: CreatePreviewAppOptions): Hono {
  const { config, fetcher, cdnBaseUrl } = options;
  const app = new Hono();
  const compileCache = new MemoryLruCompileCache();
  const startedAtMs = Date.now();
  const metrics = new MetricsRegistry();

  const normalizedWebOrigin = config.webOrigin.replace(/\/+$/, "");
  const privateFrameAncestorList = buildPrivateFrameAncestors(config);
  // Private sites frame private previews from their own address.
  const privateFrameAncestors = [
    ...privateFrameAncestorList,
    ...(config.previewIsolation && config.sitesOrigin !== undefined
      ? [config.sitesOrigin.replace("://", "://*.")]
      : []),
  ].join(" ");

  app.onError((err, c) => {
    const safeUrl = redactPreviewTokenFromText(c.req.url);
    const safeMessage = redactPreviewTokenFromText(
      err instanceof Error ? err.message : String(err),
    );
    console.error(
      JSON.stringify({
        level: "error",
        service: "preview",
        method: c.req.method,
        url: safeUrl,
        error: safeMessage,
      }),
    );

    if (c.req.path.startsWith("/p/") && !c.req.path.includes("/assets/")) {
      const segments = c.req.path.split("/").filter((s) => s.length > 0);
      const artifactId = segments[1] ?? "";
      const versionNumber = parseVersionParam(segments[2]) ?? 0;
      return renderHtmlError(c, 500, {
        title: "Preview error",
        message: "An unexpected error occurred while rendering this preview.",
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber,
      });
    }

    c.header("Cache-Control", "no-store");
    return c.json(
      { error: { code: "INTERNAL_ERROR", message: "An unexpected preview error occurred" } },
      500,
    );
  });

  app.use("*", async (c, next) => {
    const reqOrigin = c.req.header("Origin");
    const isAllowedExportOrigin = reqOrigin !== undefined && reqOrigin === normalizedWebOrigin;
    if (c.req.method === "OPTIONS" && isAllowedExportOrigin) {
      c.header("Access-Control-Allow-Origin", normalizedWebOrigin);
      c.header("Access-Control-Allow-Methods", "GET, OPTIONS");
      c.header("Access-Control-Allow-Headers", "X-Preview-Token");
      c.header("Vary", "Origin");
      return c.body(null, 204);
    }
    const start = Date.now();
    await next();
    if (isAllowedExportOrigin && (c.req.path.startsWith("/p/") || c.req.path.startsWith("/s/"))) {
      c.header("Access-Control-Allow-Origin", normalizedWebOrigin);
      c.header("Vary", "Origin");
    }
    const durationMs = Date.now() - start;
    metrics.incCounter(
      "arti_http_requests_total",
      { service: "preview", method: c.req.method, status: String(c.res.status) },
      1,
      "Total HTTP requests handled",
    );
    metrics.observeDurationMs(
      "arti_http_request_duration_ms",
      durationMs,
      { service: "preview", method: c.req.method },
      "HTTP request duration in milliseconds",
    );
  });

  if (config.previewIsolation) {
    app.use("*", createIsolationMiddleware(config, fetcher));
  }

  app.get("/health", (c) => {
    return c.json({ status: "ok", service: "preview" }, 200);
  });

  app.get("/healthz", (c) => {
    return c.json(
      formatHealthzPayload({ service: "preview", version: PREVIEW_VERSION, startedAtMs }),
      200,
    );
  });

  app.get("/readyz", (c) => {
    return c.json({ status: "ok", service: "preview" }, 200);
  });

  app.get("/metrics", (c) => {
    const expectedToken = process.env.METRICS_TOKEN?.trim();
    if (expectedToken !== undefined && expectedToken.length > 0) {
      if (!isAuthorizedMetricsRequest(c.req.header("Authorization"), expectedToken)) {
        return c.json(
          { error: { code: "UNAUTHORIZED", message: "Invalid or missing metrics bearer token" } },
          401,
        );
      }
    }
    return c.body(metrics.renderPrometheus(), 200, {
      "Content-Type": PROMETHEUS_CONTENT_TYPE,
    });
  });

  app.get("/_arti/ui/:module", (c) => {
    const rawModule = c.req.param("module");
    const moduleName = rawModule.endsWith(".js") ? rawModule.slice(0, -3) : rawModule;
    const source = getShadcnModuleSource(moduleName);

    if (source === null) {
      return c.json(
        { error: { code: "NOT_FOUND", message: `Unknown UI virtual module: ${moduleName}` } },
        404,
      );
    }

    c.header("Content-Type", "application/javascript; charset=utf-8");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Resource-Policy", "cross-origin");
    c.header("Cache-Control", "public, max-age=31536000, immutable");
    return c.body(source, 200);
  });

  app.get("/_arti/runtime/bridge.js", (c) => {
    const artifactId = c.req.query("artifactId") ?? "";
    const versionParam = parseVersionParam(c.req.query("version")) ?? 0;
    const script = buildBridgeScript({
      targetOrigin: normalizedWebOrigin,
      allowedOrigins: privateFrameAncestorList,
      artifactId,
      versionNumber: versionParam,
    });

    c.header("Content-Type", "application/javascript; charset=utf-8");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Resource-Policy", "cross-origin");
    c.header("Cache-Control", "no-store");
    return c.body(script, 200);
  });

  const servePrivateAsset = async (
    c: Context,
    params: {
      readonly artifactId: string;
      readonly version: string;
      readonly rawPath: string;
      readonly token: string | undefined;
      readonly tokenKind: "preview" | "asset";
    },
  ): Promise<Response> => {
    const { artifactId, rawPath, token, tokenKind } = params;
    const versionNumber = parseVersionParam(params.version);

    if (versionNumber === null) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid version number" } },
        400,
      );
    }

    if (token === undefined || token.trim().length === 0) {
      return c.json({ error: { code: "UNAUTHORIZED", message: "Missing preview token" } }, 401);
    }

    let claims: AssetTokenClaims;
    try {
      claims =
        tokenKind === "asset"
          ? await verifyAssetToken(token, config.jwtSecret)
          : { ...(await verifyPreviewCapabilityToken(token, config.jwtSecret)), allFiles: true };
    } catch (err) {
      const message = err instanceof PreviewTokenError ? err.message : "Invalid preview token";
      return c.json({ error: { code: "UNAUTHORIZED", message } }, 401);
    }

    if (claims.artifactId !== artifactId || claims.versionNumber !== versionNumber) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "Preview token does not match requested artifact version",
          },
        },
        403,
      );
    }

    let normalizedPath: string;
    try {
      normalizedPath = decodeAndNormalizeAssetPath(rawPath);
    } catch (err) {
      const message = err instanceof VfsPathError ? err.message : "Invalid asset path";
      return c.json({ error: { code: "INVALID_PATH", message } }, 400);
    }

    let asset: Awaited<ReturnType<PreviewFetcher["fetchAssetByToken"]>>;
    try {
      asset = await fetcher.fetchAssetByToken({
        artifactId,
        versionNumber,
        path: normalizedPath,
        token:
          tokenKind === "asset" ? await mintUpstreamPreviewToken(claims, config.jwtSecret) : token,
      });
    } catch (err) {
      if (err instanceof PreviewFetchError) {
        return c.json({ error: { code: "UPSTREAM_ERROR", message: err.message } }, 502);
      }
      throw err;
    }

    if (asset === null) {
      return c.json({ error: { code: "NOT_FOUND", message: "Asset not found" } }, 404);
    }

    if (!claims.allFiles && !asset.mimeType.toLowerCase().startsWith("image/")) {
      return c.json(
        { error: { code: "FORBIDDEN", message: "Asset token only grants access to images" } },
        403,
      );
    }

    const headers: Record<string, string> = {
      "Content-Type": asset.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Robots-Tag": "noindex, nofollow",
      // Versions never change, and "private" keeps the bytes out of shared caches.
      "Cache-Control":
        tokenKind === "asset" ? "private, max-age=31536000, immutable" : "private, max-age=300",
    };

    if (asset.sha256.length > 0) {
      headers.ETag = `"${asset.sha256}"`;
    }

    return c.body(new Uint8Array(asset.bytes), 200, headers);
  };

  app.get("/p/:artifactId/:version/assets/:path{.*}", (c) =>
    servePrivateAsset(c, {
      artifactId: c.req.param("artifactId"),
      version: c.req.param("version"),
      rawPath: c.req.param("path"),
      token: c.req.query("token") ?? c.req.header("x-preview-token"),
      tokenKind: "preview",
    }),
  );

  // Token in the path, so relative URLs keep it when they resolve through <base>. The preview iframe
  // has an opaque origin and cannot use cookies.
  app.get("/p/:artifactId/:version/t/:token/assets/:path{.*}", (c) =>
    servePrivateAsset(c, {
      artifactId: c.req.param("artifactId"),
      version: c.req.param("version"),
      rawPath: c.req.param("path"),
      token: c.req.param("token"),
      tokenKind: "asset",
    }),
  );

  app.get("/p/:artifactId/:version", async (c) => {
    const artifactId = c.req.param("artifactId");
    const versionNumber = parseVersionParam(c.req.param("version"));

    if (versionNumber === null) {
      return renderHtmlError(c, 400, {
        title: "Invalid preview request",
        message: "Invalid version number.",
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber: 0,
      });
    }

    const token = c.req.query("token");
    if (token === undefined || token.trim().length === 0) {
      return renderHtmlError(c, 401, {
        title: "Preview unauthorized",
        message: "Missing preview token.",
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber,
      });
    }

    let claims: Awaited<ReturnType<typeof verifyPreviewCapabilityToken>>;
    try {
      claims = await verifyPreviewCapabilityToken(token, config.jwtSecret);
    } catch (err) {
      const message = err instanceof PreviewTokenError ? err.message : "Invalid preview token";
      return renderHtmlError(c, 401, {
        title: "Preview unauthorized",
        message,
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber,
      });
    }

    if (claims.artifactId !== artifactId || claims.versionNumber !== versionNumber) {
      return renderHtmlError(c, 403, {
        title: "Preview forbidden",
        message: "Preview token does not match requested artifact version.",
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber,
      });
    }

    let payload: Awaited<ReturnType<PreviewFetcher["fetchByToken"]>>;
    try {
      payload = await fetcher.fetchByToken({ artifactId, versionNumber, token });
    } catch (err) {
      if (err instanceof PreviewFetchError) {
        return renderHtmlError(c, 502, {
          title: "Preview unavailable",
          message: err.message,
          frameAncestors: privateFrameAncestors,
          targetOrigin: normalizedWebOrigin,
          allowedOrigins: privateFrameAncestorList,
          artifactId,
          versionNumber,
        });
      }
      throw err;
    }

    if (payload === null) {
      return renderHtmlError(c, 404, {
        title: "Artifact not found",
        message: "The requested artifact version could not be found.",
        frameAncestors: privateFrameAncestors,
        targetOrigin: normalizedWebOrigin,
        allowedOrigins: privateFrameAncestorList,
        artifactId,
        versionNumber,
      });
    }

    // Put the token in the page only when there are images that need it.
    const previewPath = `/p/${encodeURIComponent(artifactId)}/${versionNumber}`;
    let assetBaseUrl = `${previewPath}/assets`;
    if ((payload.assetPaths?.length ?? 0) > 0) {
      // Only HTML pages load text files, such as stylesheets, by URL.
      const assetToken = await mintAssetToken(
        { ...claims, allFiles: payload.mimeType === "text/html" },
        config.jwtSecret,
      );
      assetBaseUrl = `${previewPath}/t/${assetToken}/assets`;
    }

    const nonce = generateNonce();
    const rendered = await renderArtifact({
      artifactId: payload.artifactId,
      versionNumber: payload.versionNumber,
      title: payload.title,
      mimeType: payload.mimeType,
      entrypoint: payload.entrypoint,
      content: payload.content,
      files: payload.files,
      treeHash: payload.treeHash,
      assetPaths: payload.assetPaths,
      nonce,
      targetOrigin: normalizedWebOrigin,
      allowedOrigins: privateFrameAncestorList,
      assetBaseUrl,
      initialTheme: parseThemeQuery(c.req.query("theme")),
      cdnBaseUrl,
      cache: compileCache,
    });
    const csp = buildCspHeader(payload.mimeType, {
      nonce,
      frameAncestors: privateFrameAncestors,
      cdnBaseUrl,
      hasAssetBase: rendered.hasAssetBase,
    });

    applySecurityHeaders(c, csp);
    c.header("Cache-Control", "no-store");
    return c.html(rendered.html, 200);
  });

  app.get("/s/:slug/assets/:path{.*}", async (c) => {
    const slug = c.req.param("slug");
    const rawPath = c.req.param("path");

    let normalizedPath: string;
    try {
      normalizedPath = decodeAndNormalizeAssetPath(rawPath);
    } catch (err) {
      const message = err instanceof VfsPathError ? err.message : "Invalid asset path";
      return c.json({ error: { code: "INVALID_PATH", message } }, 400);
    }

    let asset: Awaited<ReturnType<PreviewFetcher["fetchAssetByShareSlug"]>>;
    try {
      asset = await fetcher.fetchAssetByShareSlug({ slug, path: normalizedPath });
    } catch (err) {
      if (err instanceof PreviewFetchError) {
        return c.json({ error: { code: "UPSTREAM_ERROR", message: err.message } }, 502);
      }
      throw err;
    }

    if (asset === null) {
      return c.json({ error: { code: "NOT_FOUND", message: "Asset not found" } }, 404);
    }

    const headers: Record<string, string> = {
      "Content-Type": asset.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "public, max-age=31536000, immutable",
    };

    if (asset.sha256.length > 0) {
      headers.ETag = `"${asset.sha256}"`;
    }

    return c.body(new Uint8Array(asset.bytes), 200, headers);
  });

  app.get("/s/:slug", async (c) => {
    const slug = c.req.param("slug");
    const frameAncestors = shareFrameAncestors(config);
    const targetOrigin = config.allowPublicEmbeds ? "*" : config.webOrigin;

    let payload: Awaited<ReturnType<PreviewFetcher["fetchByShareSlug"]>>;
    try {
      payload = await fetcher.fetchByShareSlug(slug);
    } catch (err) {
      if (err instanceof PreviewFetchError) {
        return renderHtmlError(c, 502, {
          title: "Share unavailable",
          message: err.message,
          frameAncestors,
          targetOrigin,
          artifactId: slug,
          versionNumber: 0,
        });
      }
      throw err;
    }

    if (payload === null) {
      return renderHtmlError(c, 404, {
        title: "Share link not found",
        message: "This share link does not exist, has been revoked, or has expired.",
        frameAncestors,
        targetOrigin,
        artifactId: slug,
        versionNumber: 0,
      });
    }

    const nonce = generateNonce();
    const rendered = await renderArtifact({
      artifactId: payload.artifactId,
      versionNumber: payload.versionNumber,
      title: payload.title,
      mimeType: payload.mimeType,
      entrypoint: payload.entrypoint,
      content: payload.content,
      files: payload.files,
      treeHash: payload.treeHash,
      assetPaths: payload.assetPaths,
      nonce,
      targetOrigin,
      assetBaseUrl: `/s/${encodeURIComponent(slug)}/assets`,
      initialTheme: parseThemeQuery(c.req.query("theme")),
      cdnBaseUrl,
      cache: compileCache,
    });
    const csp = buildCspHeader(payload.mimeType, {
      nonce,
      frameAncestors,
      cdnBaseUrl,
      hasAssetBase: rendered.hasAssetBase,
    });

    applySecurityHeaders(c, csp);
    c.header("Cache-Control", "public, max-age=60");
    return c.html(rendered.html, 200);
  });

  app.get("/embed/:slug", async (c) => {
    const slug = c.req.param("slug");
    const theme = parseThemeQuery(c.req.query("theme"));
    const chrome = parseChromeQuery(c.req.query("chrome"));
    const frameAncestors = config.embedFrameAncestors;
    const targetOrigin = frameAncestors === "*" ? "*" : config.webOrigin;

    let payload: Awaited<ReturnType<PreviewFetcher["fetchByShareSlug"]>>;
    try {
      payload = await fetcher.fetchByShareSlug(slug);
    } catch (err) {
      if (err instanceof PreviewFetchError) {
        return renderHtmlError(c, 502, {
          title: "Embed unavailable",
          message: err.message,
          frameAncestors,
          targetOrigin,
          artifactId: slug,
          versionNumber: 0,
        });
      }
      throw err;
    }

    if (payload === null) {
      return renderHtmlError(c, 404, {
        title: "Artifact not found",
        message: "This embedded artifact does not exist, is private, or has been revoked.",
        frameAncestors,
        targetOrigin,
        artifactId: slug,
        versionNumber: 0,
      });
    }

    const nonce = generateNonce();
    const rendered = await renderArtifact({
      artifactId: payload.artifactId,
      versionNumber: payload.versionNumber,
      title: payload.title,
      mimeType: payload.mimeType,
      entrypoint: payload.entrypoint,
      content: payload.content,
      files: payload.files,
      treeHash: payload.treeHash,
      assetPaths: payload.assetPaths,
      nonce,
      targetOrigin,
      assetBaseUrl: `/s/${encodeURIComponent(slug)}/assets`,
      initialTheme: theme,
      cdnBaseUrl,
      cache: compileCache,
    });
    const csp = buildCspHeader(payload.mimeType, {
      nonce,
      frameAncestors,
      cdnBaseUrl,
      hasAssetBase: rendered.hasAssetBase,
    });

    applySecurityHeaders(c, csp);
    c.header("X-Robots-Tag", "noindex, nofollow");
    c.header("X-Arti-Embed-Chrome", chrome);
    c.header("Cache-Control", "public, max-age=60");
    return c.html(rendered.html, 200);
  });

  return app;
}
