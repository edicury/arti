import {
  apiErrorSchema,
  artifactIdSchema,
  artifactLineageResponseSchema,
  artifactSchema,
  publicArtifactResponseSchema,
  publishArtifactRequestSchema,
  publishArtifactResponseSchema,
  updateVisibilityRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type ApiEnv, requireScope } from "../../middleware/auth.js";
import type { SharingService } from "./service.js";

export interface SharingRouteDeps {
  readonly sharingService: SharingService;
}

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const publicSlugParamSchema = z.object({
  slugOrToken: z
    .string()
    .min(1)
    .max(128)
    .openapi({
      param: { name: "slugOrToken", in: "path" },
      description: "Published artifact slug or share link token",
    }),
});

const publishArtifactRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/publish",
  tags: ["Sharing"],
  summary: "Publish an artifact and pin its published version",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: publishArtifactRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Artifact published",
      content: {
        "application/json": {
          schema: publishArtifactResponseSchema,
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
    409: {
      description: "Slug already in use",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateVisibilityRoute = createRoute({
  method: "patch",
  path: "/v1/artifacts/{id}/visibility",
  tags: ["Sharing"],
  summary: "Update artifact visibility",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateVisibilityRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Artifact visibility updated",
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

const getLineageRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}/lineage",
  tags: ["Sharing"],
  summary: "Get sanitized fork provenance and public forks for an artifact",
  request: {
    params: artifactIdParamSchema,
  },
  responses: {
    200: {
      description: "Artifact lineage metadata",
      content: {
        "application/json": {
          schema: artifactLineageResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const resolvePublicArtifactRoute = createRoute({
  method: "get",
  path: "/v1/public/artifacts/{slugOrToken}",
  tags: ["Public Shares"],
  summary: "Resolve a public or unlisted artifact by slug or share token",
  request: {
    params: publicSlugParamSchema,
  },
  responses: {
    200: {
      description: "Resolved public or unlisted artifact payload",
      content: {
        "application/json": {
          schema: publicArtifactResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerSharingRoutes(app: OpenAPIHono<ApiEnv>, deps: SharingRouteDeps): void {
  app.on("POST", "/v1/artifacts/:id/publish", requireScope("shares:write"));
  app.openapi(publishArtifactRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");

    const published = await deps.sharingService.publish({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      visibility: body?.visibility ?? "public",
      versionRef: body?.version,
      slug: body?.slug,
    });

    return c.json(published, 200);
  });

  app.on("PATCH", "/v1/artifacts/:id/visibility", requireScope("shares:write"));
  app.openapi(updateVisibilityRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");

    const updated = await deps.sharingService.setVisibility({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      visibility: body.visibility,
    });

    return c.json(updated, 200);
  });

  app.on("GET", "/v1/artifacts/:id/lineage", requireScope("artifacts:read"));
  app.openapi(getLineageRoute, async (c) => {
    const { id } = c.req.valid("param");

    const lineage = await deps.sharingService.getLineage({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
    });

    return c.json(lineage, 200);
  });

  app.openapi(resolvePublicArtifactRoute, async (c) => {
    const { slugOrToken } = c.req.valid("param");

    const resolved = await deps.sharingService.resolvePublicArtifact({ slugOrToken });

    if (resolved.visibility === "unlisted") {
      c.header("X-Robots-Tag", "noindex, nofollow");
    }

    return c.json(resolved, 200);
  });
}
