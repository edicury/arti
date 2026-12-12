import { z } from "zod";
import { versionRefSchema } from "./api/versions.js";

export const VIEWPORT_PRESETS = {
  desktop: { width: 1280, height: 720 },
  mobile: { width: 390, height: 844 },
} as const;

export const viewportPresetSchema = z.enum(["desktop", "mobile"]);
export type ViewportPreset = z.infer<typeof viewportPresetSchema>;

export const THUMBNAIL_STATUSES = ["pending", "ready", "failed", "skipped"] as const;
export const thumbnailStatusSchema = z.enum(THUMBNAIL_STATUSES);
export type ThumbnailStatus = z.infer<typeof thumbnailStatusSchema>;

export const INSPECTION_STATUSES = ["passed", "issues_detected", "failed"] as const;
export const inspectionStatusSchema = z.enum(INSPECTION_STATUSES);
export type InspectionStatus = z.infer<typeof inspectionStatusSchema>;

export const inspectArtifactInputSchema = z.object({
  version: versionRefSchema.optional(),
  viewport: viewportPresetSchema.default("desktop"),
  waitMs: z.number().int().min(0).max(10_000).default(500),
  includeScreenshot: z.boolean().default(true),
});
export type InspectArtifactInput = z.infer<typeof inspectArtifactInputSchema>;
export type InspectArtifactInputRaw = z.input<typeof inspectArtifactInputSchema>;

export const inspectionConsoleEntrySchema = z.object({
  level: z.enum(["log", "info", "warn", "error"]),
  text: z.string(),
});
export type InspectionConsoleEntry = z.infer<typeof inspectionConsoleEntrySchema>;

export const inspectionFailedRequestSchema = z.object({
  url: z.string(),
  status: z.number().int().nullable(),
  reason: z.string(),
  blocked: z.boolean(),
});
export type InspectionFailedRequest = z.infer<typeof inspectionFailedRequestSchema>;

export const inspectionLayoutMetricsSchema = z.object({
  rootWidth: z.number(),
  rootHeight: z.number(),
  hasHorizontalOverflow: z.boolean(),
  elementCount: z.number().int().min(0),
  blankRender: z.boolean(),
});
export type InspectionLayoutMetrics = z.infer<typeof inspectionLayoutMetricsSchema>;

export const inspectionReportSchema = z.object({
  status: inspectionStatusSchema,
  viewport: viewportPresetSchema,
  consoleEntries: z.array(inspectionConsoleEntrySchema),
  pageErrors: z.array(z.string()),
  failedRequests: z.array(inspectionFailedRequestSchema),
  layout: inspectionLayoutMetricsSchema,
  a11ySummary: z.string().nullable(),
  durationMs: z.number().int(),
});
export type InspectionReport = z.infer<typeof inspectionReportSchema>;

export const inspectArtifactResponseSchema = z.object({
  inspectionId: z.string(),
  artifactId: z.string(),
  versionId: z.string(),
  report: inspectionReportSchema,
  screenshotUrl: z.string().nullable(),
  screenshotBase64: z.string().optional(),
});
export type InspectArtifactResponse = z.infer<typeof inspectArtifactResponseSchema>;

export const internalInspectRequestSchema = z.object({
  previewUrl: z.string().url(),
  viewport: viewportPresetSchema.default("desktop"),
  waitMs: z.number().int().min(0).max(10_000).default(500),
  captureScreenshot: z.boolean().default(true),
});
export type InternalInspectRequest = z.infer<typeof internalInspectRequestSchema>;
export type InternalInspectRequestInput = z.input<typeof internalInspectRequestSchema>;

export const internalThumbnailRequestSchema = z.object({
  previewUrl: z.string().url(),
  width: z.number().int().min(100).max(2400).default(1200),
  height: z.number().int().min(100).max(1600).default(630),
});
export type InternalThumbnailRequest = z.infer<typeof internalThumbnailRequestSchema>;
export type InternalThumbnailRequestInput = z.input<typeof internalThumbnailRequestSchema>;
