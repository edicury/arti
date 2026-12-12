import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import {
  type ApiError,
  type ArtifactDetailResponse,
  createArtifactId,
  createStreamSessionId,
  type ListVersionsResponse,
  type StreamEvent,
  type StreamSession,
  type VersionDetailResponse,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "../../app.js";
import { type ApiConfig, parseApiConfig } from "../../config.js";
import { ArtifactService } from "../../services/artifact-service.js";
import { VersionService } from "../../services/version-service.js";
import { InMemoryStreamBroker } from "./broker.js";
import { MAX_STREAM_CHUNK_BYTES, StreamSessionService } from "./service.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly storage: LocalFsStorageAdapter;
  readonly config: ApiConfig;
  readonly broker: InMemoryStreamBroker;
  readonly app: ReturnType<typeof createApp>;
}

const activeHarnesses: TestHarness[] = [];

async function createTestHarness(options?: {
  configOverrides?: Partial<ApiConfig>;
  maxBufferSize?: number;
  debounceMs?: number;
  idleTimeoutMs?: number;
  heartbeatIntervalMs?: number;
}): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-streaming-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await dbClient.db.execute(sql`
    CREATE TABLE IF NOT EXISTS artifact_stream_sessions (
      id text PRIMARY KEY NOT NULL,
      artifact_id text NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
      created_by text,
      status text NOT NULL DEFAULT 'active',
      base_version_id text,
      result_version_id text,
      last_seq integer NOT NULL DEFAULT 0,
      started_at timestamp with time zone NOT NULL DEFAULT now(),
      updated_at timestamp with time zone NOT NULL DEFAULT now(),
      ended_at timestamp with time zone
    )
  `);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const baseConfig = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
    API_ORIGIN: "http://localhost:4000",
    PREVIEW_ORIGIN: "http://localhost:4001",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-bytes-long",
  });
  const config: ApiConfig = { ...baseConfig, ...options?.configOverrides };
  const broker = new InMemoryStreamBroker({ maxBufferSize: options?.maxBufferSize ?? 200 });

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
    streamBroker: broker,
    streamDebounceMs: options?.debounceMs ?? 20,
    streamIdleTimeoutMs: options?.idleTimeoutMs ?? 120_000,
    streamHeartbeatIntervalMs: options?.heartbeatIntervalMs ?? 15_000,
  });

  const harness: TestHarness = { dbClient, storageDir, storage, config, broker, app };
  activeHarnesses.push(harness);
  return harness;
}

afterEach(async () => {
  while (activeHarnesses.length > 0) {
    const harness = activeHarnesses.pop();
    if (harness !== undefined) {
      await harness.dbClient.close();
      await rm(harness.storageDir, { recursive: true, force: true });
    }
  }
});

function jsonRequest(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...init.headers,
  };
  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
  };
  if (init.body !== undefined) {
    requestInit.body = JSON.stringify(init.body);
  }
  return new Request(`http://localhost:4000${path}`, requestInit);
}

async function createReactArtifact(
  app: ReturnType<typeof createApp>,
  content = "export default function App() { return <div>Initial</div>; }",
): Promise<ArtifactDetailResponse> {
  const res = await app.request(
    jsonRequest("/v1/artifacts", {
      method: "POST",
      body: {
        title: "Streaming React App",
        mimeType: "application/vnd.arti.react",
        content,
      },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

interface ParsedSseMessage {
  readonly id: string | null;
  readonly event: string | null;
  readonly data: StreamEvent;
}

class SseReader {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly decoder = new TextDecoder();
  private buffer = "";
  private readonly queue: ParsedSseMessage[] = [];

  constructor(response: Response) {
    if (response.body === null) {
      throw new Error("SSE response body is null");
    }
    this.reader = response.body.getReader();
  }

  async nextEvent(timeoutMs = 5000): Promise<ParsedSseMessage> {
    if (this.queue.length > 0) {
      const first = this.queue.shift();
      if (first !== undefined) {
        return first;
      }
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now());
      const readResult = await Promise.race([
        this.reader.read(),
        new Promise<{ done: true; value: undefined }>((_, reject) => {
          setTimeout(() => reject(new Error("Timed out waiting for SSE event")), remaining);
        }),
      ]);

      if (readResult.done) {
        throw new Error("SSE stream closed before expected event arrived");
      }

      this.buffer += this.decoder.decode(readResult.value, { stream: true });
      this.drainBuffer();

      if (this.queue.length > 0) {
        const first = this.queue.shift();
        if (first !== undefined) {
          return first;
        }
      }
    }

    throw new Error("Timed out waiting for SSE event");
  }

  async waitForType<T extends StreamEvent["type"]>(
    type: T,
    timeoutMs = 5000,
  ): Promise<Extract<StreamEvent, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now());
      const msg = await this.nextEvent(remaining);
      if (msg.data.type === type) {
        return msg.data as Extract<StreamEvent, { type: T }>;
      }
    }
    throw new Error(`Timed out waiting for SSE event type "${type}"`);
  }

  async close(): Promise<void> {
    await this.reader.cancel();
  }

  private drainBuffer(): void {
    while (true) {
      const sepIndex = this.buffer.indexOf("\n\n");
      if (sepIndex === -1) {
        break;
      }
      const rawBlock = this.buffer.slice(0, sepIndex);
      this.buffer = this.buffer.slice(sepIndex + 2);

      const lines = rawBlock.split("\n");
      let id: string | null = null;
      let event: string | null = null;
      const dataLines: string[] = [];

      for (const line of lines) {
        if (line.startsWith(":") || line.trim().length === 0) {
          continue;
        }
        if (line.startsWith("id:")) {
          id = line.slice(3).trim();
        } else if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }

      if (dataLines.length > 0) {
        const parsed = JSON.parse(dataLines.join("\n")) as StreamEvent;
        this.queue.push({ id, event, data: parsed });
      }
    }
  }
}

describe("InMemoryStreamBroker unit tests", () => {
  it("delivers events to subscribers in order and replays missed events", () => {
    const broker = new InMemoryStreamBroker({ maxBufferSize: 10 });
    const artifactId = createArtifactId();
    const sessionId = createStreamSessionId();
    const received: StreamEvent[] = [];

    const unsubscribe = broker.subscribe(artifactId, (event) => {
      received.push(event);
    });

    const e1: StreamEvent = {
      type: "stream.started",
      sessionId,
      seq: 1,
      timestamp: new Date().toISOString(),
      artifactId,
    };
    const e2: StreamEvent = {
      type: "chunk.appended",
      sessionId,
      seq: 2,
      timestamp: new Date().toISOString(),
      path: "App.tsx",
      mode: "append",
      content: "const a = 1;",
      totalBytes: 12,
    };
    const e3: StreamEvent = {
      type: "chunk.appended",
      sessionId,
      seq: 3,
      timestamp: new Date().toISOString(),
      path: "App.tsx",
      mode: "append",
      content: "const b = 2;",
      totalBytes: 24,
    };

    broker.publish(artifactId, e1);
    broker.publish(artifactId, e2);
    unsubscribe();
    broker.publish(artifactId, e3);

    expect(received.map((e) => e.seq)).toEqual([1, 2]);

    const replay = broker.replaySince(artifactId, sessionId, 1);
    expect(replay.evicted).toBe(false);
    expect(replay.replayed.map((e) => e.seq)).toEqual([2, 3]);

    const upToDate = broker.replaySince(artifactId, sessionId, 3);
    expect(upToDate.evicted).toBe(false);
    expect(upToDate.replayed).toEqual([]);
  });

  it("evicts oldest events when exceeding maxBufferSize and flags evicted replays", () => {
    const broker = new InMemoryStreamBroker({ maxBufferSize: 3 });
    const artifactId = createArtifactId();
    const sessionId = createStreamSessionId();

    for (let seq = 1; seq <= 5; seq += 1) {
      broker.publish(artifactId, {
        type: "chunk.appended",
        sessionId,
        seq,
        timestamp: new Date().toISOString(),
        path: "App.tsx",
        mode: "append",
        content: `chunk-${seq}`,
        totalBytes: seq * 7,
      });
    }

    // Events 1 and 2 were evicted; buffer contains [3, 4, 5].
    const evictedReplay = broker.replaySince(artifactId, sessionId, 1);
    expect(evictedReplay.evicted).toBe(true);
    expect(evictedReplay.replayed).toEqual([]);

    // Client already saw seq 2, so seq 3..5 are all still available without gaps.
    const exactBoundaryReplay = broker.replaySince(artifactId, sessionId, 2);
    expect(exactBoundaryReplay.evicted).toBe(false);
    expect(exactBoundaryReplay.replayed.map((e) => e.seq)).toEqual([3, 4, 5]);

    const tailReplay = broker.replaySince(artifactId, sessionId, 4);
    expect(tailReplay.evicted).toBe(false);
    expect(tailReplay.replayed.map((e) => e.seq)).toEqual([5]);

    broker.close(artifactId);
    const afterClose = broker.replaySince(artifactId, sessionId, 4);
    expect(afterClose.evicted).toBe(true);
    expect(afterClose.replayed).toEqual([]);
  });

  it("rejects non-monotonic sequence numbers for the same session", () => {
    const broker = new InMemoryStreamBroker();
    const artifactId = createArtifactId();
    const sessionId = createStreamSessionId();

    broker.publish(artifactId, {
      type: "stream.started",
      sessionId,
      seq: 2,
      timestamp: new Date().toISOString(),
      artifactId,
    });

    expect(() =>
      broker.publish(artifactId, {
        type: "chunk.appended",
        sessionId,
        seq: 2,
        timestamp: new Date().toISOString(),
        path: "App.tsx",
        mode: "append",
        content: "x",
        totalBytes: 1,
      }),
    ).toThrow(/Non-monotonic/);
  });
});

describe("Streaming HTTP & SSE integration tests", () => {
  it("streams chunks, preserves last good bundle on syntax error, recovers on fix, and commits immutable version on complete", async () => {
    const harness = await createTestHarness({ debounceMs: 25 });
    const created = await createReactArtifact(harness.app);
    const artifactId = created.artifact.id;

    // 1. Open SSE stream before starting session.
    const sseController = new AbortController();
    const sseRes = await harness.app.request(
      new Request(`http://localhost:4000/v1/artifacts/${artifactId}/stream`, {
        method: "GET",
        signal: sseController.signal,
      }),
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("Content-Type")).toContain("text/event-stream");
    expect(sseRes.headers.get("Cache-Control")).toBe("no-cache, no-transform");
    expect(sseRes.headers.get("X-Accel-Buffering")).toBe("no");

    const sseReader = new SseReader(sseRes);

    // 2. Start streaming session.
    const startRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, {
        method: "POST",
        body: { changeSummary: "Live streamed update" },
      }),
    );
    expect(startRes.status).toBe(201);
    const session = (await startRes.json()) as StreamSession;
    expect(session.status).toBe("active");
    expect(session.artifactId).toBe(artifactId);

    const startedEvt = await sseReader.waitForType("stream.started");
    expect(startedEvt.sessionId).toBe(session.id);

    // 3. Push a valid TSX chunk -> triggers debounced compile.succeeded.
    const validChunk1 = "export default function App() { return <h1>Hello Live v1</h1>; }";
    const chunk1Res = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
        method: "POST",
        body: { path: "App.tsx", mode: "replace", content: validChunk1 },
      }),
    );
    expect(chunk1Res.status).toBe(200);

    const compileOk1 = await sseReader.waitForType("compile.succeeded");
    expect(compileOk1.ephemeralBundleUrl).toContain(`/v1/internal/preview/streams/${session.id}/`);

    // Verify ephemeral bundle endpoint serves compiled JS/CSS/importMap.
    const bundleRes = await harness.app.request(compileOk1.ephemeralBundleUrl);
    expect(bundleRes.status).toBe(200);
    const bundleJson = (await bundleRes.json()) as {
      js: string;
      css: string;
      importMap: Record<string, string>;
    };
    expect(bundleJson.js.length).toBeGreaterThan(0);
    expect(typeof bundleJson.css).toBe("string");
    expect(typeof bundleJson.importMap).toBe("object");

    // 4. Push a broken TSX chunk (unclosed JSX tag) -> compile.failed retains lastGoodBundleUrl.
    const brokenChunk = "export default function App() { return <h1>Broken";
    const chunk2Res = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
        method: "POST",
        body: { path: "App.tsx", mode: "replace", content: brokenChunk },
      }),
    );
    expect(chunk2Res.status).toBe(200);

    const compileFail = await sseReader.waitForType("compile.failed");
    expect(compileFail.diagnostics.length).toBeGreaterThan(0);
    expect(compileFail.lastGoodBundleUrl).toBe(compileOk1.ephemeralBundleUrl);

    // 5. Push a fixed chunk -> compile.succeeded with a fresh bundle URL.
    const fixedTail = " Fixed!</h1>; }";
    const chunk3Res = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
        method: "POST",
        body: { path: "App.tsx", mode: "append", content: fixedTail },
      }),
    );
    expect(chunk3Res.status).toBe(200);

    const compileOk2 = await sseReader.waitForType("compile.succeeded");
    expect(compileOk2.ephemeralBundleUrl).not.toBe(compileOk1.ephemeralBundleUrl);

    // 6. Complete session -> persists immutable version v2 and emits stream.completed.
    const completeRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/complete`, {
        method: "POST",
        body: { changeSummary: "Finalized live stream" },
      }),
    );
    expect(completeRes.status).toBe(201);
    const completedBody = (await completeRes.json()) as {
      session: StreamSession;
      version: VersionDetailResponse["version"];
      files: VersionDetailResponse["files"];
    };
    expect(completedBody.session.status).toBe("completed");
    expect(completedBody.session.resultVersionId).toBe(completedBody.version.id);
    expect(completedBody.version.versionNumber).toBe(2);

    const completedEvt = await sseReader.waitForType("stream.completed");
    expect(completedEvt.versionId).toBe(completedBody.version.id);
    expect(completedEvt.versionNumber).toBe(2);

    sseController.abort();
    await sseReader.close();

    // Ephemeral bundle was cleaned up after completion.
    const staleBundleRes = await harness.app.request(compileOk2.ephemeralBundleUrl);
    expect(staleBundleRes.status).toBe(404);

    // Immutable version v2 contains the exact assembled content.
    const versionsRes = await harness.app.request(`/v1/artifacts/${artifactId}/versions`);
    expect(versionsRes.status).toBe(200);
    const versions = (await versionsRes.json()) as ListVersionsResponse;
    expect(versions.items.length).toBe(2);

    const v2FileRes = await harness.app.request(
      `/v1/artifacts/${artifactId}/versions/2/files/App.tsx`,
    );
    expect(v2FileRes.status).toBe(200);
    expect(await v2FileRes.text()).toBe(`${brokenChunk}${fixedTail}`);
  });

  it("enforces single-writer lock with 409 CONFLICT on concurrent start", async () => {
    const harness = await createTestHarness();
    const created = await createReactArtifact(harness.app);
    const artifactId = created.artifact.id;

    const firstStart = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    expect(firstStart.status).toBe(201);

    const secondStart = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    expect(secondStart.status).toBe(409);
    const err = (await secondStart.json()) as ApiError;
    expect(err.error.code).toBe("CONFLICT");
  });

  it("aborts an active session without creating a new version and releases the writer lock", async () => {
    const harness = await createTestHarness({ debounceMs: 500 });
    const created = await createReactArtifact(harness.app);
    const artifactId = created.artifact.id;

    const startRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    expect(startRes.status).toBe(201);
    const session = (await startRes.json()) as StreamSession;

    const chunkRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
        method: "POST",
        body: { path: "App.tsx", mode: "replace", content: "export default () => <p>Draft</p>;" },
      }),
    );
    expect(chunkRes.status).toBe(200);

    const abortRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/abort`, {
        method: "POST",
        body: { reason: "User cancelled" },
      }),
    );
    expect(abortRes.status).toBe(200);
    const aborted = (await abortRes.json()) as StreamSession;
    expect(aborted.status).toBe("aborted");

    // Still only version 1 exists.
    const versionsRes = await harness.app.request(`/v1/artifacts/${artifactId}/versions`);
    const versions = (await versionsRes.json()) as ListVersionsResponse;
    expect(versions.items.length).toBe(1);

    // Writer lock is released: a new session can now be started.
    const restartRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    expect(restartRes.status).toBe(201);
  });

  it("rejects oversized chunks (> 256 KiB) with 413 PAYLOAD_TOO_LARGE", async () => {
    const harness = await createTestHarness();
    const created = await createReactArtifact(harness.app);
    const artifactId = created.artifact.id;

    const startRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    const session = (await startRes.json()) as StreamSession;

    const oversized = "a".repeat(MAX_STREAM_CHUNK_BYTES + 1);
    const chunkRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
        method: "POST",
        body: { path: "App.tsx", mode: "append", content: oversized },
      }),
    );
    expect(chunkRes.status).toBe(413);
    const err = (await chunkRes.json()) as ApiError;
    expect(err.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("replays missed events via Last-Event-ID and emits stream.resync when evicted", async () => {
    const harness = await createTestHarness({ maxBufferSize: 2, debounceMs: 5000 });
    const created = await createReactArtifact(harness.app);
    const artifactId = created.artifact.id;

    const startRes = await harness.app.request(
      jsonRequest(`/v1/artifacts/${artifactId}/stream/start`, { method: "POST" }),
    );
    const session = (await startRes.json()) as StreamSession;

    // Publish 3 chunks (seq 2, 3, 4). With maxBufferSize=2, seq 1 & 2 are evicted.
    for (const part of ["// 1\n", "// 2\n", "// 3\n"]) {
      const res = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/stream/${session.id}/chunk`, {
          method: "POST",
          body: { path: "App.tsx", mode: "append", content: part },
        }),
      );
      expect(res.status).toBe(200);
    }

    // Reconnect from evicted seq 1 -> should receive stream.resync with full files snapshot.
    const resyncController = new AbortController();
    const resyncRes = await harness.app.request(
      new Request(`http://localhost:4000/v1/artifacts/${artifactId}/stream`, {
        method: "GET",
        headers: { "Last-Event-ID": `${session.id}:1` },
        signal: resyncController.signal,
      }),
    );
    expect(resyncRes.status).toBe(200);
    const resyncReader = new SseReader(resyncRes);
    const resyncEvt = await resyncReader.waitForType("stream.resync");
    expect(resyncEvt.files["App.tsx"]).toContain("// 3\n");
    resyncController.abort();
    await resyncReader.close();

    // Reconnect from seq 3 (not evicted) -> should replay seq 4 directly.
    const replayController = new AbortController();
    const replayRes = await harness.app.request(
      new Request(`http://localhost:4000/v1/artifacts/${artifactId}/stream`, {
        method: "GET",
        headers: { "Last-Event-ID": `${session.id}:3` },
        signal: replayController.signal,
      }),
    );
    const replayReader = new SseReader(replayRes);
    const replayedChunk = await replayReader.waitForType("chunk.appended");
    expect(replayedChunk.seq).toBe(4);
    expect(replayedChunk.content).toBe("// 3\n");
    replayController.abort();
    await replayReader.close();
  });

  it("reaps idle sessions after idleTimeoutMs", async () => {
    const harness = await createTestHarness();
    const created = await createReactArtifact(harness.app);

    const artifactService = new ArtifactService({
      db: harness.dbClient.db,
      storage: harness.storage,
      config: harness.config,
    });
    const versionService = new VersionService({
      db: harness.dbClient.db,
      storage: harness.storage,
      config: harness.config,
    });
    const broker = new InMemoryStreamBroker();
    const events: StreamEvent[] = [];
    broker.subscribe(created.artifact.id, (e) => events.push(e));

    const service = new StreamSessionService({
      db: harness.dbClient.db,
      versionService,
      artifactService,
      broker,
      config: harness.config,
      idleTimeoutMs: 50,
    });

    await service.startSession({
      workspaceId: created.artifact.workspaceId,
      actorId: "local",
      artifactId: created.artifact.id,
    });

    const reaped = await service.reapIdleSessions(Date.now() + 100);
    expect(reaped).toBe(1);
    expect(events.some((e) => e.type === "stream.aborted")).toBe(true);
    expect(service.getActiveSessionSnapshot(created.artifact.id)).toBeNull();
    service.dispose();
  });

  it("returns 401 UNAUTHORIZED for unauthenticated SSE requests in multi-user mode", async () => {
    const harness = await createTestHarness({
      configOverrides: { authMode: "multi-user" },
    });

    const fakeArtifactId = createArtifactId();
    const res = await harness.app.request(`/v1/artifacts/${fakeArtifactId}/stream`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as ApiError;
    expect(body.error.code).toBe("UNAUTHORIZED");
  });
});
