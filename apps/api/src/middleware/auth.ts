import { type ArtiDb, LOCAL_WORKSPACE_ID } from "@arti/db";
import { ALL_API_SCOPES, type ApiScope } from "@arti/shared";
import type { Context, MiddlewareHandler } from "hono";
import { API_KEY_TOKEN_PREFIX, type ApiKeyService } from "../auth/api-key-service.js";
import { verifyAccessToken } from "../auth/jwt.js";
import type { OAuthService } from "../auth/oauth-service.js";
import { timingSafeEqualStr } from "../auth/password.js";
import type { ApiConfig, AuthMode } from "../config.js";
import { forbidden, toErrorEnvelope, unauthorized } from "../errors.js";
import { LOCAL_ACTOR_ID } from "./local-context.js";

export interface AuthenticatedUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

export type AuthPrincipal = "session" | "api_key" | "oauth" | "local";

export interface ApiVariables {
  requestId: string;
  workspaceId: string;
  actorId: string | null;
  authMode: AuthMode;
  authPrincipal: AuthPrincipal;
  scopes: readonly ApiScope[];
  user?: AuthenticatedUser | undefined;
}

export interface ApiEnv {
  Variables: ApiVariables;
}

export interface AuthMiddlewareDeps {
  readonly db: ArtiDb;
  readonly config: ApiConfig;
  readonly apiKeyService: ApiKeyService;
  readonly oauthService: OAuthService;
}

const BOARD_ATTACHMENT_TICKET_UPLOAD_PATH_RE =
  /^\/v1\/boards\/[^/]+\/cards\/[^/]+\/attachments\/upload\/?$/;

const ARTIFACT_ASSET_TICKET_UPLOAD_PATH_RE = /^\/v1\/artifacts\/[^/]+\/assets\/upload$/;

function isTicketAuthenticatedUploadPath(path: string, method: string): boolean {
  return (
    method === "POST" &&
    (BOARD_ATTACHMENT_TICKET_UPLOAD_PATH_RE.test(path) ||
      ARTIFACT_ASSET_TICKET_UPLOAD_PATH_RE.test(path))
  );
}

function isPublicAllowlistedPath(path: string, method: string): boolean {
  if (isTicketAuthenticatedUploadPath(path, method)) {
    return true;
  }

  if (
    path === "/v1/health" ||
    path === "/v1/ready" ||
    path === "/healthz" ||
    path === "/readyz" ||
    path === "/v1/config" ||
    path === "/v1/runtime/capabilities" ||
    path === "/openapi.json" ||
    path === "/docs" ||
    path === "/v1/auth/register" ||
    path === "/v1/auth/login" ||
    path === "/v1/auth/refresh" ||
    path === "/v1/auth/logout" ||
    path === "/oauth/register" ||
    path === "/oauth/token" ||
    path === "/oauth/revoke"
  ) {
    return true;
  }

  if (path === "/oauth/authorize" && method === "GET") {
    return true;
  }

  return (
    path === "/v1/public" ||
    path.startsWith("/v1/public/") ||
    path.startsWith("/v1/internal/preview/") ||
    path.startsWith("/.well-known/")
  );
}

function isProtectedApiPath(path: string): boolean {
  return (
    path === "/v1/artifacts" ||
    path.startsWith("/v1/artifacts/") ||
    path === "/v1/folders" ||
    path.startsWith("/v1/folders/") ||
    path === "/v1/boards" ||
    path.startsWith("/v1/boards/") ||
    path === "/v1/backup" ||
    path.startsWith("/v1/backup/") ||
    path === "/v1/shares" ||
    path.startsWith("/v1/shares/") ||
    path === "/v1/api-keys" ||
    path.startsWith("/v1/api-keys/")
  );
}

function isMultiUserProtectedPath(path: string, method: string): boolean {
  return (
    isProtectedApiPath(path) ||
    path === "/v1/auth/me" ||
    (path === "/oauth/authorize" && method === "POST")
  );
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (authorizationHeader === undefined) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

function unauthorizedResponse(c: Context<ApiEnv>, config: ApiConfig, message: string): Response {
  const origin = config.apiOrigin.replace(/\/+$/, "");
  c.header(
    "WWW-Authenticate",
    `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
  );
  const envelope = toErrorEnvelope(unauthorized(message), c.get("requestId"));
  return c.json(envelope.body, 401);
}

export function createAuthMiddleware(deps: AuthMiddlewareDeps): MiddlewareHandler<ApiEnv> {
  const { config, apiKeyService, oauthService } = deps;

  return async (c, next) => {
    const authMode: AuthMode = config.authMode;
    c.set("authMode", authMode);

    if (authMode === "local") {
      if (isTicketAuthenticatedUploadPath(c.req.path, c.req.method)) {
        c.set("workspaceId", "");
        c.set("actorId", null);
        c.set("authPrincipal", "local");
        c.set("scopes", []);
        c.set("user", undefined);
        await next();
        return;
      }

      if (config.artiApiKey !== undefined && isProtectedApiPath(c.req.path)) {
        const bearer = extractBearerToken(c.req.header("Authorization"));
        if (bearer === null || !timingSafeEqualStr(bearer, config.artiApiKey)) {
          return unauthorizedResponse(c, config, "Invalid or missing API key");
        }
      }

      c.set("workspaceId", LOCAL_WORKSPACE_ID);
      c.set("actorId", LOCAL_ACTOR_ID);
      c.set("authPrincipal", "local");
      c.set("scopes", ALL_API_SCOPES);
      c.set("user", undefined);
      await next();
      return;
    }

    if (isPublicAllowlistedPath(c.req.path, c.req.method)) {
      c.set("workspaceId", "");
      c.set("actorId", null);
      c.set("authPrincipal", "local");
      c.set("scopes", []);
      c.set("user", undefined);
      await next();
      return;
    }

    const bearer = extractBearerToken(c.req.header("Authorization"));

    if (bearer === null) {
      if (isMultiUserProtectedPath(c.req.path, c.req.method)) {
        return unauthorizedResponse(c, config, "Authentication required");
      }
      c.set("workspaceId", "");
      c.set("actorId", null);
      c.set("authPrincipal", "local");
      c.set("scopes", []);
      c.set("user", undefined);
      await next();
      return;
    }

    if (bearer.startsWith(API_KEY_TOKEN_PREFIX)) {
      const apiKey = await apiKeyService.authenticateApiKey(bearer);
      if (apiKey === null) {
        return unauthorizedResponse(c, config, "Invalid or revoked API key");
      }
      c.set("workspaceId", apiKey.workspaceId);
      c.set("actorId", apiKey.userId);
      c.set("authPrincipal", "api_key");
      c.set("scopes", apiKey.scopes);
      c.set("user", undefined);
      await next();
      return;
    }

    if (bearer.split(".").length === 3) {
      try {
        const payload = await verifyAccessToken(bearer, config.jwtSecret);
        c.set("workspaceId", payload.workspaceId);
        c.set("actorId", payload.userId);
        c.set("authPrincipal", "session");
        c.set("scopes", payload.scopes);
        c.set("user", {
          id: payload.userId,
          email: payload.email,
          name: payload.name,
        });
      } catch {
        return unauthorizedResponse(c, config, "Invalid or expired access token");
      }
      await next();
      return;
    }

    const oauthToken = await oauthService.authenticateOAuthToken(bearer);
    if (oauthToken === null) {
      return unauthorizedResponse(c, config, "Invalid or expired OAuth access token");
    }

    c.set("workspaceId", oauthToken.workspaceId);
    c.set("actorId", oauthToken.userId);
    c.set("authPrincipal", "oauth");
    c.set("scopes", oauthToken.scopes);
    c.set("user", undefined);
    await next();
  };
}

export function requireScope(scope: ApiScope): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const scopes = c.get("scopes") ?? [];
    if (!scopes.includes(scope)) {
      throw forbidden(`Missing required scope: ${scope}`, { requiredScope: scope });
    }
    await next();
  };
}

export function isAgentClientRequest(c: Context<ApiEnv>): boolean {
  const clientHeader = c.req.header("x-arti-client")?.trim().toLowerCase();
  const actorHeader = c.req.header("x-arti-actor-type")?.trim().toLowerCase();
  return clientHeader === "mcp" || actorHeader === "agent";
}

/**
 * Resolves the authoritative actor type for board transition & approval enforcement.
 * - In multi-user mode, ONLY authenticated JWT human sessions ("session") are "human".
 *   API keys and OAuth tokens are ALWAYS "agent" regardless of any body-declared actorType.
 * - In local mode, requests carrying X-Arti-Client: mcp, X-Arti-Actor-Type: agent, or
 *   declaredActorType === "agent" are treated as "agent"; otherwise "human".
 */
export function resolveBoardActorType(
  c: Context<ApiEnv>,
  declaredActorType?: "human" | "agent",
): "human" | "agent" {
  const authMode = c.get("authMode");
  const authPrincipal = c.get("authPrincipal");

  if (authMode === "multi-user") {
    if (authPrincipal === "session" && c.get("user") !== undefined && !isAgentClientRequest(c)) {
      return declaredActorType === "agent" ? "agent" : "human";
    }
    return "agent";
  }

  if (isAgentClientRequest(c) || declaredActorType === "agent") {
    return "agent";
  }
  return "human";
}

/**
 * Ensures only authenticated human owners/admins can mutate board workflow policy.
 * Rejects agent/API-key/OAuth privilege escalation attempts.
 */
export function assertCanMutateBoardWorkflow(c: Context<ApiEnv>): void {
  const authMode = c.get("authMode");
  const authPrincipal = c.get("authPrincipal");

  if (authMode === "multi-user") {
    if (authPrincipal !== "session" || c.get("user") === undefined || isAgentClientRequest(c)) {
      throw forbidden(
        "Only authenticated human board owners/admins can modify board workflow policies. API keys, OAuth tokens, and agents cannot escalate workflow permissions.",
        { code: "WORKFLOW_POLICY_FORBIDDEN", authPrincipal },
      );
    }
    return;
  }

  if (isAgentClientRequest(c)) {
    throw forbidden(
      "Agents cannot modify board workflow policies. Use Arti Studio as the board owner.",
      { code: "WORKFLOW_POLICY_FORBIDDEN", authPrincipal },
    );
  }
}

/**
 * Ensures only authenticated humans can grant or revoke human approval records.
 */
export function assertCanManageHumanApprovals(c: Context<ApiEnv>): void {
  const authMode = c.get("authMode");
  const authPrincipal = c.get("authPrincipal");

  if (authMode === "multi-user") {
    if (authPrincipal !== "session" || c.get("user") === undefined || isAgentClientRequest(c)) {
      throw forbidden(
        "Only authenticated human users can grant or revoke human approvals. Agents cannot self-approve transitions.",
        { code: "HUMAN_APPROVAL_FORBIDDEN", authPrincipal },
      );
    }
    return;
  }

  if (isAgentClientRequest(c)) {
    throw forbidden(
      "Agents cannot grant or revoke human approvals. Use Arti Studio as a human reviewer.",
      { code: "HUMAN_APPROVAL_FORBIDDEN", authPrincipal },
    );
  }
}
