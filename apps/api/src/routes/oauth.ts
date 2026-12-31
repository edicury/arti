import {
  API_SCOPES,
  apiErrorSchema,
  oauthDcrRequestSchema,
  oauthDcrResponseSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  isRegisteredRedirectUri,
  type OAuthService,
  OAuthTokenError,
} from "../auth/oauth-service.js";
import type { ApiConfig } from "../config.js";
import { badRequest, unauthorized } from "../errors.js";
import type { ApiEnv } from "../middleware/auth.js";
import { renderOAuthConsentHtml } from "./oauth-consent-html.js";

export interface OAuthRouteDeps {
  readonly oauthService: OAuthService;
  readonly config: ApiConfig;
}

const VALID_SCOPE_SET: ReadonlySet<string> = new Set(API_SCOPES);

function prefersHtml(acceptHeader: string | undefined): boolean {
  if (acceptHeader === undefined) {
    return false;
  }
  const lower = acceptHeader.toLowerCase();
  return lower.includes("text/html") && !lower.includes("application/json");
}

function normalizeRequestedScope(rawScope: string | undefined): string {
  const trimmed = (rawScope ?? "").trim();
  const effective = trimmed.length > 0 ? trimmed : "artifacts:read";
  const tokens = effective.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    throw badRequest("At least one valid OAuth scope is required");
  }
  for (const token of tokens) {
    if (!VALID_SCOPE_SET.has(token)) {
      throw badRequest(`Unsupported OAuth scope: ${token}`);
    }
  }
  return [...new Set(tokens)].join(" ");
}

function extractBasicAuthClientId(authHeader: string | undefined): string | undefined {
  if (authHeader === undefined) {
    return undefined;
  }
  const match = /^Basic\s+(\S+)$/i.exec(authHeader.trim());
  const encoded = match?.[1];
  if (encoded === undefined || encoded.length === 0) {
    return undefined;
  }
  try {
    const decoded = Buffer.from(encoded, "base64").toString("utf8");
    const colonIdx = decoded.indexOf(":");
    const rawId = colonIdx >= 0 ? decoded.slice(0, colonIdx) : decoded;
    const trimmed = decodeURIComponent(rawId).trim();
    return trimmed.length > 0 ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

async function parseFormOrJsonBody(c: Context<ApiEnv>): Promise<Record<string, string>> {
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const text = await c.req.text();
    const params = new URLSearchParams(text);
    const result: Record<string, string> = {};
    for (const [key, value] of params.entries()) {
      result[key] = value;
    }
    return result;
  }

  if (contentType.includes("application/json") || contentType.length === 0) {
    let parsed: unknown;
    try {
      parsed = await c.req.json();
    } catch {
      throw badRequest("Request body must be valid JSON or application/x-www-form-urlencoded");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw badRequest("Request body must be an object");
    }
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string") {
        result[key] = value;
      } else if (typeof value === "boolean" || typeof value === "number") {
        result[key] = String(value);
      }
    }
    return result;
  }

  throw badRequest(
    "Unsupported Content-Type; expected application/x-www-form-urlencoded or application/json",
  );
}

const registerDcrRoute = createRoute({
  method: "post",
  path: "/oauth/register",
  tags: ["OAuth 2.1"],
  summary: "Dynamic Client Registration (RFC 7591)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: oauthDcrRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "OAuth client registered",
      content: {
        "application/json": {
          schema: oauthDcrResponseSchema,
        },
      },
    },
    400: {
      description: "Invalid client metadata",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerOAuthRoutes(app: OpenAPIHono<ApiEnv>, deps: OAuthRouteDeps): void {
  const { oauthService } = deps;

  app.get("/.well-known/oauth-protected-resource", (c) => {
    return c.json(oauthService.getProtectedResourceMetadata(), 200);
  });

  app.get("/.well-known/oauth-authorization-server", (c) => {
    return c.json(oauthService.getAuthorizationServerMetadata(), 200);
  });

  app.openapi(registerDcrRoute, async (c) => {
    const body = c.req.valid("json");
    const client = await oauthService.registerDcrClient({
      clientName: body.client_name,
      redirectUris: body.redirect_uris,
      grantTypes: body.grant_types,
    });

    return c.json(
      {
        client_id: client.clientId,
        client_name: client.clientName,
        redirect_uris: [...client.redirectUris],
        grant_types: [...client.grantTypes],
        token_endpoint_auth_method: "none",
      },
      201,
    );
  });

  app.get("/oauth/authorize", async (c) => {
    const responseType = c.req.query("response_type") ?? "";
    const clientId = c.req.query("client_id") ?? "";
    const redirectUri = c.req.query("redirect_uri") ?? "";
    const codeChallenge = c.req.query("code_challenge") ?? "";
    const codeChallengeMethod = c.req.query("code_challenge_method") ?? "";
    const state = c.req.query("state");
    const resource = c.req.query("resource");
    const scope = normalizeRequestedScope(c.req.query("scope"));

    if (responseType !== "code") {
      throw badRequest('response_type must be "code"');
    }
    if (codeChallengeMethod !== "S256") {
      throw badRequest("PKCE S256 code_challenge_method is required");
    }
    if (codeChallenge.trim().length === 0) {
      throw badRequest("PKCE code_challenge is required");
    }

    const client = await oauthService.resolveClient(clientId);
    if (!isRegisteredRedirectUri(client.redirectUris, redirectUri)) {
      throw badRequest("redirect_uri does not match any registered client redirect URI");
    }

    const summary = {
      client_id: client.clientId,
      client_name: client.clientName,
      redirect_uri: redirectUri,
      scope,
      state: state ?? null,
      resource: resource ?? null,
      code_challenge_method: "S256" as const,
    };

    if (prefersHtml(c.req.header("accept"))) {
      if (deps.config.authMode === "multi-user") {
        const consentUrl = new URL("/oauth/consent", deps.config.webOrigin.replace(/\/+$/, ""));
        const incomingParams = new URL(c.req.url).searchParams;
        for (const [k, v] of incomingParams.entries()) {
          consentUrl.searchParams.set(k, v);
        }
        consentUrl.searchParams.set("scope", scope);
        return c.redirect(consentUrl.toString(), 302);
      }
      const html = renderOAuthConsentHtml({
        clientId: client.clientId,
        clientName: client.clientName,
        redirectUri,
        scope,
        state,
        resource,
        codeChallenge,
        codeChallengeMethod: "S256",
        authMode: deps.config.authMode,
      });
      return c.html(html, 200);
    }

    return c.json(summary, 200);
  });

  app.post("/oauth/authorize", async (c) => {
    const actorId = c.get("actorId");
    const workspaceId = c.get("workspaceId");
    if (actorId === null || workspaceId.length === 0) {
      throw unauthorized("Authentication required");
    }

    const body = await parseFormOrJsonBody(c);
    const responseType = body.response_type ?? "code";
    if (responseType !== "code") {
      throw badRequest('response_type must be "code"');
    }

    if (body.approved === "false") {
      if (prefersHtml(c.req.header("accept")) && (body.redirect_uri ?? "").length > 0) {
        const denyUrl = new URL(body.redirect_uri ?? "");
        denyUrl.searchParams.set("error", "access_denied");
        if (body.state !== undefined && body.state.length > 0) {
          denyUrl.searchParams.set("state", body.state);
        }
        return c.redirect(denyUrl.toString(), 302);
      }
      throw badRequest("Authorization request was denied by the user");
    }

    const clientId = body.client_id ?? "";
    const redirectUri = body.redirect_uri ?? "";
    const codeChallenge = body.code_challenge ?? "";
    const codeChallengeMethod = body.code_challenge_method ?? "";
    const scope = normalizeRequestedScope(body.scope);
    const state = body.state;
    const resource =
      body.resource !== undefined && body.resource.length > 0 ? body.resource : undefined;

    const { code } = await oauthService.createAuthorizationCode({
      clientId,
      userId: actorId,
      workspaceId,
      redirectUri,
      scope,
      resource,
      codeChallenge,
      codeChallengeMethod,
    });

    const redirectUrl = new URL(redirectUri);
    redirectUrl.searchParams.set("code", code);
    if (state !== undefined && state.length > 0) {
      redirectUrl.searchParams.set("state", state);
    }
    const redirectTo = redirectUrl.toString();

    if (prefersHtml(c.req.header("accept"))) {
      return c.redirect(redirectTo, 302);
    }

    return c.json(
      {
        code,
        state: state ?? null,
        redirectTo,
      },
      200,
    );
  });

  app.post("/oauth/token", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Pragma", "no-cache");

    let body: Record<string, string>;
    try {
      body = await parseFormOrJsonBody(c);
    } catch (err) {
      return c.json(
        {
          error: "invalid_request",
          error_description: err instanceof Error ? err.message : "Invalid token request body",
        },
        400,
      );
    }

    const grantType = body.grant_type ?? "";
    const clientId =
      body.client_id?.trim() || extractBasicAuthClientId(c.req.header("Authorization"));

    try {
      if (grantType === "authorization_code") {
        const resource =
          body.resource !== undefined && body.resource.length > 0 ? body.resource : undefined;
        const tokens = await oauthService.exchangeCodeForTokens({
          code: body.code ?? "",
          clientId: clientId ?? "",
          redirectUri: body.redirect_uri ?? "",
          codeVerifier: body.code_verifier ?? "",
          resource,
        });
        return c.json(tokens, 200);
      }

      if (grantType === "refresh_token") {
        const tokens = await oauthService.refreshOAuthToken({
          refreshToken: body.refresh_token ?? "",
          ...(clientId !== undefined ? { clientId } : {}),
        });
        return c.json(tokens, 200);
      }

      return c.json(
        {
          error: "unsupported_grant_type",
          error_description: `Unsupported grant_type: ${grantType}`,
        },
        400,
      );
    } catch (err) {
      if (err instanceof OAuthTokenError) {
        return c.json(
          {
            error: err.oauthError,
            error_description: err.message,
          },
          err.status,
        );
      }
      throw err;
    }
  });

  app.post("/oauth/revoke", async (c) => {
    const body = await parseFormOrJsonBody(c);
    const token = body.token ?? "";
    await oauthService.revokeToken({ token });
    return c.json({ revoked: true }, 200);
  });
}
