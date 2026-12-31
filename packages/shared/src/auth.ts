import { z } from "zod";
import { authModeSchema } from "./api/health.js";
import { isoTimestampSchema } from "./domain.js";

export const API_SCOPES = [
  "artifacts:read",
  "artifacts:write",
  "artifacts:delete",
  "shares:write",
  "keys:manage",
] as const;

export const apiScopeSchema = z.enum(API_SCOPES);

export type ApiScope = z.infer<typeof apiScopeSchema>;

export const ALL_API_SCOPES: readonly ApiScope[] = API_SCOPES;

export const publicConfigResponseSchema = z.object({
  authMode: authModeSchema,
  registrationEnabled: z.boolean(),
  previewOrigin: z.string(),
  /** Whether each artifact renders on its own subdomain of previewOrigin. */
  previewIsolation: z.boolean(),
});

export type PublicConfigResponse = z.infer<typeof publicConfigResponseSchema>;

export const registerRequestSchema = z.object({
  email: z.string().email().max(255),
  name: z.string().min(1).max(120),
  password: z.string().min(8).max(128),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  workspaceId: z.string(),
  createdAt: isoTimestampSchema,
});

export type AuthUser = z.infer<typeof authUserSchema>;

export const authSessionResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int(),
  user: authUserSchema,
});

export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;

export const authMeResponseSchema = z.object({
  mode: authModeSchema,
  user: authUserSchema,
  scopes: z.array(apiScopeSchema),
});

export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;

export const createApiKeyRequestSchema = z.object({
  name: z.string().min(1).max(120),
  scopes: z.array(apiScopeSchema).min(1),
  expiresAt: isoTimestampSchema.optional(),
});

export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;

export const apiKeySummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(apiScopeSchema),
  expiresAt: isoTimestampSchema.nullable(),
  lastUsedAt: isoTimestampSchema.nullable(),
  revokedAt: isoTimestampSchema.nullable(),
  createdAt: isoTimestampSchema,
});

export type ApiKeySummary = z.infer<typeof apiKeySummarySchema>;

export const createApiKeyResponseSchema = z.object({
  apiKey: apiKeySummarySchema,
  plaintextKey: z.string(),
});

export type CreateApiKeyResponse = z.infer<typeof createApiKeyResponseSchema>;

export const listApiKeysResponseSchema = z.object({
  items: z.array(apiKeySummarySchema),
});

export type ListApiKeysResponse = z.infer<typeof listApiKeysResponseSchema>;

export const oauthDcrRequestSchema = z.object({
  client_name: z.string().min(1).max(200),
  redirect_uris: z.array(z.string().url()).min(1),
  grant_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
});

export type OAuthDcrRequest = z.infer<typeof oauthDcrRequestSchema>;

export const oauthDcrResponseSchema = z.object({
  client_id: z.string(),
  client_name: z.string(),
  redirect_uris: z.array(z.string()),
  grant_types: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
});

export type OAuthDcrResponse = z.infer<typeof oauthDcrResponseSchema>;

export const oauthTokenResponseSchema = z.object({
  access_token: z.string(),
  token_type: z.literal("Bearer"),
  expires_in: z.number().int(),
  scope: z.string(),
  refresh_token: z.string().optional(),
});

export type OAuthTokenResponse = z.infer<typeof oauthTokenResponseSchema>;
