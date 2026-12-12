import {
  apiErrorSchema,
  apiKeyIdSchema,
  createApiKeyRequestSchema,
  createApiKeyResponseSchema,
  listApiKeysResponseSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { ApiKeyService, ApiKeySummary } from "../auth/api-key-service.js";
import { unauthorized } from "../errors.js";
import { type ApiEnv, requireScope } from "../middleware/auth.js";

export interface ApiKeyRouteDeps {
  readonly apiKeyService: ApiKeyService;
}

const apiKeyIdParamSchema = z.object({
  id: apiKeyIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "API key identifier",
  }),
});

function toPublicApiKeySummary(summary: ApiKeySummary) {
  return {
    id: summary.id,
    name: summary.name,
    keyPrefix: summary.keyPrefix,
    scopes: [...summary.scopes],
    expiresAt: summary.expiresAt,
    lastUsedAt: summary.lastUsedAt,
    revokedAt: summary.revokedAt,
    createdAt: summary.createdAt,
  };
}

const createApiKeyRoute = createRoute({
  method: "post",
  path: "/v1/api-keys",
  tags: ["API Keys"],
  summary: "Create a scoped API key (plaintext returned once)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createApiKeyRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "API key created",
      content: {
        "application/json": {
          schema: createApiKeyResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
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

const listApiKeysRoute = createRoute({
  method: "get",
  path: "/v1/api-keys",
  tags: ["API Keys"],
  summary: "List API keys for the current workspace",
  responses: {
    200: {
      description: "Workspace API keys",
      content: {
        "application/json": {
          schema: listApiKeysResponseSchema,
        },
      },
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

const revokeApiKeyRoute = createRoute({
  method: "delete",
  path: "/v1/api-keys/{id}",
  tags: ["API Keys"],
  summary: "Revoke an API key",
  request: {
    params: apiKeyIdParamSchema,
  },
  responses: {
    204: {
      description: "API key revoked",
    },
    401: {
      description: "Authentication required",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Missing required scope",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "API key not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerApiKeyRoutes(app: OpenAPIHono<ApiEnv>, deps: ApiKeyRouteDeps): void {
  app.use("/v1/api-keys", requireScope("keys:manage"));
  app.use("/v1/api-keys/*", requireScope("keys:manage"));

  app.openapi(createApiKeyRoute, async (c) => {
    const actorId = c.get("actorId");
    if (actorId === null) {
      throw unauthorized("Authentication required");
    }

    const body = c.req.valid("json");
    const result = await deps.apiKeyService.createApiKey({
      userId: actorId,
      workspaceId: c.get("workspaceId"),
      name: body.name,
      scopes: body.scopes,
      expiresAt: body.expiresAt !== undefined ? new Date(body.expiresAt) : null,
    });

    return c.json(
      {
        apiKey: toPublicApiKeySummary(result.apiKey),
        plaintextKey: result.plaintextKey,
      },
      201,
    );
  });

  app.openapi(listApiKeysRoute, async (c) => {
    const items = await deps.apiKeyService.listApiKeys({
      workspaceId: c.get("workspaceId"),
    });

    return c.json(
      {
        items: items.map(toPublicApiKeySummary),
      },
      200,
    );
  });

  app.openapi(revokeApiKeyRoute, async (c) => {
    const { id } = c.req.valid("param");
    await deps.apiKeyService.revokeApiKey({
      workspaceId: c.get("workspaceId"),
      apiKeyId: id,
    });

    return c.body(null, 204);
  });
}
