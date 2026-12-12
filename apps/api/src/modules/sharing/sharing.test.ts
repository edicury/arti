import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import {
  type ApiError,
  type Artifact,
  type ArtifactDetailResponse,
  type ArtifactLineageResponse,
  type ListVersionsResponse,
  type PublicArtifactResponse,
  type PublishArtifactResponse,
  RESERVED_SLUGS,
  type ShareLink,
  type VersionDetailResponse,
} from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "../../app.js";
import { type ApiConfig, parseApiConfig } from "../../config.js";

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

const activeHarnesses: TestHarness[] = [];

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-sharing-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await dbClient.db.execute(sql`
    ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS slug text UNIQUE
  `);
  await dbClient.db.execute(sql`
    ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS published_version_id text
  `);
  await dbClient.db.execute(sql`
    ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS fork_count integer NOT NULL DEFAULT 0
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
  const config: ApiConfig = { ...baseConfig, ...configOverrides };

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger: silentLogger,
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
        title: overrides.title ?? "Sample Artifact",
        mimeType: "text/html",
        visibility: overrides.visibility ?? "private",
        content: overrides.content ?? "<h1>v1</h1>",
      },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

describe("Phase 09 Sharing, Visibility, and Fork/Lineage", () => {
  it("enforces 404 non-leakage for private artifacts and invalid/revoked/expired shares", async () => {
    const { app } = await createTestHarness({ authMode: "multi-user" });

    // Register two distinct users in separate workspaces.
    const regA = await app.fetch(
      jsonRequest("/v1/auth/register", {
        method: "POST",
        body: { email: "alice@example.com", password: "password1234", name: "Alice" },
      }),
    );
    expect(regA.status).toBe(201);
    const authA = (await regA.json()) as { accessToken: string };
    const headersA = { Authorization: `Bearer ${authA.accessToken}` };

    const regB = await app.fetch(
      jsonRequest("/v1/auth/register", {
        method: "POST",
        body: { email: "bob@example.com", password: "password1234", name: "Bob" },
      }),
    );
    expect(regB.status).toBe(201);
    const authB = (await regB.json()) as { accessToken: string };
    const headersB = { Authorization: `Bearer ${authB.accessToken}` };

    // Alice creates a private artifact.
    const created = await createSampleArtifact(app, {
      title: "Top Secret",
      visibility: "private",
      headers: headersA,
    });

    // Bob trying to access Alice's private artifact directly or via lineage gets 404 (never 403).
    const bobGet = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}`, { headers: headersB }),
    );
    expect(bobGet.status).toBe(404);
    const bobGetErr = (await bobGet.json()) as ApiError;
    expect(bobGetErr.error.code).toBe("NOT_FOUND");

    const bobLineage = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/lineage`, { headers: headersB }),
    );
    expect(bobLineage.status).toBe(404);

    // Anonymous lookup of unknown slug returns 404 NOT_FOUND.
    const anonMissing = await app.fetch(jsonRequest("/v1/public/artifacts/does-not-exist"));
    expect(anonMissing.status).toBe(404);
    expect(((await anonMissing.json()) as ApiError).error.code).toBe("NOT_FOUND");

    // Alice publishes with a slug, then sets visibility back to private.
    const pubRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/publish`, {
        method: "POST",
        headers: headersA,
        body: { visibility: "public", slug: "alice-secret-app" },
      }),
    );
    expect(pubRes.status).toBe(200);

    const privRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/visibility`, {
        method: "PATCH",
        headers: headersA,
        body: { visibility: "private" },
      }),
    );
    expect(privRes.status).toBe(200);

    // Anonymous access to private artifact slug returns 404 (never 403).
    const anonPrivate = await app.fetch(jsonRequest("/v1/public/artifacts/alice-secret-app"));
    expect(anonPrivate.status).toBe(404);
    expect(((await anonPrivate.json()) as ApiError).error.code).toBe("NOT_FOUND");

    // Create a share link, verify it resolves via /v1/public/artifacts/:token, then revoke it -> 404.
    const shareRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/shares`, {
        method: "POST",
        headers: headersA,
        body: { slug: "cap-token-active" },
      }),
    );
    expect(shareRes.status).toBe(201);
    const share = (await shareRes.json()) as ShareLink;

    const activeTokenRes = await app.fetch(jsonRequest(`/v1/public/artifacts/${share.slug}`));
    expect(activeTokenRes.status).toBe(200);
    expect(activeTokenRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    const revokeRes = await app.fetch(
      jsonRequest(`/v1/shares/${share.id}`, { method: "DELETE", headers: headersA }),
    );
    expect(revokeRes.status).toBe(200);

    const revokedTokenRes = await app.fetch(jsonRequest(`/v1/public/artifacts/${share.slug}`));
    expect(revokedTokenRes.status).toBe(404);
    expect(((await revokedTokenRes.json()) as ApiError).error.code).toBe("NOT_FOUND");

    // Create an expired share link -> 404.
    const expiredRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/shares`, {
        method: "POST",
        headers: headersA,
        body: {
          slug: "cap-token-expired",
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
        },
      }),
    );
    expect(expiredRes.status).toBe(201);

    const expiredLookup = await app.fetch(jsonRequest("/v1/public/artifacts/cap-token-expired"));
    expect(expiredLookup.status).toBe(404);
    expect(((await expiredLookup.json()) as ApiError).error.code).toBe("NOT_FOUND");
  });

  it("rejects reserved/invalid slugs and returns 409 CONFLICT for duplicate slugs", async () => {
    const { app } = await createTestHarness();
    const first = await createSampleArtifact(app, { title: "First" });
    const second = await createSampleArtifact(app, { title: "Second" });

    // Every reserved slug must be rejected with 400 VALIDATION_ERROR.
    for (const reserved of RESERVED_SLUGS) {
      const res = await app.fetch(
        jsonRequest(`/v1/artifacts/${first.artifact.id}/publish`, {
          method: "POST",
          body: { visibility: "public", slug: reserved },
        }),
      );
      expect(res.status).toBe(400);
      const err = (await res.json()) as ApiError;
      expect(err.error.code).toBe("VALIDATION_ERROR");
    }

    // Invalid format slugs (too short, uppercase, leading hyphen) rejected with 400.
    for (const invalid of ["ab", "UpperCase", "-leading-hyphen", "has_underscore"]) {
      const res = await app.fetch(
        jsonRequest(`/v1/artifacts/${first.artifact.id}/publish`, {
          method: "POST",
          body: { visibility: "public", slug: invalid },
        }),
      );
      expect(res.status).toBe(400);
    }

    // Valid custom slug succeeds on first artifact.
    const okRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${first.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "cool-demo-1" },
      }),
    );
    expect(okRes.status).toBe(200);

    // Duplicate slug on second artifact returns 409 CONFLICT.
    const dupRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${second.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "cool-demo-1" },
      }),
    );
    expect(dupRes.status).toBe(409);
    const dupErr = (await dupRes.json()) as ApiError;
    expect(dupErr.error.code).toBe("CONFLICT");

    // Re-publishing the first artifact with its own slug succeeds.
    const repubRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${first.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "cool-demo-1" },
      }),
    );
    expect(repubRes.status).toBe(200);
  });

  it("pins publishedVersionId on publish so newer drafts stay hidden until re-published", async () => {
    const { app } = await createTestHarness();
    const created = await createSampleArtifact(app, {
      title: "Pinned Artifact",
      content: "<h1>v1-public</h1>",
    });
    const v1Id = created.latestVersion?.id;
    expect(v1Id).toBeDefined();

    // Publish v1.
    const pub1Res = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "pinned-demo" },
      }),
    );
    expect(pub1Res.status).toBe(200);
    const pub1 = (await pub1Res.json()) as PublishArtifactResponse;
    expect(pub1.publishedVersionId).toBe(v1Id);
    expect(pub1.slug).toBe("pinned-demo");
    expect(pub1.publicUrl).toBe("http://localhost:5173/s/pinned-demo");
    expect(pub1.embedUrl).toBe("http://localhost:5173/embed/pinned-demo");
    expect(pub1.artifact.publishedVersionId).toBe(v1Id);

    // Create draft v2.
    const v2Res = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/versions`, {
        method: "POST",
        body: { content: "<h1>v2-draft</h1>", changeSummary: "Draft v2" },
      }),
    );
    expect(v2Res.status).toBe(201);
    const v2 = (await v2Res.json()) as VersionDetailResponse;
    expect(v2.version.versionNumber).toBe(2);

    // Public viewer still sees pinned v1, NOT draft v2.
    const publicBeforeRepub = await app.fetch(jsonRequest("/v1/public/artifacts/pinned-demo"));
    expect(publicBeforeRepub.status).toBe(200);
    expect(publicBeforeRepub.headers.get("X-Robots-Tag")).toBeNull();
    const payload1 = (await publicBeforeRepub.json()) as PublicArtifactResponse;
    expect(payload1.version.id).toBe(v1Id);
    expect(payload1.version.versionNumber).toBe(1);
    expect(payload1.visibility).toBe("public");

    // Re-publish -> updates publishedVersionId to v2.
    const pub2Res = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public" },
      }),
    );
    expect(pub2Res.status).toBe(200);
    const pub2 = (await pub2Res.json()) as PublishArtifactResponse;
    expect(pub2.publishedVersionId).toBe(v2.version.id);
    expect(pub2.slug).toBe("pinned-demo");

    // Public viewer now sees v2.
    const publicAfterRepub = await app.fetch(jsonRequest("/v1/public/artifacts/pinned-demo"));
    expect(publicAfterRepub.status).toBe(200);
    const payload2 = (await publicAfterRepub.json()) as PublicArtifactResponse;
    expect(payload2.version.id).toBe(v2.version.id);
    expect(payload2.version.versionNumber).toBe(2);
  });

  it("unpublishes immediately when visibility becomes private without deleting version history", async () => {
    const { app } = await createTestHarness();
    const created = await createSampleArtifact(app, { title: "Unpublish Test" });

    const pubRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "temp-public-slug" },
      }),
    );
    expect(pubRes.status).toBe(200);

    const beforePrivate = await app.fetch(jsonRequest("/v1/public/artifacts/temp-public-slug"));
    expect(beforePrivate.status).toBe(200);

    const patchRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/visibility`, {
        method: "PATCH",
        body: { visibility: "private" },
      }),
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as Artifact;
    expect(updated.visibility).toBe("private");

    // Public endpoint immediately returns 404.
    const afterPrivate = await app.fetch(jsonRequest("/v1/public/artifacts/temp-public-slug"));
    expect(afterPrivate.status).toBe(404);

    // Version history remains intact.
    const versionsRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/versions`),
    );
    expect(versionsRes.status).toBe(200);
    const versions = (await versionsRes.json()) as ListVersionsResponse;
    expect(versions.items.length).toBe(1);
  });

  it("sets X-Robots-Tag: noindex, nofollow for unlisted artifacts", async () => {
    const { app } = await createTestHarness();
    const created = await createSampleArtifact(app, { title: "Unlisted Demo" });

    const pubRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${created.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "unlisted", slug: "unlisted-demo-1" },
      }),
    );
    expect(pubRes.status).toBe(200);

    const publicRes = await app.fetch(jsonRequest("/v1/public/artifacts/unlisted-demo-1"));
    expect(publicRes.status).toBe(200);
    expect(publicRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    const body = (await publicRes.json()) as PublicArtifactResponse;
    expect(body.visibility).toBe("unlisted");
    expect(body.artifact.id).toBe(created.artifact.id);
  });

  it("increments parent forkCount atomically and omits private/deleted parent details in lineage", async () => {
    const { app } = await createTestHarness();
    const parent = await createSampleArtifact(app, { title: "Original Parent" });

    // Publish parent so it has a slug and is public.
    const pubParent = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "original-parent" },
      }),
    );
    expect(pubParent.status).toBe(200);

    // Fork #1 (stays private).
    const fork1Res = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/fork`, {
        method: "POST",
        body: { title: "Private Fork" },
      }),
    );
    expect(fork1Res.status).toBe(201);
    const fork1 = (await fork1Res.json()) as ArtifactDetailResponse;

    // Fork #2 (published public).
    const fork2Res = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/fork`, {
        method: "POST",
        body: { title: "Public Fork" },
      }),
    );
    expect(fork2Res.status).toBe(201);
    const fork2 = (await fork2Res.json()) as ArtifactDetailResponse;

    const pubFork2 = await app.fetch(
      jsonRequest(`/v1/artifacts/${fork2.artifact.id}/publish`, {
        method: "POST",
        body: { visibility: "public", slug: "public-fork-slug" },
      }),
    );
    expect(pubFork2.status).toBe(200);

    // Parent forkCount should be 2 and publicForks should only include fork2.
    const parentDetailRes = await app.fetch(jsonRequest(`/v1/artifacts/${parent.artifact.id}`));
    expect(parentDetailRes.status).toBe(200);
    const parentDetail = (await parentDetailRes.json()) as ArtifactDetailResponse;
    expect(parentDetail.artifact.forkCount).toBe(2);

    const parentLineageRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/lineage`),
    );
    expect(parentLineageRes.status).toBe(200);
    const parentLineage = (await parentLineageRes.json()) as ArtifactLineageResponse;
    expect(parentLineage.forkCount).toBe(2);
    expect(parentLineage.parent).toBeNull();
    expect(parentLineage.publicForks).toHaveLength(1);
    expect(parentLineage.publicForks[0]?.artifactId).toBe(fork2.artifact.id);
    expect(parentLineage.publicForks[0]?.slug).toBe("public-fork-slug");

    // While parent is public, fork1 lineage exposes parent title & slug.
    const fork1LineagePublicRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${fork1.artifact.id}/lineage`),
    );
    expect(fork1LineagePublicRes.status).toBe(200);
    const fork1LineagePublic = (await fork1LineagePublicRes.json()) as ArtifactLineageResponse;
    expect(fork1LineagePublic.parent).toEqual({
      artifactId: parent.artifact.id,
      versionId: parent.latestVersion?.id ?? null,
      available: true,
      title: "Original Parent",
      slug: "original-parent",
    });

    // Privatize parent -> fork1 lineage MUST omit parent title & slug.
    const privatizeRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/visibility`, {
        method: "PATCH",
        body: { visibility: "private" },
      }),
    );
    expect(privatizeRes.status).toBe(200);

    const fork1LineagePrivateRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${fork1.artifact.id}/lineage`),
    );
    expect(fork1LineagePrivateRes.status).toBe(200);
    const fork1LineagePrivate = (await fork1LineagePrivateRes.json()) as ArtifactLineageResponse;
    expect(fork1LineagePrivate.parent).toEqual({
      artifactId: parent.artifact.id,
      versionId: parent.latestVersion?.id ?? null,
      available: false,
      title: null,
      slug: null,
    });

    // Re-publish parent, then soft-delete parent -> fork1 lineage MUST omit parent title & slug.
    await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}/visibility`, {
        method: "PATCH",
        body: { visibility: "public" },
      }),
    );
    const deleteRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${parent.artifact.id}`, { method: "DELETE" }),
    );
    expect(deleteRes.status).toBe(204);

    const fork1LineageDeletedRes = await app.fetch(
      jsonRequest(`/v1/artifacts/${fork1.artifact.id}/lineage`),
    );
    expect(fork1LineageDeletedRes.status).toBe(200);
    const fork1LineageDeleted = (await fork1LineageDeletedRes.json()) as ArtifactLineageResponse;
    expect(fork1LineageDeleted.parent).toEqual({
      artifactId: parent.artifact.id,
      versionId: parent.latestVersion?.id ?? null,
      available: false,
      title: null,
      slug: null,
    });
  });
});
