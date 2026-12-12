import { z } from "zod";
import { isoTimestampSchema } from "./domain.js";
import { artifactIdSchema, streamSessionIdSchema, versionIdSchema } from "./ids.js";
import { vfsPathSchema } from "./vfs.js";

export const STREAM_SESSION_STATUSES = ["active", "completed", "aborted", "expired"] as const;

export type StreamSessionStatus = (typeof STREAM_SESSION_STATUSES)[number];

export const streamSessionStatusSchema = z.enum(STREAM_SESSION_STATUSES);

export const STREAM_CHUNK_MODES = ["append", "replace"] as const;

export type StreamChunkMode = (typeof STREAM_CHUNK_MODES)[number];

export const streamChunkModeSchema = z.enum(STREAM_CHUNK_MODES);

export const streamStartRequestSchema = z.object({
  baseVersion: z.number().int().positive().optional(),
  changeSummary: z.string().max(500).optional(),
});

export type StreamStartRequest = z.infer<typeof streamStartRequestSchema>;

export const streamChunkInputSchema = z.object({
  path: vfsPathSchema,
  mode: streamChunkModeSchema.default("append"),
  content: z.string(),
});

export type StreamChunkInput = z.infer<typeof streamChunkInputSchema>;
export type StreamChunkInputRaw = z.input<typeof streamChunkInputSchema>;

export const streamCompleteRequestSchema = z.object({
  changeSummary: z.string().max(500).optional(),
});

export type StreamCompleteRequest = z.infer<typeof streamCompleteRequestSchema>;

export const streamDiagnosticSchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  message: z.string().min(1),
  snippet: z.string().optional(),
});

export type StreamDiagnostic = z.infer<typeof streamDiagnosticSchema>;

export const streamSessionSchema = z.object({
  id: streamSessionIdSchema,
  artifactId: artifactIdSchema,
  createdBy: z.string().min(1).nullable(),
  status: streamSessionStatusSchema,
  baseVersionId: versionIdSchema.nullable(),
  resultVersionId: versionIdSchema.nullable(),
  lastSeq: z.number().int().nonnegative(),
  startedAt: isoTimestampSchema,
  updatedAt: isoTimestampSchema,
  endedAt: isoTimestampSchema.nullable(),
});

export type StreamSession = z.infer<typeof streamSessionSchema>;

const streamEventBaseFields = {
  sessionId: streamSessionIdSchema,
  seq: z.number().int().nonnegative(),
  timestamp: isoTimestampSchema,
};

export const streamStartedEventSchema = z.object({
  type: z.literal("stream.started"),
  ...streamEventBaseFields,
  artifactId: artifactIdSchema,
});

export type StreamStartedEvent = z.infer<typeof streamStartedEventSchema>;

export const chunkAppendedEventSchema = z.object({
  type: z.literal("chunk.appended"),
  ...streamEventBaseFields,
  path: z.string().min(1),
  mode: streamChunkModeSchema,
  content: z.string(),
  totalBytes: z.number().int().nonnegative(),
});

export type ChunkAppendedEvent = z.infer<typeof chunkAppendedEventSchema>;

export const compileStartedEventSchema = z.object({
  type: z.literal("compile.started"),
  ...streamEventBaseFields,
  compileSeq: z.number().int().positive(),
});

export type CompileStartedEvent = z.infer<typeof compileStartedEventSchema>;

export const compileSucceededEventSchema = z.object({
  type: z.literal("compile.succeeded"),
  ...streamEventBaseFields,
  compileSeq: z.number().int().positive(),
  ephemeralBundleUrl: z.string().min(1),
  durationMs: z.number().nonnegative(),
});

export type CompileSucceededEvent = z.infer<typeof compileSucceededEventSchema>;

export const compileFailedEventSchema = z.object({
  type: z.literal("compile.failed"),
  ...streamEventBaseFields,
  compileSeq: z.number().int().positive(),
  diagnostics: z.array(streamDiagnosticSchema),
  lastGoodBundleUrl: z.string().min(1).nullable(),
});

export type CompileFailedEvent = z.infer<typeof compileFailedEventSchema>;

export const streamCompletedEventSchema = z.object({
  type: z.literal("stream.completed"),
  ...streamEventBaseFields,
  versionId: versionIdSchema,
  versionNumber: z.number().int().positive(),
});

export type StreamCompletedEvent = z.infer<typeof streamCompletedEventSchema>;

export const streamAbortedEventSchema = z.object({
  type: z.literal("stream.aborted"),
  ...streamEventBaseFields,
  reason: z.string().min(1),
});

export type StreamAbortedEvent = z.infer<typeof streamAbortedEventSchema>;

export const streamResyncEventSchema = z.object({
  type: z.literal("stream.resync"),
  ...streamEventBaseFields,
  files: z.record(z.string(), z.string()),
  lastGoodBundleUrl: z.string().min(1).nullable(),
});

export type StreamResyncEvent = z.infer<typeof streamResyncEventSchema>;

export const streamHeartbeatEventSchema = z.object({
  type: z.literal("heartbeat"),
  ...streamEventBaseFields,
});

export type StreamHeartbeatEvent = z.infer<typeof streamHeartbeatEventSchema>;

export const streamEventSchema = z.discriminatedUnion("type", [
  streamStartedEventSchema,
  chunkAppendedEventSchema,
  compileStartedEventSchema,
  compileSucceededEventSchema,
  compileFailedEventSchema,
  streamCompletedEventSchema,
  streamAbortedEventSchema,
  streamResyncEventSchema,
  streamHeartbeatEventSchema,
]);

export type StreamEvent = z.infer<typeof streamEventSchema>;
