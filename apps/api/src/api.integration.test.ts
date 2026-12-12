import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type {
  ApiError,
  Artifact,
  ArtifactDetailResponse,
  ArtifactListResponse,
  HealthResponse,
  ListSharesResponse,
  ListVersionsResponse,
  PublicShareResponse,
  ReadyResponse,
  ShareLink,
  VersionDetailResponse,
  VersionDiffResponse,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "./app.js";
import { type ApiConfig, parseApiConfig } from "./config.js";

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
  readonly app: ReturnType<typeof createApp>;
}

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-api-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = new LocalFsStorageAdapter(storageDir);
  const baseConfig = parseApiConfig({
    DATABASE_URL: "memory://",
    STORAGE_DRIVER: "local",
    STORAGE_LOCAL_DIR: storageDir,
    ENABLE_API_DOCS: "true",
    LOG_LEVEL: "silent",
  });
  const config: ApiConfig = { ...baseConfig, ...configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
  });

  return { dbClient, storageDir, storage, config, app };
}

function jsonRequest(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...init.headers,
  };
  const requestInit: RequestInit = {
    method: init.method ?? "GET",
    headers,
  };
  if (init.body !== undefined) {
    requestInit.body = JSON.stringify(init.body);
  }
  return new Request(`http://localhost${path}`, requestInit);
}

describe("Arti REST API integration", () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });
  });

  describe("Health, readiness, OpenAPI, and docs", () => {
    it("serves health, ready, probe aliases, OpenAPI 3.1 spec, and docs", async () => {
      const healthRes = await harness.app.request("/v1/health");
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get("X-Request-Id")).toBeTruthy();
      const health = (await healthRes.json()) as HealthResponse;
      expect(health.status).toBe("ok");
      expect(health.authMode).toBe("local");

      const healthzRes = await harness.app.request("/healthz");
      expect(healthzRes.status).toBe(200);

      const readyRes = await harness.app.request("/v1/ready");
      expect(readyRes.status).toBe(200);
      const ready = (await readyRes.json()) as ReadyResponse;
      expect(ready.status).toBe("ok");
      expect(ready.checks.db.ok).toBe(true);
      expect(ready.checks.storage.ok).toBe(true);

      const readyzRes = await harness.app.request("/readyz");
      expect(readyzRes.status).toBe(200);

      const openapiRes = await harness.app.request("/openapi.json");
      expect(openapiRes.status).toBe(200);
      const spec = (await openapiRes.json()) as {
        openapi: string;
        paths: Record<string, unknown>;
      };
      expect(spec.openapi).toBe("3.1.0");
      expect(spec.paths["/v1/health"]).toBeDefined();
      expect(spec.paths["/v1/ready"]).toBeDefined();
      expect(spec.paths["/v1/artifacts"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/versions"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/versions/{version}"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/versions/{version}/files/{path}"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/diff"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/restore"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/fork"]).toBeDefined();
      expect(spec.paths["/v1/artifacts/{id}/shares"]).toBeDefined();
      expect(spec.paths["/v1/shares/{shareId}"]).toBeDefined();
      expect(spec.paths["/v1/public/shares/{slug}"]).toBeDefined();
      expect(spec.paths["/v1/public/shares/{slug}/files/{path}"]).toBeDefined();

      const docsRes = await harness.app.request("/docs");
      expect(docsRes.status).toBe(200);
      expect(docsRes.headers.get("content-type")).toContain("text/html");
      const docsHtml = await docsRes.text();
      expect(docsHtml).toContain("/openapi.json");
    });

    it("returns 404 for /docs when enableApiDocs is false", async () => {
      const disabledApp = createApp({
        db: harness.dbClient.db,
        storage: harness.storage,
        config: { ...harness.config, enableApiDocs: false },
        logger: silentLogger,
      });

      const res = await disabledApp.request("/docs");
      expect(res.status).toBe(404);
      const body = (await res.json()) as ApiError;
      expect(body.error.code).toBe("NOT_FOUND");
    });

    it("returns normalized VALIDATION_ERROR envelope with requestId on invalid input", async () => {
      const res = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { "X-Request-Id": "req-validation-test" },
          body: {
            title: "",
            mimeType: "text/html",
          },
        }),
      );

      expect(res.status).toBe(400);
      expect(res.headers.get("X-Request-Id")).toBe("req-validation-test");
      const body = (await res.json()) as ApiError;
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.requestId).toBe("req-validation-test");
    });
  });

  describe("Artifact CRUD, filtering, and pagination", () => {
    it("supports single-file and multi-file creation, list filters, pagination, PATCH, and soft-delete", async () => {
      const createSingleRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: {
            title: "Hello HTML",
            description: "Simple landing page",
            mimeType: "text/html",
            tags: ["demo", "web"],
            content: "<h1>Hello Arti</h1>",
          },
        }),
      );
      expect(createSingleRes.status).toBe(201);
      const single = (await createSingleRes.json()) as ArtifactDetailResponse;
      expect(single.artifact.id).toMatch(/^art_/);
      expect(single.artifact.entrypoint).toBe("index.html");
      expect(single.latestVersion.versionNumber).toBe(1);
      expect(single.files).toHaveLength(1);
      expect(single.files?.[0]?.path).toBe("index.html");

      const createMultiRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: {
            title: "React Counter",
            description: "Interactive widget",
            mimeType: "application/vnd.arti.react",
            entrypoint: "src/App.tsx",
            tags: ["react", "demo"],
            visibility: "unlisted",
            files: {
              "src/App.tsx": "export default function App() { return <div>Count</div>; }",
              "src/styles.css": "div { color: blue; }",
            },
          },
        }),
      );
      expect(createMultiRes.status).toBe(201);
      const multi = (await createMultiRes.json()) as ArtifactDetailResponse;
      expect(multi.artifact.entrypoint).toBe("src/App.tsx");
      expect(multi.files).toHaveLength(2);

      // Search by q
      const searchRes = await harness.app.request("/v1/artifacts?q=Counter");
      expect(searchRes.status).toBe(200);
      const searchPage = (await searchRes.json()) as ArtifactListResponse;
      expect(searchPage.items).toHaveLength(1);
      expect(searchPage.items[0]?.id).toBe(multi.artifact.id);

      // Filter by mimeType
      const mimeRes = await harness.app.request("/v1/artifacts?mimeType=text%2Fhtml");
      expect(mimeRes.status).toBe(200);
      const mimePage = (await mimeRes.json()) as ArtifactListResponse;
      expect(mimePage.items).toHaveLength(1);
      expect(mimePage.items[0]?.id).toBe(single.artifact.id);

      // Filter by tag + cursor pagination (limit=1)
      const page1Res = await harness.app.request(
        "/v1/artifacts?tag=demo&limit=1&sort=title&order=asc",
      );
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as ArtifactListResponse;
      expect(page1.items).toHaveLength(1);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextCursor).toBeTruthy();

      const page2Res = await harness.app.request(
        `/v1/artifacts?tag=demo&limit=1&sort=title&order=asc&cursor=${encodeURIComponent(page1.nextCursor ?? "")}`,
      );
      expect(page2Res.status).toBe(200);
      const page2 = (await page2Res.json()) as ArtifactListResponse;
      expect(page2.items).toHaveLength(1);
      expect(page2.hasMore).toBe(false);
      expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);

      // GET without includeFiles vs with includeFiles=true
      const getNoFilesRes = await harness.app.request(`/v1/artifacts/${multi.artifact.id}`);
      expect(getNoFilesRes.status).toBe(200);
      const getNoFiles = (await getNoFilesRes.json()) as ArtifactDetailResponse;
      expect(getNoFiles.files).toBeUndefined();

      const getWithFilesRes = await harness.app.request(
        `/v1/artifacts/${multi.artifact.id}?includeFiles=true`,
      );
      expect(getWithFilesRes.status).toBe(200);
      const getWithFiles = (await getWithFilesRes.json()) as ArtifactDetailResponse;
      expect(getWithFiles.files).toHaveLength(2);

      // PATCH metadata
      const patchRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${single.artifact.id}`, {
          method: "PATCH",
          body: {
            title: "Hello HTML Updated",
            visibility: "public",
            tags: ["updated"],
          },
        }),
      );
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as Artifact;
      expect(patched.title).toBe("Hello HTML Updated");
      expect(patched.visibility).toBe("public");
      expect(patched.tags).toEqual(["updated"]);

      // DELETE soft-delete -> subsequent GET returns 404
      const deleteRes = await harness.app.request(`/v1/artifacts/${single.artifact.id}`, {
        method: "DELETE",
      });
      expect(deleteRes.status).toBe(204);

      const afterDeleteRes = await harness.app.request(`/v1/artifacts/${single.artifact.id}`);
      expect(afterDeleteRes.status).toBe(404);
      const afterDeleteErr = (await afterDeleteRes.json()) as ApiError;
      expect(afterDeleteErr.error.code).toBe("NOT_FOUND");
    });
  });

  describe("VFS patching, raw file downloads, optimistic concurrency, diff, restore, and fork", () => {
    it("patches VFS, serves immutable raw bytes, enforces baseVersion & If-Match, diffs, restores, and forks", async () => {
      const createRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: {
            title: "VFS Project",
            mimeType: "application/vnd.arti.react",
            entrypoint: "src/App.tsx",
            files: {
              "src/App.tsx": "line1\nline2\n",
              "src/obsolete.ts": "export const old = true;\n",
            },
          },
        }),
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as ArtifactDetailResponse;
      const artifactId = created.artifact.id;

      // Commit v2 using patch operations + matching If-Match header
      const v2Res = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/versions`, {
          method: "POST",
          headers: { "If-Match": '"1"' },
          body: {
            baseVersion: 1,
            changeSummary: "Update App, add helper, remove obsolete",
            upsertFiles: {
              "src/App.tsx": "line1\nline2 updated\n",
              "src/utils/format.ts": "export const fmt = (v: string) => v.trim();\n",
            },
            deleteFiles: ["src/obsolete.ts"],
          },
        }),
      );
      expect(v2Res.status).toBe(201);
      const v2 = (await v2Res.json()) as VersionDetailResponse;
      expect(v2.version.versionNumber).toBe(2);
      expect(v2.files.map((f) => f.path)).toEqual(["src/App.tsx", "src/utils/format.ts"]);

      // Download nested raw file bytes and verify ETag + immutable Cache-Control
      const formatFileMeta = v2.files.find((f) => f.path === "src/utils/format.ts");
      expect(formatFileMeta).toBeDefined();

      const fileRes = await harness.app.request(
        `/v1/artifacts/${artifactId}/versions/v2/files/src/utils/format.ts`,
      );
      expect(fileRes.status).toBe(200);
      expect(fileRes.headers.get("Content-Type")).toContain("text/typescript");
      expect(fileRes.headers.get("ETag")).toBe(`"${formatFileMeta?.blobSha256}"`);
      expect(fileRes.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
      expect(await fileRes.text()).toBe("export const fmt = (v: string) => v.trim();\n");

      // Optimistic concurrency: baseVersion mismatch -> 409 CONFLICT
      const baseConflictRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/versions`, {
          method: "POST",
          body: {
            baseVersion: 1,
            upsertFiles: { "src/App.tsx": "stale write" },
          },
        }),
      );
      expect(baseConflictRes.status).toBe(409);
      const baseConflict = (await baseConflictRes.json()) as ApiError;
      expect(baseConflict.error.code).toBe("CONFLICT");

      // Optimistic concurrency: If-Match mismatch -> 409 CONFLICT
      const ifMatchConflictRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/versions`, {
          method: "POST",
          headers: { "If-Match": "v1" },
          body: {
            upsertFiles: { "src/App.tsx": "stale if-match write" },
          },
        }),
      );
      expect(ifMatchConflictRes.status).toBe(409);
      const ifMatchConflict = (await ifMatchConflictRes.json()) as ApiError;
      expect(ifMatchConflict.error.code).toBe("CONFLICT");

      // Structured diff between v1 and v2
      const diffRes = await harness.app.request(`/v1/artifacts/${artifactId}/diff?from=1&to=2`);
      expect(diffRes.status).toBe(200);
      const diff = (await diffRes.json()) as VersionDiffResponse;
      expect(diff.artifactId).toBe(artifactId);
      expect(diff.fromVersion).toBe(1);
      expect(diff.toVersion).toBe(2);

      const byPath = new Map(diff.files.map((entry) => [entry.path, entry]));
      expect(byPath.get("src/App.tsx")?.status).toBe("modified");
      expect(byPath.get("src/App.tsx")?.patch).toContain("-line2");
      expect(byPath.get("src/App.tsx")?.patch).toContain("+line2 updated");
      expect(byPath.get("src/utils/format.ts")?.status).toBe("added");
      expect(byPath.get("src/obsolete.ts")?.status).toBe("removed");

      // Restore v1 -> appends v3 matching v1 without mutating v1/v2
      const restoreRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/restore`, {
          method: "POST",
          body: { targetVersion: 1 },
        }),
      );
      expect(restoreRes.status).toBe(201);
      const v3 = (await restoreRes.json()) as VersionDetailResponse;
      expect(v3.version.versionNumber).toBe(3);
      expect(v3.version.parentVersionId).toBe(v2.version.id);
      expect(v3.version.treeHash).toBe(created.latestVersion.treeHash);
      expect(v3.files.map((f) => f.path)).toEqual(["src/App.tsx", "src/obsolete.ts"]);

      // Confirm v1 and v2 are still intact
      const versionsListRes = await harness.app.request(`/v1/artifacts/${artifactId}/versions`);
      expect(versionsListRes.status).toBe(200);
      const versionsList = (await versionsListRes.json()) as ListVersionsResponse;
      expect(versionsList.items.map((v) => v.versionNumber)).toEqual([3, 2, 1]);

      const v2CheckRes = await harness.app.request(`/v1/artifacts/${artifactId}/versions/2`);
      expect(v2CheckRes.status).toBe(200);
      const v2Check = (await v2CheckRes.json()) as VersionDetailResponse;
      expect(v2Check.files.map((f) => f.path)).toEqual(["src/App.tsx", "src/utils/format.ts"]);

      // Zero-copy fork from v2
      const forkRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/fork`, {
          method: "POST",
          body: { version: 2, title: "Forked VFS Project" },
        }),
      );
      expect(forkRes.status).toBe(201);
      const forked = (await forkRes.json()) as ArtifactDetailResponse;
      expect(forked.artifact.id).not.toBe(artifactId);
      expect(forked.artifact.title).toBe("Forked VFS Project");
      expect(forked.artifact.forkedFromArtifactId).toBe(artifactId);
      expect(forked.artifact.forkedFromVersionId).toBe(v2.version.id);
      expect(forked.latestVersion.versionNumber).toBe(1);
      expect(forked.files?.map((f) => ({ path: f.path, sha: f.blobSha256 }))).toEqual(
        v2.files.map((f) => ({ path: f.path, sha: f.blobSha256 })),
      );
    });
  });

  describe("Idempotency-Key handling", () => {
    it("replays identical POST requests and returns 409 on payload mismatch", async () => {
      const payload = {
        title: "Idempotent Doc",
        mimeType: "text/markdown",
        content: "# Hello",
      };

      const firstRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { "Idempotency-Key": "idem-create-1" },
          body: payload,
        }),
      );
      expect(firstRes.status).toBe(201);
      expect(firstRes.headers.get("Idempotency-Replayed")).toBeNull();
      const firstBody = (await firstRes.json()) as ArtifactDetailResponse;

      const replayRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { "Idempotency-Key": "idem-create-1" },
          body: payload,
        }),
      );
      expect(replayRes.status).toBe(201);
      expect(replayRes.headers.get("Idempotency-Replayed")).toBe("true");
      const replayBody = (await replayRes.json()) as ArtifactDetailResponse;
      expect(replayBody.artifact.id).toBe(firstBody.artifact.id);

      const mismatchRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          headers: { "Idempotency-Key": "idem-create-1" },
          body: {
            ...payload,
            title: "Different Payload",
          },
        }),
      );
      expect(mismatchRes.status).toBe(409);
      const mismatchErr = (await mismatchRes.json()) as ApiError;
      expect(mismatchErr.error.code).toBe("CONFLICT");
    });
  });

  describe("Share links and public resolution", () => {
    it("creates, lists, resolves, downloads files, enforces expiration, and revokes shares", async () => {
      const createRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: {
            title: "Shared Diagram",
            mimeType: "text/vnd.mermaid",
            files: {
              "diagram.mmd": "graph TD; A-->B;",
              "notes/readme.md": "# Notes",
            },
          },
        }),
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as ArtifactDetailResponse;
      const artifactId = created.artifact.id;

      // Create active share
      const createShareRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/shares`, {
          method: "POST",
          body: {
            slug: "shared-diagram-v1",
            pinnedVersion: 1,
          },
        }),
      );
      expect(createShareRes.status).toBe(201);
      const share = (await createShareRes.json()) as ShareLink;
      expect(share.slug).toBe("shared-diagram-v1");
      expect(share.pinnedVersionId).toBe(created.latestVersion.id);

      // Create already-expired share
      const expiredShareRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/shares`, {
          method: "POST",
          body: {
            slug: "expired-diagram",
            expiresAt: "2020-01-01T00:00:00.000Z",
          },
        }),
      );
      expect(expiredShareRes.status).toBe(201);

      // List shares
      const listSharesRes = await harness.app.request(`/v1/artifacts/${artifactId}/shares`);
      expect(listSharesRes.status).toBe(200);
      const sharesList = (await listSharesRes.json()) as ListSharesResponse;
      expect(sharesList.items).toHaveLength(2);

      // Resolve active public share
      const resolveRes = await harness.app.request("/v1/public/shares/shared-diagram-v1");
      expect(resolveRes.status).toBe(200);
      const resolved = (await resolveRes.json()) as PublicShareResponse;
      expect(resolved.artifact.id).toBe(artifactId);
      expect(resolved.version.versionNumber).toBe(1);
      expect(resolved.files).toHaveLength(2);

      // Download nested file from public share
      const notesMeta = resolved.files.find((f) => f.path === "notes/readme.md");
      expect(notesMeta).toBeDefined();

      const publicFileRes = await harness.app.request(
        "/v1/public/shares/shared-diagram-v1/files/notes/readme.md",
      );
      expect(publicFileRes.status).toBe(200);
      expect(publicFileRes.headers.get("ETag")).toBe(`"${notesMeta?.blobSha256}"`);
      expect(publicFileRes.headers.get("Cache-Control")).toBe(
        "public, max-age=31536000, immutable",
      );
      expect(await publicFileRes.text()).toBe("# Notes");

      // Expired share returns 404
      const expiredResolveRes = await harness.app.request("/v1/public/shares/expired-diagram");
      expect(expiredResolveRes.status).toBe(404);

      // Revoke active share -> subsequent resolution returns 404
      const revokeRes = await harness.app.request(`/v1/shares/${share.id}`, {
        method: "DELETE",
      });
      expect(revokeRes.status).toBe(200);
      const revoked = (await revokeRes.json()) as ShareLink;
      expect(revoked.revokedAt).not.toBeNull();

      const afterRevokeRes = await harness.app.request("/v1/public/shares/shared-diagram-v1");
      expect(afterRevokeRes.status).toBe(404);
    });
  });
});
