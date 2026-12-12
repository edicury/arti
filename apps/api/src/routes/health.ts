import type { ArtiDb } from "@arti/db";
import {
  type AuthMode,
  healthResponseSchema,
  type ReadyResponse,
  readyResponseSchema,
} from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { sql } from "drizzle-orm";
import type { Context } from "hono";
import type { ApiConfig } from "../config.js";
import type { ApiEnv } from "../middleware/auth.js";

export const API_VERSION = "0.1.0";

export interface HealthRouteDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly config: ApiConfig;
}

const getHealthRoute = createRoute({
  method: "get",
  path: "/v1/health",
  tags: ["Health"],
  summary: "Liveness check",
  responses: {
    200: {
      description: "Service is alive",
      content: {
        "application/json": {
          schema: healthResponseSchema,
        },
      },
    },
  },
});

const getReadyRoute = createRoute({
  method: "get",
  path: "/v1/ready",
  tags: ["Health"],
  summary: "Readiness check probing database and object storage",
  responses: {
    200: {
      description: "All dependencies are ready",
      content: {
        "application/json": {
          schema: readyResponseSchema,
        },
      },
    },
    503: {
      description: "One or more dependencies are unavailable",
      content: {
        "application/json": {
          schema: readyResponseSchema,
        },
      },
    },
  },
});

function resolveAuthMode(raw: string): AuthMode {
  return raw === "multi-user" ? "multi-user" : "local";
}

function formatErrorDetail(err: unknown): string {
  if (err instanceof Error && err.message.length > 0) {
    return err.message;
  }
  return "Unknown dependency error";
}

async function computeReadiness(deps: HealthRouteDeps): Promise<ReadyResponse> {
  let dbCheck: ReadyResponse["checks"]["db"];
  try {
    await deps.db.execute(sql`SELECT 1`);
    dbCheck = { ok: true };
  } catch (err) {
    dbCheck = { ok: false, detail: formatErrorDetail(err) };
  }

  let storageCheck: ReadyResponse["checks"]["storage"];
  try {
    const result = await deps.storage.healthcheck();
    if (result.ok) {
      storageCheck =
        result.detail !== undefined ? { ok: true, detail: result.detail } : { ok: true };
    } else {
      storageCheck =
        result.detail !== undefined
          ? { ok: false, detail: result.detail }
          : { ok: false, detail: "Storage healthcheck failed" };
    }
  } catch (err) {
    storageCheck = { ok: false, detail: formatErrorDetail(err) };
  }

  const allOk = dbCheck.ok && storageCheck.ok;
  return {
    status: allOk ? "ok" : "degraded",
    checks: {
      db: dbCheck,
      storage: storageCheck,
    },
  };
}

export function registerHealthRoutes(app: OpenAPIHono<ApiEnv>, deps: HealthRouteDeps): void {
  const handleHealth = (c: Context<ApiEnv>) => {
    return c.json(
      {
        status: "ok" as const,
        version: API_VERSION,
        authMode: resolveAuthMode(deps.config.authMode),
      },
      200,
    );
  };

  const handleReady = async (c: Context<ApiEnv>) => {
    const body = await computeReadiness(deps);
    if (body.status === "ok") {
      return c.json(body, 200);
    }
    return c.json(body, 503);
  };

  app.openapi(getHealthRoute, handleHealth);
  app.openapi(getReadyRoute, handleReady);

  // Kubernetes / container probe aliases
  app.get("/healthz", handleHealth);
  app.get("/readyz", handleReady);
}
