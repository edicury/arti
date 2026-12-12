import {
  apiErrorSchema,
  artifactFileSchema,
  artifactIdSchema,
  artifactVersionSchema,
  type StreamEvent,
  streamChunkInputSchema,
  streamCompleteRequestSchema,
  streamSessionIdSchema,
  streamSessionSchema,
  streamStartRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { notFound, validationError } from "../../errors.js";
import { type ApiEnv, requireScope } from "../../middleware/auth.js";
import type { ArtifactService } from "../../services/artifact-service.js";
import type { StreamBroker } from "./broker.js";
import type { StreamSessionService } from "./service.js";

export interface StreamingRouteDeps {
  readonly streamService: StreamSessionService;
  readonly artifactService: ArtifactService;
  readonly broker: StreamBroker;
  readonly heartbeatIntervalMs?: number | undefined;
}

const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const LAST_EVENT_ID_RE = /^([^:]+):(\d+)$/;

const artifactIdParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
});

const streamSessionParamSchema = z.object({
  id: artifactIdSchema.openapi({
    param: { name: "id", in: "path" },
    description: "Artifact identifier",
  }),
  sessionId: streamSessionIdSchema.openapi({
    param: { name: "sessionId", in: "path" },
    description: "Stream session identifier",
  }),
});

const streamChunkResponseSchema = z.object({
  sessionId: streamSessionIdSchema,
  seq: z.number().int().nonnegative(),
  path: z.string().min(1),
  totalBytes: z.number().int().nonnegative(),
});

const streamCompleteResponseSchema = z.object({
  session: streamSessionSchema,
  version: artifactVersionSchema,
  files: z.array(artifactFileSchema),
});

const streamAbortRequestSchema = z.object({
  reason: z.string().max(500).optional(),
});

const ephemeralBundleResponseSchema = z.object({
  js: z.string(),
  css: z.string(),
  importMap: z.record(z.string(), z.string()),
});

const startStreamRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/stream/start",
  tags: ["Streaming"],
  summary: "Start a live streaming session on an artifact",
  request: {
    params: artifactIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: streamStartRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Stream session started",
      content: { "application/json": { schema: streamSessionSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Artifact or base version not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Another stream session is already active for this artifact",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const pushChunkRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/stream/{sessionId}/chunk",
  tags: ["Streaming"],
  summary: "Append or replace file content in an active stream session",
  request: {
    params: streamSessionParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: streamChunkInputSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Chunk accepted",
      content: { "application/json": { schema: streamChunkResponseSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Stream session not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Stream session is not active",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    413: {
      description: "Chunk or draft size limit exceeded",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const completeStreamRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/stream/{sessionId}/complete",
  tags: ["Streaming"],
  summary: "Finalize an active stream session and commit an immutable artifact version",
  request: {
    params: streamSessionParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: streamCompleteRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Stream session completed and immutable version persisted",
      content: { "application/json": { schema: streamCompleteResponseSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Stream session not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Stream session is not active or version conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const abortStreamRoute = createRoute({
  method: "post",
  path: "/v1/artifacts/{id}/stream/{sessionId}/abort",
  tags: ["Streaming"],
  summary: "Abort an active stream session and discard its ephemeral draft",
  request: {
    params: streamSessionParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: streamAbortRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Stream session aborted",
      content: { "application/json": { schema: streamSessionSchema } },
    },
    404: {
      description: "Stream session not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Stream session is not active",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

function formatSseEvent(event: StreamEvent): string {
  return `id: ${event.sessionId}:${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function parseLastEventId(raw: string | undefined): { sessionId: string; seq: number } | null {
  if (raw === undefined) {
    return null;
  }
  const match = LAST_EVENT_ID_RE.exec(raw.trim());
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  const seq = Number.parseInt(match[2], 10);
  if (!Number.isInteger(seq) || seq < 0) {
    return null;
  }
  return { sessionId: match[1], seq };
}

export function registerStreamingRoutes(app: OpenAPIHono<ApiEnv>, deps: StreamingRouteDeps): void {
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;

  app.on("POST", "/v1/artifacts/:id/stream/start", requireScope("artifacts:write"));
  app.openapi(startStreamRoute, async (c) => {
    const { id } = c.req.valid("param");
    const body = c.req.valid("json") ?? {};

    const session = await deps.streamService.startSession({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      baseVersion: body.baseVersion,
      changeSummary: body.changeSummary,
    });

    return c.json(session, 201);
  });

  app.on("POST", "/v1/artifacts/:id/stream/:sessionId/chunk", requireScope("artifacts:write"));
  app.openapi(pushChunkRoute, async (c) => {
    const { id, sessionId } = c.req.valid("param");
    const body = c.req.valid("json");

    const result = await deps.streamService.pushChunk({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
      sessionId,
      input: body,
    });

    return c.json(result, 200);
  });

  app.on("POST", "/v1/artifacts/:id/stream/:sessionId/complete", requireScope("artifacts:write"));
  app.openapi(completeStreamRoute, async (c) => {
    const { id, sessionId } = c.req.valid("param");
    const body = c.req.valid("json") ?? {};

    const result = await deps.streamService.completeSession({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      artifactId: id,
      sessionId,
      changeSummary: body.changeSummary,
    });

    return c.json(result, 201);
  });

  app.on("POST", "/v1/artifacts/:id/stream/:sessionId/abort", requireScope("artifacts:write"));
  app.openapi(abortStreamRoute, async (c) => {
    const { id, sessionId } = c.req.valid("param");
    const body = c.req.valid("json") ?? {};

    const session = await deps.streamService.abortSession({
      workspaceId: c.get("workspaceId"),
      artifactId: id,
      sessionId,
      reason: body.reason,
    });

    return c.json(session, 200);
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/artifacts/{id}/stream",
    tags: ["Streaming"],
    summary: "Subscribe to real-time Server-Sent Events for an artifact",
    request: {
      params: artifactIdParamSchema,
    },
    responses: {
      200: {
        description: "Server-Sent Events stream (text/event-stream)",
      },
      401: {
        description: "Unauthorized",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      403: {
        description: "Forbidden",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Artifact not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/artifacts/:id/stream", requireScope("artifacts:read"), async (c) => {
    const idResult = artifactIdSchema.safeParse(c.req.param("id"));
    if (!idResult.success) {
      throw validationError("Invalid artifact ID");
    }
    const artifactId = idResult.data;

    // Enforce the same read authorization & workspace scoping as GET /v1/artifacts/:id.
    await deps.artifactService.getArtifact({
      workspaceId: c.get("workspaceId"),
      artifactId,
      includeFiles: false,
    });

    const lastEventHeader = c.req.header("Last-Event-ID") ?? c.req.query("lastEventId");
    const parsedLastEvent = parseLastEventId(lastEventHeader);
    const encoder = new TextEncoder();

    let unsubscribe: (() => void) | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let closed = false;

    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (unsubscribe !== null) {
        unsubscribe();
        unsubscribe = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const safeEnqueue = (chunk: string): void => {
          if (closed) {
            return;
          }
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        const sentSeqBySession = new Map<string, number>();

        const emitEvent = (event: StreamEvent): void => {
          const lastSent = sentSeqBySession.get(event.sessionId) ?? -1;
          if (event.seq <= lastSent) {
            return;
          }
          sentSeqBySession.set(event.sessionId, event.seq);
          safeEnqueue(formatSseEvent(event));
        };

        // Subscribe before replaying so no live events are dropped between replay and subscribe.
        const bufferedLiveEvents: StreamEvent[] = [];
        let replaying = true;

        unsubscribe = deps.broker.subscribe(artifactId, (event) => {
          if (replaying) {
            bufferedLiveEvents.push(event);
            return;
          }
          emitEvent(event);
        });

        if (parsedLastEvent !== null) {
          const replay = deps.broker.replaySince(
            artifactId,
            parsedLastEvent.sessionId,
            parsedLastEvent.seq,
          );
          if (replay.evicted) {
            const snapshot = deps.streamService.getActiveSessionSnapshot(artifactId);
            if (snapshot !== null) {
              const resyncEvent: StreamEvent = {
                type: "stream.resync",
                sessionId: snapshot.sessionId,
                seq: snapshot.seq,
                timestamp: new Date().toISOString(),
                files: snapshot.files,
                lastGoodBundleUrl: snapshot.lastGoodBundleUrl,
              };
              emitEvent(resyncEvent);
            }
          } else {
            for (const event of replay.replayed) {
              emitEvent(event);
            }
          }
        } else {
          const snapshot = deps.streamService.getActiveSessionSnapshot(artifactId);
          if (snapshot !== null) {
            const resyncEvent: StreamEvent = {
              type: "stream.resync",
              sessionId: snapshot.sessionId,
              seq: snapshot.seq,
              timestamp: new Date().toISOString(),
              files: snapshot.files,
              lastGoodBundleUrl: snapshot.lastGoodBundleUrl,
            };
            emitEvent(resyncEvent);
          }
        }

        replaying = false;
        for (const event of bufferedLiveEvents) {
          emitEvent(event);
        }

        heartbeatTimer = setInterval(() => {
          safeEnqueue(": heartbeat\n\n");
        }, heartbeatIntervalMs);

        c.req.raw.signal.addEventListener("abort", () => {
          cleanup();
          try {
            controller.close();
          } catch {
            // Stream may already be closed.
          }
        });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/internal/preview/streams/{sessionId}/{compileSeq}",
    tags: ["Preview", "Streaming"],
    summary: "Fetch an ephemeral compiled bundle for an active streaming session",
    request: {
      params: z.object({
        sessionId: streamSessionIdSchema,
        compileSeq: z.string().regex(/^\d+$/),
      }),
    },
    responses: {
      200: {
        description: "Ephemeral compiled bundle JSON",
        content: { "application/json": { schema: ephemeralBundleResponseSchema } },
      },
      400: {
        description: "Validation error",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Ephemeral bundle not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get("/v1/internal/preview/streams/:sessionId/:compileSeq", (c) => {
    const sessionIdResult = streamSessionIdSchema.safeParse(c.req.param("sessionId"));
    if (!sessionIdResult.success) {
      throw validationError("Invalid stream session ID");
    }

    const rawCompileSeq = c.req.param("compileSeq");
    if (!/^\d+$/.test(rawCompileSeq)) {
      throw validationError("Invalid compile sequence number");
    }
    const compileSeq = Number.parseInt(rawCompileSeq, 10);
    if (!Number.isInteger(compileSeq) || compileSeq < 1) {
      throw validationError("Invalid compile sequence number");
    }

    const bundle = deps.streamService.getEphemeralBundle(sessionIdResult.data, compileSeq);
    if (bundle === null) {
      throw notFound(
        `Ephemeral bundle not found for session "${sessionIdResult.data}" compileSeq ${compileSeq}`,
      );
    }

    return c.json(bundle, 200, {
      "Cache-Control": "no-store",
    });
  });
}
