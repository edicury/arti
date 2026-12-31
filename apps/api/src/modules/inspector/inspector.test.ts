import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  artifactInspections,
  artifactVersions,
  createDbClient,
  type DbClient,
  migrateDb,
  seedLocalWorkspace,
} from "@arti/db";
import type { ApiError, ArtifactDetailResponse, InspectArtifactResponse } from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "../../app.js";
import { type ApiConfig, parseApiConfig } from "../../config.js";
import type { InspectorFetchFn } from "./routes.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

// Minimal valid 1x1 PNG bytes
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SAMPLE_PNG_BYTES = new Uint8Array(Buffer.from(SAMPLE_PNG_BASE64, "base64"));

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly storage: LocalFsStorageAdapter;
  readonly config: ApiConfig;
  readonly app: ReturnType<typeof createApp>;
}

const activeHarnesses: TestHarness[] = [];

async function createTestHarness(options?: {
  readonly configOverrides?: Partial<ApiConfig> | undefined;
  readonly inspectorFetchFn?: InspectorFetchFn | undefined;
}): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-inspector-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await dbClient.db.execute(sql`
    ALTER TABLE artifact_versions ADD COLUMN IF NOT EXISTS thumbnail_storage_key text
  `);
  await dbClient.db.execute(sql`
    ALTER TABLE artifact_versions ADD COLUMN IF NOT EXISTS thumbnail_status text NOT NULL DEFAULT 'pending'
  `);
  await dbClient.db.execute(sql`
    CREATE TABLE IF NOT EXISTS artifact_inspections (
      id text PRIMARY KEY,
      artifact_id text NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
      version_id text NOT NULL REFERENCES artifact_versions(id) ON DELETE CASCADE,
      viewport text NOT NULL,
      status text NOT NULL,
      console_errors_count integer NOT NULL DEFAULT 0,
      page_errors_count integer NOT NULL DEFAULT 0,
      blank_render boolean NOT NULL DEFAULT false,
      report_json jsonb NOT NULL,
      screenshot_storage_key text,
      duration_ms integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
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
    WEB_ORIGIN: "http://localhost:5173",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-bytes-long",
  });
  const config: ApiConfig = { ...baseConfig, ...options?.configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
    inspectorFetchFn: options?.inspectorFetchFn,
  });

  const harness: TestHarness = { dbClient, storageDir, storage, config, app };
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
    method?: string | undefined;
    body?: unknown;
    headers?: Record<string, string> | undefined;
  } = {},
): Request {
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...init.headers,
  };
  return new Request(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

async function createSampleArtifact(
  app: ReturnType<typeof createApp>,
  overrides: {
    title?: string;
    content?: string;
    visibility?: "private" | "unlisted" | "public";
    headers?: Record<string, string>;
  } = {},
): Promise<ArtifactDetailResponse> {
  const res = await app.fetch(
    jsonRequest("/v1/artifacts", {
      method: "POST",
      headers: overrides.headers,
      body: {
        title: overrides.title ?? "Quarterly Revenue Chart",
        mimeType: "application/vnd.arti.react",
        visibility: overrides.visibility ?? "private",
        content: overrides.content ?? "export default function App() { return <h1>Revenue</h1>; }",
      },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

async function registerUser(
  app: ReturnType<typeof createApp>,
  email: string,
  name: string,
): Promise<{ readonly accessToken: string }> {
  const res = await app.fetch(
    jsonRequest("/v1/auth/register", {
      method: "POST",
      body: {
        email,
        password: "StrongPassword123!",
        name,
      },
    }),
  );
  expect(res.status).toBe(201);
  const body = (await res.json()) as { readonly accessToken: string };
  return { accessToken: body.accessToken };
}

describe("Phase 12 inspector & thumbnail routes", () => {
  it("returns 503 INSPECTOR_UNAVAILABLE when INSPECTOR_URL is unset", async () => {
    const { app } = await createTestHarness();
    const created = await createSampleArtifact(app);

    const res = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/inspect`, {
        method: "POST",
        body: { viewport: "desktop", includeScreenshot: true },
      }),
    );

    expect(res.status).toBe(503);
    const body = (await res.json()) as ApiError;
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).toContain("INSPECTOR_UNAVAILABLE");
  });

  it("returns 503 INSPECTOR_UNAVAILABLE when the inspector service is unreachable", async () => {
    const failingFetch: InspectorFetchFn = async () => {
      throw new Error("ECONNREFUSED");
    };
    const { app } = await createTestHarness({
      configOverrides: { inspectorUrl: "http://127.0.0.1:4003" },
      inspectorFetchFn: failingFetch,
    });
    const created = await createSampleArtifact(app);

    const res = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/inspect`, {
        method: "POST",
        body: { viewport: "desktop" },
      }),
    );

    expect(res.status).toBe(503);
    const body = (await res.json()) as ApiError;
    expect(body.error.message).toContain("INSPECTOR_UNAVAILABLE");
  });

  it("runs mocked inspector round-trip, persists artifact_inspections, and serves stored screenshot", async () => {
    const captured: {
      token: string | null;
      body: Record<string, unknown> | null;
    } = {
      token: null,
      body: null,
    };

    const mockInspectorFetch: InspectorFetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      expect(url).toBe("http://localhost:4003/internal/inspect");
      const headers = new Headers(init?.headers);
      captured.token = headers.get("x-inspector-token");
      captured.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

      return new Response(
        JSON.stringify({
          report: {
            status: "issues_detected",
            viewport: "mobile",
            consoleEntries: [
              { level: "info", text: "Mounted app" },
              { level: "error", text: "TypeError: Cannot read properties of undefined" },
            ],
            pageErrors: ["Uncaught TypeError: Cannot read properties of undefined"],
            failedRequests: [
              {
                url: "http://169.254.169.254/latest/meta-data/",
                status: null,
                reason: "Blocked by SSRF policy",
                blocked: true,
              },
            ],
            layout: {
              rootWidth: 390,
              rootHeight: 640,
              hasHorizontalOverflow: false,
              elementCount: 14,
              blankRender: false,
            },
            a11ySummary: "main > heading 'Revenue'",
            durationMs: 312,
          },
          screenshotBase64: SAMPLE_PNG_BASE64,
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    };

    const { app, dbClient } = await createTestHarness({
      configOverrides: {
        inspectorUrl: "http://localhost:4003",
        inspectorInternalToken: "super-secret-inspector-token",
      },
      inspectorFetchFn: mockInspectorFetch,
    });

    const created = await createSampleArtifact(app);

    const inspectRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/inspect`, {
        method: "POST",
        body: {
          viewport: "mobile",
          waitMs: 250,
          includeScreenshot: true,
        },
      }),
    );

    expect(inspectRes.status).toBe(200);
    expect(captured.token).toBe("super-secret-inspector-token");
    expect(typeof captured.body?.previewUrl).toBe("string");
    expect(String(captured.body?.previewUrl)).toContain(
      `http://localhost:4001/p/${created.artifact.id}/1?token=`,
    );
    expect(captured.body?.viewport).toBe("mobile");
    expect(captured.body?.waitMs).toBe(250);
    expect(captured.body?.captureScreenshot).toBe(true);

    const payload = (await inspectRes.json()) as InspectArtifactResponse;
    expect(payload.inspectionId).toMatch(/^ins_/);
    expect(payload.artifactId).toBe(created.artifact.id);
    expect(payload.versionId).toBe(created.latestVersion.id);
    expect(payload.report.status).toBe("issues_detected");
    expect(payload.report.viewport).toBe("mobile");
    expect(payload.screenshotBase64).toBe(SAMPLE_PNG_BASE64);
    expect(payload.screenshotUrl).toBe(
      `http://localhost:4000/v1/artifacts/${created.artifact.id}/inspections/${payload.inspectionId}/screenshot`,
    );

    // Verify DB persistence
    const persistedRows = await dbClient.db
      .select()
      .from(artifactInspections)
      .where(eq(artifactInspections.id, payload.inspectionId));
    expect(persistedRows).toHaveLength(1);
    const row = persistedRows[0];
    expect(row?.consoleErrorsCount).toBe(1);
    expect(row?.pageErrorsCount).toBe(1);
    expect(row?.blankRender).toBe(false);
    expect(row?.durationMs).toBe(312);
    expect(row?.screenshotStorageKey).toMatch(/^[0-9a-f]{64}$/);

    // Download stored screenshot
    const screenshotRes = await app.fetch(
      new Request(
        `http://localhost/v1/artifacts/${created.artifact.id}/inspections/${payload.inspectionId}/screenshot`,
      ),
    );
    expect(screenshotRes.status).toBe(200);
    expect(screenshotRes.headers.get("content-type")).toBe("image/png");
    expect(screenshotRes.headers.get("etag")).toBe(`"${row?.screenshotStorageKey}"`);
    const downloadedBytes = new Uint8Array(await screenshotRes.arrayBuffer());
    expect(downloadedBytes).toEqual(SAMPLE_PNG_BYTES);
  });

  it("passes an exact custom viewport to the inspector and stores it", async () => {
    const captured: {
      token: string | null;
      body: Record<string, unknown> | null;
    } = {
      token: null,
      body: null,
    };

    const mockInspectorFetch: InspectorFetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      expect(url).toBe("http://localhost:4003/internal/inspect");
      const headers = new Headers(init?.headers);
      captured.token = headers.get("x-inspector-token");
      captured.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

      return new Response(
        JSON.stringify({
          report: {
            status: "issues_detected",
            viewport: { width: 640, height: 400 },
            consoleEntries: [
              { level: "info", text: "Mounted app" },
              { level: "error", text: "TypeError: Cannot read properties of undefined" },
            ],
            pageErrors: ["Uncaught TypeError: Cannot read properties of undefined"],
            failedRequests: [
              {
                url: "http://169.254.169.254/latest/meta-data/",
                status: null,
                reason: "Blocked by SSRF policy",
                blocked: true,
              },
            ],
            layout: {
              rootWidth: 390,
              rootHeight: 640,
              hasHorizontalOverflow: false,
              elementCount: 14,
              blankRender: false,
            },
            a11ySummary: "main > heading 'Revenue'",
            durationMs: 312,
          },
          screenshotBase64: SAMPLE_PNG_BASE64,
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    };

    const { app, dbClient } = await createTestHarness({
      configOverrides: {
        inspectorUrl: "http://localhost:4003",
        inspectorInternalToken: "super-secret-inspector-token",
      },
      inspectorFetchFn: mockInspectorFetch,
    });

    const created = await createSampleArtifact(app);

    const inspectRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/inspect`, {
        method: "POST",
        body: {
          viewport: { width: 640, height: 400 },
          waitMs: 250,
          includeScreenshot: true,
        },
      }),
    );

    expect(inspectRes.status).toBe(200);
    expect(captured.token).toBe("super-secret-inspector-token");
    expect(typeof captured.body?.previewUrl).toBe("string");
    expect(String(captured.body?.previewUrl)).toContain(
      `http://localhost:4001/p/${created.artifact.id}/1?token=`,
    );
    expect(captured.body?.viewport).toEqual({ width: 640, height: 400 });
    expect(captured.body?.waitMs).toBe(250);
    expect(captured.body?.captureScreenshot).toBe(true);

    const payload = (await inspectRes.json()) as InspectArtifactResponse;
    expect(payload.inspectionId).toMatch(/^ins_/);
    expect(payload.artifactId).toBe(created.artifact.id);
    expect(payload.versionId).toBe(created.latestVersion.id);
    expect(payload.report.status).toBe("issues_detected");
    expect(payload.report.viewport).toEqual({ width: 640, height: 400 });
    expect(payload.screenshotBase64).toBe(SAMPLE_PNG_BASE64);
    expect(payload.screenshotUrl).toBe(
      `http://localhost:4000/v1/artifacts/${created.artifact.id}/inspections/${payload.inspectionId}/screenshot`,
    );

    // Verify DB persistence
    const persistedRows = await dbClient.db
      .select()
      .from(artifactInspections)
      .where(eq(artifactInspections.id, payload.inspectionId));
    expect(persistedRows).toHaveLength(1);
    const row = persistedRows[0];
    expect(row?.viewport).toBe("640x400");
    expect(row?.consoleErrorsCount).toBe(1);
    expect(row?.pageErrorsCount).toBe(1);
    expect(row?.blankRender).toBe(false);
    expect(row?.durationMs).toBe(312);
    expect(row?.screenshotStorageKey).toMatch(/^[0-9a-f]{64}$/);

    // Download stored screenshot
    const screenshotRes = await app.fetch(
      new Request(
        `http://localhost/v1/artifacts/${created.artifact.id}/inspections/${payload.inspectionId}/screenshot`,
      ),
    );
    expect(screenshotRes.status).toBe(200);
    expect(screenshotRes.headers.get("content-type")).toBe("image/png");
    expect(screenshotRes.headers.get("etag")).toBe(`"${row?.screenshotStorageKey}"`);
    const downloadedBytes = new Uint8Array(await screenshotRes.arrayBuffer());
    expect(downloadedBytes).toEqual(SAMPLE_PNG_BYTES);
  });

  it("enforces thumbnail auth isolation (404 for User B on User A's private artifact)", async () => {
    const { app } = await createTestHarness({
      configOverrides: { authMode: "multi-user" },
    });

    const userA = await registerUser(app, "alice@example.com", "Alice");
    const userB = await registerUser(app, "bob@example.com", "Bob");

    const privateArtifact = await createSampleArtifact(app, {
      title: "Alice Secret Roadmap",
      visibility: "private",
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });

    // User A gets deterministic SVG thumbnail
    const ownerRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${privateArtifact.artifact.id}/thumbnail`, {
        headers: { Authorization: `Bearer ${userA.accessToken}` },
      }),
    );
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(ownerRes.headers.get("cache-control")).toContain("private");

    // User B MUST receive 404 (no private thumbnail leakage)
    const otherUserRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${privateArtifact.artifact.id}/thumbnail`, {
        headers: { Authorization: `Bearer ${userB.accessToken}` },
      }),
    );
    expect(otherUserRes.status).toBe(404);
  });

  it("serves a deterministic SVG fallback thumbnail with ETag and serves stored thumbnail bytes when present", async () => {
    const { app, dbClient, storage } = await createTestHarness();
    const created = await createSampleArtifact(app, {
      title: "Metrics & Telemetry <Live>",
      visibility: "public",
    });

    const firstRes = await app.fetch(
      new Request(`http://localhost/v1/artifacts/${created.artifact.id}/thumbnail`),
    );
    const secondRes = await app.fetch(
      new Request(`http://localhost/v1/artifacts/${created.artifact.id}/thumbnail`),
    );

    expect(firstRes.status).toBe(200);
    expect(firstRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(firstRes.headers.get("cache-control")).toBe("public, max-age=300");
    const firstEtag = firstRes.headers.get("etag");
    expect(firstEtag).toBeTruthy();
    expect(secondRes.headers.get("etag")).toBe(firstEtag);

    const firstSvg = await firstRes.text();
    const secondSvg = await secondRes.text();
    expect(firstSvg).toBe(secondSvg);
    expect(firstSvg).toContain("<svg");
    expect(firstSvg).toContain("Metrics &amp; Telemetry &lt;Live&gt;");

    // Now store a real PNG thumbnail blob and attach it to the latest version
    const stored = await storage.putBlob(SAMPLE_PNG_BYTES, "image/png");
    await dbClient.db
      .update(artifactVersions)
      .set({
        thumbnailStorageKey: stored.sha256,
        thumbnailStatus: "ready",
      })
      .where(eq(artifactVersions.id, created.latestVersion.id));

    const storedRes = await app.fetch(
      new Request(`http://localhost/v1/artifacts/${created.artifact.id}/thumbnail`),
    );
    expect(storedRes.status).toBe(200);
    expect(storedRes.headers.get("content-type")).toBe("image/png");
    expect(storedRes.headers.get("etag")).toBe(`"${stored.sha256}"`);
    expect(new Uint8Array(await storedRes.arrayBuffer())).toEqual(SAMPLE_PNG_BYTES);
  });
});
