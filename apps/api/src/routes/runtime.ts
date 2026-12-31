import { compileArtifact, PINNED_PACKAGES } from "@arti/compiler";
import {
  ARTIFACT_MIME_TYPES,
  apiErrorSchema,
  detectLayoutWarnings,
  MIME_REGISTRY,
  normalizeVfsPath,
  parseCsv,
  parseSlidesDeck,
  type RuntimeCapabilities,
  runtimeCapabilitiesSchema,
  sha256Hex,
  type ValidateArtifactResponse,
  type ValidationDiagnostic,
  VfsPathError,
  validateArtifactRequestSchema,
  validateArtifactResponseSchema,
  validateVegaLiteSpec,
  validateVfsFileMap,
} from "@arti/shared";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { ApiConfig } from "../config.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import { API_VERSION } from "./health.js";

export interface RuntimeRouteDeps {
  readonly config: ApiConfig;
}

const getRuntimeCapabilitiesRoute = createRoute({
  method: "get",
  path: "/v1/runtime/capabilities",
  tags: ["Runtime"],
  summary: "List supported artifact MIME types, pinned packages, limits, and sandbox rules",
  responses: {
    200: {
      description: "Runtime capabilities",
      content: {
        "application/json": {
          schema: runtimeCapabilitiesSchema,
        },
      },
    },
  },
});

const validateArtifactRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/validate",
  tags: ["Runtime"],
  summary: "Dry-run validate and compile artifact files without persisting",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: validateArtifactRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Validation result with diagnostics",
      content: {
        "application/json": {
          schema: validateArtifactResponseSchema,
        },
      },
    },
    400: {
      description: "Invalid request payload",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    401: {
      description: "Authentication required",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Missing required scope",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

function toOrigin(raw: string): string {
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, "");
  }
}

function buildRuntimeCapabilities(config: ApiConfig): RuntimeCapabilities {
  const previewOrigin = toOrigin(config.previewOrigin);
  const apiOrigin = toOrigin(config.apiOrigin);
  const webOrigin = toOrigin(config.webOrigin);

  return {
    version: API_VERSION,
    mimeTypes: ARTIFACT_MIME_TYPES.map((mimeType) => {
      const meta = MIME_REGISTRY[mimeType];
      return {
        mimeType,
        label: meta.label,
        defaultEntrypoint: meta.defaultEntrypoint,
        rendererFamily: meta.rendererFamily,
        allowedExtensions: [...meta.allowedExtensions],
        maxPayloadBytes: meta.maxPayloadBytes,
      };
    }),
    pinnedPackages: { ...PINNED_PACKAGES },
    limits: {
      maxArtifactBytes: config.maxArtifactBytes,
      maxFilesPerVersion: config.maxFilesPerVersion,
    },
    sandbox: {
      isolatedPreviewOrigin: previewOrigin !== apiOrigin && previewOrigin !== webOrigin,
      networkEgressBlocked: true,
    },
  };
}

function finalizeResult(
  diagnostics: ValidationDiagnostic[],
  startMs: number,
  resolvedImports?: readonly string[],
): ValidateArtifactResponse {
  const ok = !diagnostics.some((diag) => diag.severity === "error");
  const durationMs = Math.max(0, Math.round(performance.now() - startMs));
  return {
    ok,
    diagnostics,
    durationMs,
    ...(resolvedImports !== undefined ? { resolvedImports: [...resolvedImports] } : {}),
  };
}

export function registerRuntimeRoutes(app: OpenAPIHono<ApiEnv>, deps: RuntimeRouteDeps): void {
  app.openapi(getRuntimeCapabilitiesRoute, (c) => {
    return c.json(buildRuntimeCapabilities(deps.config), 200);
  });

  app.on("POST", "/v1/artifacts/validate", requireScope("artifacts:read"));
  app.openapi(validateArtifactRoute, async (c) => {
    const startMs = performance.now();
    const body = c.req.valid("json");
    const diagnostics: ValidationDiagnostic[] = [];
    let resolvedImports: string[] | undefined;
    const defaultEntrypoint = MIME_REGISTRY[body.mimeType].defaultEntrypoint;

    let normalizedEntrypoint: string | undefined;
    if (body.entrypoint !== undefined) {
      try {
        normalizedEntrypoint = normalizeVfsPath(body.entrypoint);
      } catch (err) {
        diagnostics.push({
          file: body.entrypoint,
          line: 0,
          column: 0,
          message: err instanceof Error ? err.message : "Invalid entrypoint path",
          severity: "error",
        });
        return c.json(finalizeResult(diagnostics, startMs, resolvedImports), 200);
      }
    }

    const rawFiles: Record<string, string> =
      body.files !== undefined
        ? body.files
        : { [normalizedEntrypoint ?? defaultEntrypoint]: body.content ?? "" };

    let normalizedFiles: Record<string, string>;
    try {
      normalizedFiles = validateVfsFileMap(rawFiles);
    } catch (err) {
      const message =
        err instanceof VfsPathError || err instanceof Error ? err.message : "Invalid VFS file path";
      diagnostics.push({
        file: normalizedEntrypoint ?? defaultEntrypoint,
        line: 0,
        column: 0,
        message,
        severity: "error",
      });
      return c.json(finalizeResult(diagnostics, startMs, resolvedImports), 200);
    }

    let assetPaths: string[];
    try {
      assetPaths = (body.assetPaths ?? [])
        .map(normalizeVfsPath)
        .filter((path) => !Object.hasOwn(normalizedFiles, path));
    } catch (err) {
      diagnostics.push({
        file: normalizedEntrypoint ?? defaultEntrypoint,
        line: 0,
        column: 0,
        message: `Invalid asset path: ${err instanceof Error ? err.message : "Invalid VFS path"}`,
        severity: "error",
      });
      return c.json(finalizeResult(diagnostics, startMs, resolvedImports), 200);
    }

    const fileEntries = Object.entries(normalizedFiles);
    if (fileEntries.length > deps.config.maxFilesPerVersion) {
      diagnostics.push({
        file: normalizedEntrypoint ?? defaultEntrypoint,
        line: 0,
        column: 0,
        message: `Artifact contains ${fileEntries.length} files, exceeding maximum of ${deps.config.maxFilesPerVersion}`,
        severity: "error",
      });
    }

    let totalBytes = 0;
    for (const [, content] of fileEntries) {
      totalBytes += Buffer.byteLength(content, "utf8");
    }
    const maxBytes = Math.min(
      deps.config.maxArtifactBytes,
      MIME_REGISTRY[body.mimeType].maxPayloadBytes,
    );
    if (totalBytes > maxBytes) {
      diagnostics.push({
        file: normalizedEntrypoint ?? defaultEntrypoint,
        line: 0,
        column: 0,
        message: `Artifact payload (${totalBytes} bytes) exceeds maximum of ${maxBytes} bytes`,
        severity: "error",
      });
    }

    const fileKeys = Object.keys(normalizedFiles);
    const resolvedEntrypoint =
      normalizedEntrypoint ??
      (defaultEntrypoint in normalizedFiles
        ? defaultEntrypoint
        : fileKeys.length === 1 && fileKeys[0] !== undefined
          ? fileKeys[0]
          : defaultEntrypoint);

    const entryContent = normalizedFiles[resolvedEntrypoint];
    if (entryContent === undefined) {
      diagnostics.push({
        file: resolvedEntrypoint,
        line: 0,
        column: 0,
        message: `Entrypoint "${resolvedEntrypoint}" not found in files`,
        severity: "error",
      });
      return c.json(finalizeResult(diagnostics, startMs, resolvedImports), 200);
    }

    if (body.mimeType === "application/vnd.arti.react" || body.mimeType === "text/mdx") {
      const sortedEntries = [...fileEntries].sort(([a], [b]) => a.localeCompare(b));
      const treeHash = await sha256Hex(JSON.stringify(sortedEntries));
      const compileResult = await compileArtifact({
        files: normalizedFiles,
        assetPaths,
        entrypoint: resolvedEntrypoint,
        mimeType: body.mimeType,
        treeHash,
      });

      if (!compileResult.ok) {
        for (const diag of compileResult.diagnostics) {
          diagnostics.push(
            diag.snippet !== undefined
              ? {
                  file: diag.file,
                  line: diag.line,
                  column: diag.column,
                  message: diag.message,
                  severity: "error",
                  snippet: diag.snippet,
                }
              : {
                  file: diag.file,
                  line: diag.line,
                  column: diag.column,
                  message: diag.message,
                  severity: "error",
                },
          );
        }
      } else {
        resolvedImports = Object.keys(compileResult.importMap).sort((a, b) => a.localeCompare(b));
      }
    } else if (body.mimeType === "application/json") {
      try {
        JSON.parse(entryContent);
      } catch (err) {
        diagnostics.push({
          file: resolvedEntrypoint,
          line: 1,
          column: 1,
          message: err instanceof Error ? err.message : "Invalid JSON",
          severity: "error",
        });
      }
    } else if (body.mimeType === "text/csv") {
      const parsed = parseCsv(entryContent);
      if (parsed.headers.length === 0) {
        diagnostics.push({
          file: resolvedEntrypoint,
          line: 1,
          column: 1,
          message: "CSV dataset is empty",
          severity: "error",
        });
      }
      for (const warning of parsed.warnings) {
        diagnostics.push({
          file: resolvedEntrypoint,
          line: 1,
          column: 1,
          message: warning,
          severity: "warning",
        });
      }
    } else if (body.mimeType === "application/vnd.arti.vega-lite") {
      const result = validateVegaLiteSpec(entryContent);
      if (!result.ok) {
        diagnostics.push({
          file: resolvedEntrypoint,
          line: 1,
          column: 1,
          message: result.error,
          severity: "error",
        });
      }
    } else if (body.mimeType === "text/vnd.slides") {
      const deck = parseSlidesDeck(entryContent);
      if (deck.slides.length === 0) {
        diagnostics.push({
          file: resolvedEntrypoint,
          line: 1,
          column: 1,
          message: "Slide deck must contain at least one non-empty slide",
          severity: "error",
        });
      }
    } else if (entryContent.trim().length === 0) {
      diagnostics.push({
        file: resolvedEntrypoint,
        line: 1,
        column: 1,
        message: "Artifact content is empty",
        severity: "warning",
      });
    }

    for (const warning of detectLayoutWarnings(normalizedFiles, body.mimeType)) {
      diagnostics.push({
        file: warning.file,
        line: warning.line,
        column: warning.column,
        message: warning.message,
        severity: "warning",
      });
    }

    return c.json(finalizeResult(diagnostics, startMs, resolvedImports), 200);
  });
}
