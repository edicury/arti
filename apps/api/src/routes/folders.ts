import {
  apiErrorSchema,
  artifactFileSchema,
  artifactIdSchema,
  artifactSchema,
  artifactVersionSchema,
  createFolderRequestSchema,
  folderIdSchema,
  folderSchema,
  getFolderResponseSchema,
  listFoldersResponseSchema,
  moveFolderRequestSchema,
  previewTokenRequestSchema,
  previewTokenResponseSchema,
  publicFolderResponseSchema,
  publishFolderRequestSchema,
  publishFolderResponseSchema,
  updateFolderRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { mintPreviewToken } from "../auth/preview-token.js";
import type { ApiConfig } from "../config.js";
import { notFound } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { ArtifactService } from "../services/artifact-service.js";
import type { FolderService } from "../services/folder-service.js";
import type { VersionService } from "../services/version-service.js";

export interface FolderRouteDeps {
  readonly folderService: FolderService;
  readonly artifactService: ArtifactService;
  readonly versionService: VersionService;
  readonly config: ApiConfig;
}

const folderIdParamSchema = z.object({
  id: folderIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Folder identifier",
  }),
});

const publicFolderSlugParamSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(128)
    .openapi({
      param: { name: "slug", in: "path" },
      description: "Published folder slug",
    }),
});

const publicFolderArtifactParamSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(128)
    .openapi({
      param: { name: "slug", in: "path" },
      description: "Published folder slug",
    }),
  artifactId: artifactIdSchema.openapi({
    param: { name: "artifactId", in: "path" },
    description: "Artifact identifier within the shared folder subtree",
  }),
});

const publicFolderArtifactResponseSchema = z.object({
  artifact: artifactSchema,
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
});

const createFolderRoute = createRoute({
  method: "post",
  path: "/v1/folders",
  tags: ["Folders"],
  summary: "Create a folder",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createFolderRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Folder created",
      content: { "application/json": { schema: folderSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Parent folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Folder slug conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listFoldersRoute = createRoute({
  method: "get",
  path: "/v1/folders",
  tags: ["Folders"],
  summary: "List all folders in the workspace",
  responses: {
    200: {
      description: "Folder summaries",
      content: { "application/json": { schema: listFoldersResponseSchema } },
    },
  },
});

const getFolderRoute = createRoute({
  method: "get",
  path: "/v1/folders/{id}",
  tags: ["Folders"],
  summary: "Get folder detail with ancestors, direct children, and direct artifacts",
  request: {
    params: folderIdParamSchema,
  },
  responses: {
    200: {
      description: "Folder detail",
      content: { "application/json": { schema: getFolderResponseSchema } },
    },
    404: {
      description: "Folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateFolderRoute = createRoute({
  method: "patch",
  path: "/v1/folders/{id}",
  tags: ["Folders"],
  summary: "Update folder metadata or parent",
  request: {
    params: folderIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateFolderRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated folder",
      content: { "application/json": { schema: folderSchema } },
    },
    400: {
      description: "Validation error or cycle detected",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Folder or parent folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Folder slug conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const moveFolderRoute = createRoute({
  method: "post",
  path: "/v1/folders/{id}/move",
  tags: ["Folders"],
  summary: "Move a folder to a new parent or workspace root",
  request: {
    params: folderIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: moveFolderRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Moved folder",
      content: { "application/json": { schema: folderSchema } },
    },
    400: {
      description: "Validation error or cycle detected",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Folder or parent folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const publishFolderRoute = createRoute({
  method: "post",
  path: "/v1/folders/{id}/publish",
  tags: ["Folders"],
  summary: "Publish a folder as unlisted or public",
  request: {
    params: folderIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: publishFolderRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Published folder",
      content: { "application/json": { schema: publishFolderResponseSchema } },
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
      description: "Folder slug conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const deleteFolderRoute = createRoute({
  method: "delete",
  path: "/v1/folders/{id}",
  tags: ["Folders"],
  summary: "Delete a folder (cascades subfolders, moves artifacts to root)",
  request: {
    params: folderIdParamSchema,
  },
  responses: {
    204: {
      description: "Folder deleted",
    },
    404: {
      description: "Folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const resolvePublicFolderRoute = createRoute({
  method: "get",
  path: "/v1/public/folders/{slug}",
  tags: ["Public Shares"],
  summary: "Resolve a public or unlisted folder and its subtree",
  request: {
    params: publicFolderSlugParamSchema,
  },
  responses: {
    200: {
      description: "Public folder with nested subfolders and artifacts",
      content: { "application/json": { schema: publicFolderResponseSchema } },
    },
    404: {
      description: "Folder not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const publicFolderArtifactPreviewTokenRoute = createRoute({
  method: "post",
  path: "/v1/public/folders/{slug}/artifacts/{artifactId}/preview-token",
  tags: ["Public Shares"],
  summary: "Mint a preview token for an artifact inside a public or unlisted folder",
  request: {
    params: publicFolderArtifactParamSchema,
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
      content: { "application/json": { schema: previewTokenResponseSchema } },
    },
    404: {
      description: "Folder, artifact, or version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const getPublicFolderArtifactRoute = createRoute({
  method: "get",
  path: "/v1/public/folders/{slug}/artifacts/{artifactId}",
  tags: ["Public Shares"],
  summary: "Get artifact metadata, latest version, and files inside a public or unlisted folder",
  request: {
    params: publicFolderArtifactParamSchema,
  },
  responses: {
    200: {
      description: "Artifact, latest version, and files",
      content: { "application/json": { schema: publicFolderArtifactResponseSchema } },
    },
    404: {
      description: "Folder or artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerFolderRoutes(app: OpenAPIHono<ApiEnv>, deps: FolderRouteDeps): void {
  app.on("POST", "/v1/folders", requireScope("artifacts:write"));
  app.openapi(createFolderRoute, async (c) => {
    const body = c.req.valid("json");
    const folder = await deps.folderService.createFolder({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      name: body.name,
      parentId: body.parentId,
      visibility: body.visibility,
      slug: body.slug,
    });

    return c.json(folder, 201);
  });

  app.on("GET", "/v1/folders", requireScope("artifacts:read"));
  app.openapi(listFoldersRoute, async (c) => {
    const items = await deps.folderService.listFolders(c.get("workspaceId"));
    return c.json({ items }, 200);
  });

  app.on("GET", "/v1/folders/:id", requireScope("artifacts:read"));
  app.openapi(getFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const result = await deps.folderService.getFolder(c.get("workspaceId"), id);
    return c.json(result, 200);
  });

  app.on("PATCH", "/v1/folders/:id", requireScope("artifacts:write"));
  app.openapi(updateFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const folder = await deps.folderService.updateFolder({
      workspaceId: c.get("workspaceId"),
      folderId: id,
      name: body.name,
      parentId: body.parentId,
      visibility: body.visibility,
      slug: body.slug,
    });

    return c.json(folder, 200);
  });

  app.on("POST", "/v1/folders/:id/move", requireScope("artifacts:write"));
  app.openapi(moveFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const folder = await deps.folderService.moveFolder({
      workspaceId: c.get("workspaceId"),
      folderId: id,
      parentId: body.parentId,
    });

    return c.json(folder, 200);
  });

  app.on("POST", "/v1/folders/:id/publish", requireScope("shares:write"));
  app.openapi(publishFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const published = await deps.folderService.publishFolder({
      workspaceId: c.get("workspaceId"),
      folderId: id,
      visibility: body?.visibility ?? "unlisted",
      slug: body?.slug,
      webOrigin: deps.config.webOrigin,
    });

    return c.json(published, 200);
  });

  app.on("DELETE", "/v1/folders/:id", requireScope("artifacts:delete"));
  app.openapi(deleteFolderRoute, async (c) => {
    const { id } = c.req.valid("param");
    await deps.folderService.deleteFolder(c.get("workspaceId"), id);
    return c.body(null, 204);
  });

  app.openapi(resolvePublicFolderRoute, async (c) => {
    const { slug } = c.req.valid("param");
    const resolved = await deps.folderService.resolvePublicFolder(slug);

    if (resolved.folder.visibility === "unlisted") {
      c.header("X-Robots-Tag", "noindex, nofollow");
    }

    return c.json(resolved, 200);
  });

  app.openapi(publicFolderArtifactPreviewTokenRoute, async (c) => {
    const { slug, artifactId } = c.req.valid("param");
    const body = c.req.valid("json");

    const { workspaceId } = await deps.folderService.assertArtifactInPublicFolder(slug, artifactId);

    const version = await deps.versionService.resolveVersion({
      workspaceId,
      artifactId,
      versionRef: body?.version ?? "latest",
    });

    const { token, expiresAt } = await mintPreviewToken(
      {
        artifactId,
        versionNumber: version.versionNumber,
        workspaceId,
      },
      deps.config.jwtSecret,
    );

    const previewOrigin = deps.config.previewOrigin.replace(/\/+$/, "");
    const previewUrl = `${previewOrigin}/p/${artifactId}/${version.versionNumber}?token=${token}`;

    return c.json(
      {
        token,
        expiresAt,
        previewUrl,
        artifactId,
        versionNumber: version.versionNumber,
      },
      200,
    );
  });

  app.openapi(getPublicFolderArtifactRoute, async (c) => {
    const { slug, artifactId } = c.req.valid("param");

    const { folder, workspaceId } = await deps.folderService.assertArtifactInPublicFolder(
      slug,
      artifactId,
    );

    const detail = await deps.artifactService.getArtifact({
      workspaceId,
      artifactId,
      includeFiles: true,
    });

    if (detail.latestVersion === null) {
      throw notFound(`Artifact "${artifactId}" has no published versions`);
    }

    if (folder.visibility === "unlisted") {
      c.header("X-Robots-Tag", "noindex, nofollow");
    }

    return c.json(
      {
        artifact: detail.artifact,
        version: detail.latestVersion,
        files: detail.files ?? [],
      },
      200,
    );
  });
}
