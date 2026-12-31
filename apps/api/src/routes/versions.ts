import {
  apiErrorSchema,
  artifactDetailResponseSchema,
  artifactIdSchema,
  createVersionRequestSchema,
  diffQuerySchema,
  forkArtifactRequestSchema,
  listVersionsResponseSchema,
  restoreVersionRequestSchema,
  versionDetailResponseSchema,
  versionDiffResponseSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { validationError } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { DiffService } from "../services/diff-service.js";
import type { VersionService } from "../services/version-service.js";

export interface VersionRouteDeps {
  readonly versionService: VersionService;
  readonly diffService: DiffService;
}

const IF_MATCH_VERSION_RE = /^v?(\d+)$/i;
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

export function parseIfMatchVersion(headerValue: string | undefined): number | undefined {
  if (headerValue === undefined) {
    return undefined;
  }

  let normalized = headerValue.trim();
  if (normalized.length === 0) {
    return undefined;
  }

  if (normalized.startsWith("W/") || normalized.startsWith("w/")) {
    normalized = normalized.slice(2).trim();
  }

  if (normalized.startsWith('"') && normalized.endsWith('"') && normalized.length >= 2) {
    normalized = normalized.slice(1, -1).trim();
  }

  const match = IF_MATCH_VERSION_RE.exec(normalized);
  if (match === null || match[1] === undefined) {
    throw validationError(`Invalid If-Match version header: "${headerValue}"`);
  }

  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw validationError(`Invalid If-Match version header: "${headerValue}"`);
  }

  return parsed;
}

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const versionParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
  version: z
    .string()
    .min(1)
    .openapi({
      param: { name: "version", in: "path" },
      description: 'Version reference (e.g. "1", "v1", "latest", or "ver_...")',
    }),
});

const listVersionsRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}/versions",
  tags: ["Versions"],
  summary: "List immutable version history for an artifact",
  request: {
    params: artifactIdParamSchema,
  },
  responses: {
    200: {
      description: "Version history ordered newest first",
      content: {
        "application/json": {
          schema: listVersionsResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const createVersionRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/versions",
  tags: ["Versions"],
  summary: "Commit a new immutable artifact version (snapshot or VFS patch)",
  request: {
    params: artifactIdParamSchema,
    headers: z.object({
      "if-match": z
        .string()
        .optional()
        .openapi({
          param: { name: "if-match", in: "header" },
          description: 'Optional optimistic concurrency version guard (e.g. "2" or v2)',
        }),
    }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createVersionRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Version committed",
      content: {
        "application/json": {
          schema: versionDetailResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Version conflict (baseVersion / If-Match mismatch)",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    413: {
      description: "Payload exceeds configured limits",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const getVersionRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}/versions/{version}",
  tags: ["Versions"],
  summary: "Get version manifest and file listing",
  request: {
    params: versionParamSchema,
  },
  responses: {
    200: {
      description: "Version manifest and files",
      content: {
        "application/json": {
          schema: versionDetailResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact or version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const diffVersionsRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}/diff",
  tags: ["Versions"],
  summary: "Compute structured unified diff between two artifact versions",
  request: {
    params: artifactIdParamSchema,
    query: diffQuerySchema,
  },
  responses: {
    200: {
      description: "Structured version diff",
      content: {
        "application/json": {
          schema: versionDiffResponseSchema,
        },
      },
    },
    400: {
      description: "Invalid version reference",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact or version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const restoreVersionRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/restore",
  tags: ["Versions"],
  summary: "Restore a prior version by appending a new immutable version",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: restoreVersionRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Restored version appended",
      content: {
        "application/json": {
          schema: versionDetailResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact or target version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Concurrent version update conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const forkArtifactRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/fork",
  tags: ["Versions"],
  summary: "Zero-copy fork an artifact into a new artifact",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: forkArtifactRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Forked artifact created",
      content: {
        "application/json": {
          schema: artifactDetailResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Source artifact or version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerVersionRoutes(app: OpenAPIHono<ApiEnv>, deps: VersionRouteDeps): void {
  app.on("GET", "/v1/artifacts/:id/versions", requireScope("artifacts:read"));
  app.openapi(listVersionsRoute, async (c) => {
    const { id } = c.req.valid("param");
    const items = await deps.versionService.listVersions({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
    });

    return c.json({ items }, 200);
  });

  app.on("POST", "/v1/artifacts/:id/versions", requireScope("artifacts:write"));
  app.openapi(createVersionRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const ifMatchVersion = parseIfMatchVersion(c.req.header("If-Match"));

    const result = await deps.versionService.createVersion({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      input: body,
      ifMatchVersion,
    });

    return c.json(result, 201);
  });

  app.on("GET", "/v1/artifacts/:id/versions/:version", requireScope("artifacts:read"));
  app.openapi(getVersionRoute, async (c) => {
    const { id, version } = c.req.valid("param");
    const result = await deps.versionService.getVersion({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
      versionRef: version,
    });

    return c.json(result, 200);
  });

  // Wildcard nested VFS path route (supports multi-segment paths like src/components/App.tsx)
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/artifacts/{id}/versions/{version}/files/{path}",
    tags: ["Versions"],
    summary: "Download raw bytes of a file in an artifact version",
    request: {
      params: z.object({
        id: artifactIdSchema,
        version: z.string().min(1),
        path: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: "Raw file bytes with immutable ETag caching",
      },
      404: {
        description: "Artifact, version, or file not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get(
    "/v1/artifacts/:id/versions/:version/files/:path{.*}",
    requireScope("artifacts:read"),
    async (c) => {
      const idResult = artifactIdSchema.safeParse(c.req.param("id"));
      if (!idResult.success) {
        throw validationError("Invalid artifact ID");
      }

      const versionRef = c.req.param("version");
      const rawPath = c.req.param("path");
      if (rawPath.length === 0) {
        throw validationError("File path is required");
      }

      const file = await deps.versionService.getVersionFile({
        workspaceId: c.get("workspaceId"),
        artifactId: idResult.data,
        versionRef,
        rawPath,
      });

      return c.body(new Uint8Array(file.bytes), 200, {
        "Content-Type": file.mimeType,
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(file.sizeBytes),
        ETag: `"${file.sha256}"`,
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
      });
    },
  );

  app.on("GET", "/v1/artifacts/:id/diff", requireScope("artifacts:read"));
  app.openapi(diffVersionsRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { from, to } = c.req.valid("query");

    const diff = await deps.diffService.diffVersions({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
      from,
      to,
    });

    return c.json(diff, 200);
  });

  app.on("POST", "/v1/artifacts/:id/restore", requireScope("artifacts:write"));
  app.openapi(restoreVersionRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");

    const result = await deps.versionService.restoreVersion({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      targetVersion: body.targetVersion,
      changeSummary: body.changeSummary,
    });

    return c.json(result, 201);
  });

  app.on("POST", "/v1/artifacts/:id/fork", requireScope("artifacts:write"));
  app.openapi(forkArtifactRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json") ?? {};

    const result = await deps.versionService.forkArtifact({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      versionRef: body.version,
      title: body.title,
      visibility: body.visibility,
    });

    return c.json(
      {
        artifact: result.artifact,
        latestVersion: result.version,
        files: result.files,
      },
      201,
    );
  });
}
