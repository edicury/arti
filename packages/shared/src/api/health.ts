import { z } from "zod";

export const AUTH_MODES = ["local", "multi-user"] as const;

export type AuthMode = (typeof AUTH_MODES)[number];

export const authModeSchema = z.enum(AUTH_MODES);

export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string().min(1),
  authMode: authModeSchema,
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readinessCheckSchema = z.object({
  ok: z.boolean(),
  detail: z.string().optional(),
});

export type ReadinessCheck = z.infer<typeof readinessCheckSchema>;

export const READY_STATUSES = ["ok", "degraded"] as const;

export type ReadyStatus = (typeof READY_STATUSES)[number];

export const readyStatusSchema = z.enum(READY_STATUSES);

export const readyResponseSchema = z.object({
  status: readyStatusSchema,
  checks: z.object({
    db: readinessCheckSchema,
    storage: readinessCheckSchema,
  }),
});

export type ReadyResponse = z.infer<typeof readyResponseSchema>;
