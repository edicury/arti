import {
  apiErrorSchema,
  artifactIdSchema,
  createShareRequestSchema,
  listSharesResponseSchema,
  publicShareResponseSchema,
  shareLinkIdSchema,
  shareLinkSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { validationError } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { ShareService } from "../services/share-service.js";

export interface ShareRouteDeps {
  readonly shareService: ShareService;
}

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const shareIdParamSchema = z.object({
  shareId: shareLinkIdSchema.openapi({
    param: { name: "shareId", in: "path" },
    description: "Share link identifier",
  }),
});

const publicShareSlugParamSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(64)
    .openapi({
      param: { name: "slug", in: "path" },
      description: "Public share slug",
    }),
});

const createShareRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/shares",
  tags: ["Shares"],
  summary: "Create a share link for an artifact",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: createShareRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Share link created",
      content: {
        "application/json": {
          schema: shareLinkSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact or pinned version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Share slug already in use",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listSharesRoute = createRoute({
  method: "get",
  path: "/v1/artifacts/{id}/shares",
  tags: ["Shares"],
  summary: "List share links for an artifact",
  request: {
    params: artifactIdParamSchema,
  },
  responses: {
    200: {
      description: "Share links for artifact",
      content: {
        "application/json": {
          schema: listSharesResponseSchema,
        },
      },
    },
    404: {
      description: "Artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const revokeShareRoute = createRoute({
  method: "delete",
  path: "/v1/shares/{shareId}",
  tags: ["Shares"],
  summary: "Revoke a share link",
  request: {
    params: shareIdParamSchema,
  },
  responses: {
    200: {
      description: "Share link revoked",
      content: {
        "application/json": {
          schema: shareLinkSchema,
        },
      },
    },
    404: {
      description: "Share link not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const resolvePublicShareRoute = createRoute({
  method: "get",
  path: "/v1/public/shares/{slug}",
  tags: ["Public Shares"],
  summary: "Resolve an active public share link",
  request: {
    params: publicShareSlugParamSchema,
  },
  responses: {
    200: {
      description: "Resolved public share payload",
      content: {
        "application/json": {
          schema: publicShareResponseSchema,
        },
      },
    },
    404: {
      description: "Share link not found, revoked, or expired",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerShareRoutes(app: OpenAPIHono<ApiEnv>, deps: ShareRouteDeps): void {
  app.on("POST", "/v1/artifacts/:id/shares", requireScope("shares:write"));
  app.openapi(createShareRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json") ?? {};

    const share = await deps.shareService.createShare({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      slug: body.slug,
      pinnedVersion: body.pinnedVersion,
      expiresAt: body.expiresAt,
    });

    return c.json(share, 201);
  });

  app.on("GET", "/v1/artifacts/:id/shares", requireScope("artifacts:read"));
  app.openapi(listSharesRoute, async (c) => {
    const { id } = c.req.valid("param");
    const items = await deps.shareService.listShares({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
    });

    return c.json({ items }, 200);
  });

  app.on("DELETE", "/v1/shares/:shareId", requireScope("shares:write"));
  app.openapi(revokeShareRoute, async (c) => {
    const { shareId } = c.req.valid("param");
    const revoked = await deps.shareService.revokeShare({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      shareId,
    });

    return c.json(revoked, 200);
  });

  app.openapi(resolvePublicShareRoute, async (c) => {
    const { slug } = c.req.valid("param");
    const resolved = await deps.shareService.resolvePublicShare({ slug });

    return c.json(resolved, 200);
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/public/shares/{slug}/files/{path}",
    tags: ["Public Shares"],
    summary: "Download raw file bytes from a public share link",
    request: {
      params: z.object({
        slug: z.string().min(1).max(64),
        path: z.string().min(1),
      }),
    },
    responses: {
      200: {
        description: "Raw file bytes with immutable ETag caching",
      },
      404: {
        description: "Share link or file not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/public/shares/:slug/files/:path{.*}", async (c) => {
    const slug = c.req.param("slug");
    const rawPath = c.req.param("path");

    if (slug.length === 0) {
      throw validationError("Share slug is required");
    }
    if (rawPath.length === 0) {
      throw validationError("File path is required");
    }

    const file = await deps.shareService.getPublicShareFile({
      slug,
      rawPath,
    });

    return c.body(new Uint8Array(file.bytes), 200, {
      "Content-Type": file.mimeType,
      "X-Content-Type-Options": "nosniff",
      "Content-Length": String(file.sizeBytes),
      ETag: `"${file.sha256}"`,
      "Cache-Control": IMMUTABLE_CACHE_CONTROL,
    });
  });
}
