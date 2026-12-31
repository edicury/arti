import { createHash } from "node:crypto";
import { type ArtiDb, artifactInspections, artifacts, artifactVersions } from "@arti/db";
import {
  apiErrorSchema,
  artifactIdSchema,
  createInspectionId,
  formatViewport,
  inspectArtifactInputSchema,
  inspectArtifactResponseSchema,
  inspectionIdSchema,
  inspectionReportSchema,
  MIME_REGISTRY,
} from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { mintPreviewToken } from "../../auth/preview-token.js";
import type { ApiConfig } from "../../config.js";
import { notFound, validationError } from "../../errors.js";
import { type ApiEnv, requireScope } from "../../middleware/auth.js";
import type { ArtifactService } from "../../services/artifact-service.js";
import type { VersionService } from "../../services/version-service.js";

export type InspectorFetchFn = typeof globalThis.fetch;

export interface InspectorRouteDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly artifactService: ArtifactService;
  readonly versionService: VersionService;
  readonly config: ApiConfig;
  readonly inspectorFetchFn?: InspectorFetchFn | undefined;
}

const internalInspectorResponseSchema = z.object({
  report: inspectionReportSchema,
  screenshotBase64: z.string().nullable().optional(),
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(1, maxLength - 1))}…`;
}

function accentForMimeType(mimeType: string): { readonly bg: string; readonly accent: string } {
  if (mimeType.includes("react")) {
    return { bg: "#0f172a", accent: "#38bdf8" };
  }
  if (mimeType.includes("mermaid")) {
    return { bg: "#111827", accent: "#a855f7" };
  }
  if (mimeType.includes("svg")) {
    return { bg: "#18181b", accent: "#f59e0b" };
  }
  if (mimeType.includes("markdown")) {
    return { bg: "#09090b", accent: "#22c55e" };
  }
  if (mimeType.includes("html")) {
    return { bg: "#0f172a", accent: "#f97316" };
  }
  return { bg: "#0f172a", accent: "#6366f1" };
}

export function buildDeterministicThumbnailSvg(title: string, mimeType: string): string {
  const safeTitle = escapeXml(truncateText(title || "Untitled Artifact", 54));
  const mimeLabel =
    mimeType in MIME_REGISTRY
      ? MIME_REGISTRY[mimeType as keyof typeof MIME_REGISTRY].label
      : mimeType;
  const safeMime = escapeXml(truncateText(mimeLabel, 32));
  const { bg, accent } = accentForMimeType(mimeType);

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="',
    safeTitle,
    '">',
    "<defs>",
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="#020617"/></linearGradient>`,
    `<linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${accent}"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>`,
    "</defs>",
    '<rect width="1200" height="630" fill="url(#bg)"/>',
    '<rect x="64" y="64" width="1072" height="502" rx="24" fill="#0b1120" stroke="#1e293b" stroke-width="2"/>',
    '<rect x="64" y="64" width="1072" height="8" rx="4" fill="url(#bar)"/>',
    `<rect x="112" y="132" width="220" height="40" rx="20" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.45"/>`,
    `<text x="222" y="158" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" font-weight="600" fill="${accent}">${safeMime}</text>`,
    `<text x="112" y="300" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="52" font-weight="700" fill="#f8fafc">${safeTitle}</text>`,
    '<text x="112" y="510" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="22" font-weight="600" fill="#94a3b8">Arti — Artifact Platform</text>',
    "</svg>",
  ].join("");
}

function detectImageContentType(bytes: Uint8Array): string {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return "image/png";
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function inspectorUnavailablePayload(message: string, requestId?: string) {
  return {
    error: {
      code: "INTERNAL_ERROR" as const,
      message: `INSPECTOR_UNAVAILABLE: ${message}`,
      ...(requestId !== undefined && requestId.length > 0 ? { requestId } : {}),
    },
  };
}

export function registerInspectorRoutes(app: OpenAPIHono<ApiEnv>, deps: InspectorRouteDeps): void {
  const fetchFn: InspectorFetchFn = deps.inspectorFetchFn ?? globalThis.fetch;

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/artifacts/{id}/inspect",
    tags: ["Inspector"],
    summary: "Run headless Chromium inspection on an artifact version",
    request: {
      params: z.object({ id: artifactIdSchema }),
      body: {
        required: false,
        content: {
          "application/json": {
            schema: inspectArtifactInputSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "Inspection report and optional screenshot",
        content: {
          "application/json": {
            schema: inspectArtifactResponseSchema,
          },
        },
      },
      400: {
        description: "Validation error",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Artifact or version not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      503: {
        description: "Inspector service unavailable",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.on("POST", "/v1/artifacts/:id/inspect", requireScope("artifacts:read"));
  app.post("/v1/artifacts/:id/inspect", async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }
    const artifactId = idResult.data;
    const workspaceId = c.get("workspaceId");
    const requestId = c.get("requestId");

    let rawBody: unknown = {};
    const contentType = c.req.header("Content-Type") ?? "";
    if (contentType.toLowerCase().includes("application/json")) {
      const text = await c.req.text();
      if (text.trim().length > 0) {
        try {
          rawBody = JSON.parse(text);
        } catch {
          throw validationError("Invalid JSON request body");
        }
      }
    }

    const input = inspectArtifactInputSchema.parse(rawBody);

    const version = await deps.versionService.resolveVersion({
      workspaceId,
      artifactId,
      versionRef: input.version ?? "latest",
    });

    if (deps.config.inspectorUrl === undefined) {
      return c.json(
        inspectorUnavailablePayload("Headless inspector service is not configured", requestId),
        503,
      );
    }

    const { token } = await mintPreviewToken(
      {
        artifactId,
        versionNumber: version.versionNumber,
        workspaceId,
      },
      deps.config.jwtSecret,
    );

    const previewOrigin = (deps.config.inspectorPreviewOrigin ?? deps.config.previewOrigin).replace(
      /\/+$/,
      "",
    );
    const previewUrl = `${previewOrigin}/p/${artifactId}/${version.versionNumber}?token=${token}`;
    const inspectorOrigin = deps.config.inspectorUrl.replace(/\/+$/, "");

    let inspectorRes: Response;
    try {
      inspectorRes = await fetchFn(`${inspectorOrigin}/internal/inspect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Inspector-Token": deps.config.inspectorInternalToken,
        },
        body: JSON.stringify({
          previewUrl,
          viewport: input.viewport,
          waitMs: input.waitMs,
          captureScreenshot: input.includeScreenshot,
        }),
      });
    } catch {
      return c.json(
        inspectorUnavailablePayload("Headless inspector service is unreachable", requestId),
        503,
      );
    }

    if (!inspectorRes.ok) {
      return c.json(
        inspectorUnavailablePayload(
          `Headless inspector service returned HTTP ${inspectorRes.status}`,
          requestId,
        ),
        503,
      );
    }

    let rawInspectorJson: unknown;
    try {
      rawInspectorJson = await inspectorRes.json();
    } catch {
      return c.json(
        inspectorUnavailablePayload("Headless inspector returned invalid JSON", requestId),
        503,
      );
    }

    const parsed = internalInspectorResponseSchema.parse(rawInspectorJson);
    const { report } = parsed;
    const rawScreenshotBase64 =
      typeof parsed.screenshotBase64 === "string" && parsed.screenshotBase64.length > 0
        ? parsed.screenshotBase64
        : undefined;

    let screenshotStorageKey: string | null = null;
    if (rawScreenshotBase64 !== undefined) {
      const screenshotBytes = new Uint8Array(Buffer.from(rawScreenshotBase64, "base64"));
      const stored = await deps.storage.putBlob(screenshotBytes, "image/png");
      screenshotStorageKey = stored.sha256;
    }

    const inspectionId = createInspectionId();
    const consoleErrorsCount = report.consoleEntries.filter(
      (entry) => entry.level === "error",
    ).length;

    await deps.db.insert(artifactInspections).values({
      id: inspectionId,
      artifactId,
      versionId: version.id,
      viewport: formatViewport(report.viewport),
      status: report.status,
      consoleErrorsCount,
      pageErrorsCount: report.pageErrors.length,
      blankRender: report.layout.blankRender,
      reportJson: report,
      screenshotStorageKey,
      durationMs: report.durationMs,
    });

    const apiOrigin = deps.config.apiOrigin.replace(/\/+$/, "");
    const screenshotUrl =
      screenshotStorageKey !== null
        ? `${apiOrigin}/v1/artifacts/${artifactId}/inspections/${inspectionId}/screenshot`
        : null;

    const responsePayload = inspectArtifactResponseSchema.parse({
      inspectionId,
      artifactId,
      versionId: version.id,
      report,
      screenshotUrl,
      ...(input.includeScreenshot && rawScreenshotBase64 !== undefined
        ? { screenshotBase64: rawScreenshotBase64 }
        : {}),
    });

    return c.json(responsePayload, 200);
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/artifacts/{id}/thumbnail",
    tags: ["Inspector"],
    summary: "Retrieve the artifact thumbnail or a deterministic SVG placeholder",
    request: {
      params: z.object({ id: artifactIdSchema }),
    },
    responses: {
      200: {
        description: "Thumbnail image bytes or deterministic SVG placeholder",
      },
      404: {
        description: "Artifact not found or unauthorized",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.on("GET", "/v1/artifacts/:id/thumbnail", requireScope("artifacts:read"));
  app.get("/v1/artifacts/:id/thumbnail", async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }
    const artifactId = idResult.data;
    const workspaceId = c.get("workspaceId");

    const rows = await deps.db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, artifactId), isNull(artifacts.deletedAt)))
      .limit(1);

    const artifact = rows[0];
    if (
      artifact === undefined ||
      (artifact.workspaceId !== workspaceId && artifact.visibility !== "public")
    ) {
      throw notFound("Artifact not found");
    }

    const cacheControl =
      artifact.visibility === "public" ? "public, max-age=300" : "private, max-age=300";

    if (artifact.latestVersionId !== null) {
      const versionRows = await deps.db
        .select()
        .from(artifactVersions)
        .where(eq(artifactVersions.id, artifact.latestVersionId))
        .limit(1);

      const latestVersion = versionRows[0];
      if (
        latestVersion !== undefined &&
        latestVersion.thumbnailStorageKey !== null &&
        latestVersion.thumbnailStorageKey.length === 64
      ) {
        const storedBytes = await deps.storage.getBlob(latestVersion.thumbnailStorageKey);
        if (storedBytes !== null) {
          return c.body(new Uint8Array(storedBytes), 200, {
            "Content-Type": detectImageContentType(storedBytes),
            "Content-Length": String(storedBytes.byteLength),
            ETag: `"${latestVersion.thumbnailStorageKey}"`,
            "Cache-Control": cacheControl,
          });
        }
      }
    }

    const svg = buildDeterministicThumbnailSvg(artifact.title, artifact.mimeType);
    const svgBytes = new TextEncoder().encode(svg);
    const etag = `"${sha256Hex(svgBytes)}"`;

    return c.body(svgBytes, 200, {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Content-Length": String(svgBytes.byteLength),
      ETag: etag,
      "Cache-Control": cacheControl,
    });
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/artifacts/{id}/inspections/{inspectionId}/screenshot",
    tags: ["Inspector"],
    summary: "Download the stored PNG screenshot for an artifact inspection",
    request: {
      params: z.object({
        id: artifactIdSchema,
        inspectionId: inspectionIdSchema,
      }),
    },
    responses: {
      200: {
        description: "PNG screenshot bytes",
      },
      404: {
        description: "Artifact or inspection screenshot not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.on(
    "GET",
    "/v1/artifacts/:id/inspections/:inspectionId/screenshot",
    requireScope("artifacts:read"),
  );
  app.get("/v1/artifacts/:id/inspections/:inspectionId/screenshot", async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }
    const inspectionIdResult = inspectionIdSchema.safeParse(c.req.param("inspectionId"));
    if (!inspectionIdResult.success) {
      throw validationError("Invalid inspection ID");
    }

    const artifactId = idResult.data;
    const inspectionId = inspectionIdResult.data;
    const workspaceId = c.get("workspaceId");

    // Enforce workspace ownership — returns 404 if not found or unauthorized
    await deps.artifactService.getArtifact({
      workspaceId,
      artifactId,
      includeFiles: false,
    });

    const rows = await deps.db
      .select()
      .from(artifactInspections)
      .where(
        and(
          eq(artifactInspections.id, inspectionId),
          eq(artifactInspections.artifactId, artifactId),
        ),
      )
      .limit(1);

    const inspection = rows[0];
    if (inspection === undefined || inspection.screenshotStorageKey === null) {
      throw notFound("Inspection screenshot not found");
    }

    const bytes = await deps.storage.getBlob(inspection.screenshotStorageKey);
    if (bytes === null) {
      throw notFound("Inspection screenshot not found");
    }

    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": "image/png",
      "Content-Length": String(bytes.byteLength),
      ETag: `"${inspection.screenshotStorageKey}"`,
      "Cache-Control": "private, max-age=3600",
    });
  });
}
