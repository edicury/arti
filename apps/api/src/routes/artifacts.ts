import {
  apiErrorSchema,
  artifactDetailResponseSchema,
  artifactIdSchema,
  artifactListResponseSchema,
  artifactSchema,
  createArtifactRequestSchema,
  listArtifactsQuerySchema,
  updateArtifactRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { notFound } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { ArtifactService } from "../services/artifact-service.js";

export interface ArtifactRouteDeps {
  readonly artifactService: ArtifactService;
}

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const getArtifactQuerySchema = z.object({
  includeFiles: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value === "true" || value === "1")
    .openapi({
      param: { name: "includeFiles", in: "query" },
      description: "Include latest version VFS file metadata list",
    }),
});

const createArtifactRoute = createRoute({
  method: "post",
  path: "/v1/artifacts",
  tags: ["Artifacts"],
  summary: "Create a new artifact and initial version 1",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createArtifactRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Artifact created",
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
      description: "Folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Conflict (e.g., idempotency key payload mismatch)",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    413: {
      description: "Payload exceeds configured size or file count limits",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listArtifactsRoute = createRoute({
  method: "get",
  path: "/v1/artifacts",
  tags: ["Artifacts"],
  summary: "List artifacts with cursor pagination and filtering",
  request: {
    query: listArtifactsQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated artifact list",
      content: {
        "application/json": {
          schema: artifactListResponseSchema,
        },
      },
    },
    400: {
      description: "Invalid query parameters or cursor",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const getArtifactRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}",
  tags: ["Artifacts"],
  summary: "Get artifact metadata and latest version summary",
  request: {
    params: artifactIdParamSchema,
    query: getArtifactQuerySchema,
  },
  responses: {
    200: {
      description: "Artifact detail",
      content: {
        "application/json": {
          schema: artifactDetailResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateArtifactRoute = createRoute({
  method: "patch",
  path: "/v1/artifacts/{id}",
  tags: ["Artifacts"],
  summary: "Update mutable artifact metadata",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateArtifactRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated artifact",
      content: {
        "application/json": {
          schema: artifactSchema,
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
  },
});

const deleteArtifactRoute = createRoute({
  method: "delete",
  path: "/v1/artifacts/{id}",
  tags: ["Artifacts"],
  summary: "Soft-delete an artifact",
  request: {
    params: artifactIdParamSchema,
  },
  responses: {
    204: {
      description: "Artifact soft-deleted",
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerArtifactRoutes(app: OpenAPIHono<ApiEnv>, deps: ArtifactRouteDeps): void {
  app.on("POST", "/v1/artifacts", requireScope("artifacts:write"));
  app.openapi(createArtifactRoute, async (c) => {
    const body = c.req.valid("json");
    const result = await deps.artifactService.createArtifact({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      input: body,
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

  app.on("GET", "/v1/artifacts", requireScope("artifacts:read"));
  app.openapi(listArtifactsRoute, async (c) => {
    const query = c.req.valid("query");
    const page = await deps.artifactService.listArtifacts({
      workspaceId: c.get("workspaceId"),
      query,
    });

    return c.json(page, 200);
  });

  app.on("GET", "/v1/artifacts/:id", requireScope("artifacts:read"));
  app.openapi(getArtifactRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { includeFiles } = c.req.valid("query");

    const result = await deps.artifactService.getArtifact({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
      includeFiles,
    });

    if (result.latestVersion === null) {
      throw notFound(`Artifact "${id}" has no published versions`);
    }

    if (result.files !== undefined) {
      return c.json(
        {
          artifact: result.artifact,
          latestVersion: result.latestVersion,
          files: result.files,
        },
        200,
      );
    }

    return c.json(
      {
        artifact: result.artifact,
        latestVersion: result.latestVersion,
      },
      200,
    );
  });

  app.on("PATCH", "/v1/artifacts/:id", requireScope("artifacts:write"));
  app.openapi(updateArtifactRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");

    const updated = await deps.artifactService.updateArtifact({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      input: body,
    });

    return c.json(updated, 200);
  });

  app.on("DELETE", "/v1/artifacts/:id", requireScope("artifacts:delete"));
  app.openapi(deleteArtifactRoute, async (c) => {
    const { id } = c.req.valid("param");

    await deps.artifactService.deleteArtifact({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
    });

    return c.body(null, 204);
  });
}
