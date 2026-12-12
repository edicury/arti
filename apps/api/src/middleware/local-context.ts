import { LOCAL_WORKSPACE_ID } from "@arti/db";
import { ALL_API_SCOPES } from "@arti/shared";
import type { MiddlewareHandler } from "hono";
import type { ApiEnv, ApiVariables } from "./auth.js";

export type { ApiEnv, ApiVariables };

export const LOCAL_ACTOR_ID = "local_owner" as const;

export const localContextMiddleware: MiddlewareHandler<ApiEnv> = async (c, next) => {
  c.set("authMode", "local");
  c.set("workspaceId", LOCAL_WORKSPACE_ID);
  c.set("actorId", LOCAL_ACTOR_ID);
  c.set("scopes", ALL_API_SCOPES);
  c.set("user", undefined);
  await next();
};
