import {
  apiErrorSchema,
  artifactFileSchema,
  artifactIdSchema,
  artifactSchema,
  artifactVersionSchema,
  previewTokenRequestSchema,
  previewTokenResponseSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  mintPreviewToken,
  type PreviewTokenPayload,
  verifyPreviewToken,
} from "../auth/preview-token.js";
import type { ApiConfig } from "../config.js";
import { forbidden, unauthorized, validationError } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { ArtifactService } from "../services/artifact-service.js";
import type { VersionService } from "../services/version-service.js";

export interface PreviewTokenRouteDeps {
  readonly artifactService: ArtifactService;
  readonly versionService: VersionService;
  readonly config: ApiConfig;
}

const NUMERIC_VERSION_RE = /^v?(\d+)$/i;

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const internalPreviewVersionResponseSchema = z.object({
  artifact: artifactSchema,
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
});

const mintPreviewTokenRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/preview-token",
  tags: ["Preview"],
  summary: "Mint a short-lived signed preview capability token for an artifact version",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: previewTokenRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Signed preview capability token",
      content: {
        "application/json": {
          schema: previewTokenResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Forbidden",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact or version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

function extractPreviewToken(c: Context<ApiEnv>): string | null {
  const authHeader = c.req.header("Authorization");
  if (authHeader !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (match?.[1] !== undefined && match[1].length > 0) {
      return match[1];
    }
  }

  const queryToken = c.req.query("token");
  if (queryToken !== undefined && queryToken.trim().length > 0) {
    return queryToken.trim();
  }

  return null;
}

async function authenticatePreviewRequest(
  c: Context<ApiEnv>,
  jwtSecret: string,
  artifactId: string,
  versionRef: string,
): Promise<PreviewTokenPayload> {
  const rawToken = extractPreviewToken(c);
  if (rawToken === null) {
    throw unauthorized("Preview token is required");
  }

  const payload = await verifyPreviewToken(rawToken, jwtSecret);

  if (payload.artifactId !== artifactId) {
    throw forbidden("Preview token is not authorized for this artifact");
  }

  const numericMatch = NUMERIC_VERSION_RE.exec(versionRef.trim());
  if (numericMatch !== null && numericMatch[1] !== undefined) {
    const requestedVersionNumber = Number.parseInt(numericMatch[1], 10);
    if (requestedVersionNumber !== payload.versionNumber) {
      throw forbidden("Preview token is not authorized for this artifact version");
    }
  }

  return payload;
}

export function registerPreviewTokenRoutes(
  app: OpenAPIHono<ApiEnv>,
  deps: PreviewTokenRouteDeps,
): void {
  app.on("POST", "/v1/artifacts/:id/preview-token", requireScope("artifacts:read"));
  app.openapi(mintPreviewTokenRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");

    const version = await deps.versionService.resolveVersion({
      workspaceId,
      artifactId: id,
      versionRef: body?.version ?? "latest",
    });

    const { token, expiresAt } = await mintPreviewToken(
      {
        artifactId: id,
        versionNumber: version.versionNumber,
        workspaceId,
      },
      deps.config.jwtSecret,
    );

    const previewOrigin = deps.config.previewOrigin.replace(/\/+$/, "");
    const previewUrl = `${previewOrigin}/p/${id}/${version.versionNumber}?token=${token}`;

    c.header("Cache-Control", "no-store");
    return c.json(
      {
        token,
        expiresAt,
        previewUrl,
        artifactId: id,
        versionNumber: version.versionNumber,
      },
      200,
    );
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/internal/preview/artifacts/{id}/versions/{version}",
    tags: ["Preview"],
    summary: "Fetch artifact manifest and files using a signed preview capability token",
    request: {
      params: z.object({
        id: artifactIdSchema,
        version: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: "Artifact, version, and file listing",
        content: {
          "application/json": {
            schema: internalPreviewVersionResponseSchema,
          },
        },
      },
      401: {
        description: "Missing, invalid, or expired preview token",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      403: {
        description: "Preview token not scoped to requested artifact or version",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Artifact or version not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/internal/preview/artifacts/:id/versions/:version", async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }

    const versionRef = c.req.param("version");
    if (versionRef.trim().length === 0) {
      throw validationError("Version reference is required");
    }

    const payload = await authenticatePreviewRequest(
      c,
      deps.config.jwtSecret,
      idResult.data,
      versionRef,
    );

    const { version, files } = await deps.versionService.getVersion({
      workspaceId: payload.workspaceId,
      artifactId: idResult.data,
      versionRef,
    });

    if (version.versionNumber !== payload.versionNumber) {
      throw forbidden("Preview token is not authorized for this artifact version");
    }

    const { artifact } = await deps.artifactService.getArtifact({
      workspaceId: payload.workspaceId,
      artifactId: idResult.data,
      includeFiles: false,
    });

    return c.json({ artifact, version, files }, 200);
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/internal/preview/artifacts/{id}/versions/{version}/files/{path}",
    tags: ["Preview"],
    summary: "Download raw file bytes for preview using a signed preview capability token",
    request: {
      params: z.object({
        id: artifactIdSchema,
        version: z.string().min(1),
        path: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: "Raw file bytes",
      },
      401: {
        description: "Missing, invalid, or expired preview token",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      403: {
        description: "Preview token not scoped to requested artifact or version",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Artifact, version, or file not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/internal/preview/artifacts/:id/versions/:version/files/:path{.*}", async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }

    const versionRef = c.req.param("version");
    const rawPath = c.req.param("path");
    if (versionRef.trim().length === 0) {
      throw validationError("Version reference is required");
    }
    if (rawPath.length === 0) {
      throw validationError("File path is required");
    }

    const payload = await authenticatePreviewRequest(
      c,
      deps.config.jwtSecret,
      idResult.data,
      versionRef,
    );

    const resolvedVersion = await deps.versionService.resolveVersion({
      workspaceId: payload.workspaceId,
      artifactId: idResult.data,
      versionRef,
    });

    if (resolvedVersion.versionNumber !== payload.versionNumber) {
      throw forbidden("Preview token is not authorized for this artifact version");
    }

    const file = await deps.versionService.getVersionFile({
      workspaceId: payload.workspaceId,
      artifactId: idResult.data,
      versionRef: resolvedVersion.versionNumber,
      rawPath,
    });

    return c.body(new Uint8Array(file.bytes), 200, {
      "Content-Type": file.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Content-Length": String(file.sizeBytes),
      ETag: `"${file.sha256}"`,
      "Cache-Control": "private, max-age=300",
    });
  });
}
