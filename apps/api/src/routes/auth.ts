import { LOCAL_WORKSPACE_ID } from "@arti/db";
import {
  ALL_API_SCOPES,
  apiErrorSchema,
  authMeResponseSchema,
  authSessionResponseSchema,
  loginRequestSchema,
  publicConfigResponseSchema,
  registerRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { SessionService } from "../auth/session-service.js";
import type { ApiConfig } from "../config.js";
import { notFound, unauthorized } from "../errors.js";
import type { ApiEnv } from "../middleware/auth.js";
import { LOCAL_ACTOR_ID } from "../middleware/local-context.js";

/**
 * In production the __Host- prefix makes browsers refuse a cookie of this name set from another
 * subdomain, such as an artifact's. It requires Secure and Path=/, so plain-http development keeps
 * the bare name.
 */
export function refreshCookieName(config: Pick<ApiConfig, "nodeEnv">): string {
  return config.nodeEnv === "production" ? "__Host-arti_refresh" : "arti_refresh";
}
const REFRESH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface AuthRouteDeps {
  readonly config: ApiConfig;
  readonly sessionService: SessionService;
}

export function extractClientIp(c: Context<ApiEnv>): string | undefined {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded !== undefined && forwarded.trim().length > 0) {
    const first = forwarded.split(",")[0]?.trim();
    if (first !== undefined && first.length > 0) {
      return first;
    }
  }
  const realIp = c.req.header("x-real-ip")?.trim();
  return realIp !== undefined && realIp.length > 0 ? realIp : undefined;
}

function setRefreshCookie(c: Context<ApiEnv>, config: ApiConfig, refreshToken: string): void {
  setCookie(c, refreshCookieName(config), refreshToken, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: config.nodeEnv === "production",
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  });
}

function clearRefreshCookie(c: Context<ApiEnv>, config: ApiConfig): void {
  deleteCookie(c, refreshCookieName(config), {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    secure: config.nodeEnv === "production",
  });
}

const getConfigRoute = createRoute({
  method: "get",
  path: "/v1/config",
  tags: ["Auth"],
  summary: "Get public runtime configuration for clients and Studio UI",
  responses: {
    200: {
      description: "Public runtime configuration",
      content: {
        "application/json": {
          schema: publicConfigResponseSchema,
        },
      },
    },
  },
});

const registerRoute = createRoute({
  method: "post",
  path: "/v1/auth/register",
  tags: ["Auth"],
  summary: "Register a new user account and issue session tokens",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: registerRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Account registered and session created",
      content: {
        "application/json": {
          schema: authSessionResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Registration is disabled",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Unavailable in local auth mode",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Email already registered",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const loginRoute = createRoute({
  method: "post",
  path: "/v1/auth/login",
  tags: ["Auth"],
  summary: "Sign in with email and password",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: loginRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Signed in and session created",
      content: {
        "application/json": {
          schema: authSessionResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    401: {
      description: "Invalid credentials",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Unavailable in local auth mode",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    429: {
      description: "Too many failed login attempts",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const refreshRoute = createRoute({
  method: "post",
  path: "/v1/auth/refresh",
  tags: ["Auth"],
  summary: "Rotate refresh token cookie and issue a fresh access token",
  responses: {
    200: {
      description: "Session refreshed",
      content: {
        "application/json": {
          schema: authSessionResponseSchema,
        },
      },
    },
    401: {
      description: "Invalid, expired, or replayed refresh token",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Unavailable in local auth mode",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const logoutRoute = createRoute({
  method: "post",
  path: "/v1/auth/logout",
  tags: ["Auth"],
  summary: "Revoke the active refresh token family and clear cookie",
  responses: {
    204: {
      description: "Logged out",
    },
  },
});

const meRoute = createRoute({
  method: "get",
  path: "/v1/auth/me",
  tags: ["Auth"],
  summary: "Return the authenticated user, auth mode, and effective scopes",
  responses: {
    200: {
      description: "Current authentication context",
      content: {
        "application/json": {
          schema: authMeResponseSchema,
        },
      },
    },
    401: {
      description: "Authentication required",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerAuthRoutes(app: OpenAPIHono<ApiEnv>, deps: AuthRouteDeps): void {
  const { config, sessionService } = deps;

  app.openapi(getConfigRoute, (c) => {
    return c.json(
      {
        authMode: config.authMode,
        registrationEnabled: config.allowRegistration,
        previewOrigin: config.previewOrigin,
        previewIsolation: config.previewIsolation,
      },
      200,
    );
  });

  app.openapi(registerRoute, async (c) => {
    if (config.authMode === "local") {
      throw notFound("Registration is not available in local auth mode");
    }

    const body = c.req.valid("json");
    const result = await sessionService.register({
      email: body.email,
      name: body.name,
      password: body.password,
      userAgent: c.req.header("user-agent"),
      ipAddress: extractClientIp(c),
    });

    setRefreshCookie(c, config, result.refreshToken);

    return c.json(
      {
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        user: result.user,
      },
      201,
    );
  });

  app.openapi(loginRoute, async (c) => {
    if (config.authMode === "local") {
      throw notFound("Login is not available in local auth mode");
    }

    const body = c.req.valid("json");
    const result = await sessionService.login({
      email: body.email,
      password: body.password,
      userAgent: c.req.header("user-agent"),
      ipAddress: extractClientIp(c),
    });

    setRefreshCookie(c, config, result.refreshToken);

    return c.json(
      {
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        user: result.user,
      },
      200,
    );
  });

  app.openapi(refreshRoute, async (c) => {
    if (config.authMode === "local") {
      throw notFound("Session refresh is not available in local auth mode");
    }

    const rawRefreshToken = getCookie(c, refreshCookieName(config)) ?? "";
    if (rawRefreshToken.length === 0) {
      throw unauthorized("Refresh token cookie is required");
    }

    const result = await sessionService.refresh({
      rawRefreshToken,
      userAgent: c.req.header("user-agent"),
      ipAddress: extractClientIp(c),
    });

    setRefreshCookie(c, config, result.refreshToken);

    return c.json(
      {
        accessToken: result.accessToken,
        expiresIn: result.expiresIn,
        user: result.user,
      },
      200,
    );
  });

  app.openapi(logoutRoute, async (c) => {
    const rawRefreshToken = getCookie(c, refreshCookieName(config)) ?? "";
    if (rawRefreshToken.length > 0) {
      await sessionService.logout({ rawRefreshToken });
    }

    clearRefreshCookie(c, config);
    return c.body(null, 204);
  });

  app.openapi(meRoute, async (c) => {
    if (config.authMode === "local") {
      return c.json(
        {
          mode: "local" as const,
          user: {
            id: LOCAL_ACTOR_ID,
            email: "local@arti.local",
            name: "Local Owner",
            workspaceId: LOCAL_WORKSPACE_ID,
            createdAt: new Date(0).toISOString(),
          },
          scopes: [...ALL_API_SCOPES],
        },
        200,
      );
    }

    const actorId = c.get("actorId");
    if (actorId === null) {
      throw unauthorized("Authentication required");
    }

    const user = await sessionService.getUserById(actorId);
    if (user === null) {
      throw unauthorized("Account not found");
    }

    return c.json(
      {
        mode: "multi-user" as const,
        user,
        scopes: [...c.get("scopes")],
      },
      200,
    );
  });
}
