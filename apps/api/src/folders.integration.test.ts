import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type {
  ApiError,
  Artifact,
  ArtifactDetailResponse,
  ArtifactFile,
  ArtifactListResponse,
  ArtifactVersion,
  Folder,
  GetFolderResponse,
  ListFoldersResponse,
  PreviewTokenResponse,
  PublicFolderResponse,
  PublishFolderResponse,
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
  const storageDir = await mkdtemp(join(tmpdir(), "arti-folders-test-"));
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

async function createTestArtifact(
  app: ReturnType<typeof createApp>,
  overrides: {
    title?: string;
    folderId?: string | null;
    visibility?: "private" | "unlisted" | "public";
    content?: string;
  } = {},
): Promise<ArtifactDetailResponse> {
  const body: Record<string, unknown> = {
    title: overrides.title ?? "Test Artifact",
    mimeType: "text/html",
    content: overrides.content ?? "<h1>Hello</h1>",
    visibility: overrides.visibility ?? "private",
  };
  if (overrides.folderId !== undefined) {
    body.folderId = overrides.folderId;
  }
  const res = await app.request(
    jsonRequest("/v1/artifacts", {
      method: "POST",
      body,
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

describe("Folders REST API integration", () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createTestHarness();
  });

  afterEach(async () => {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });
  });

  describe("Folder CRUD and hierarchy", () => {
    it("creates 3-level nested folders, lists with artifact counts, gets breadcrumbs/children/artifacts, renames, and cascades delete", async () => {
      // Create root -> child -> grandchild
      const rootRes = await harness.app.request(
        jsonRequest("/v1/folders", {
          method: "POST",
          body: { name: "Design Systems" },
        }),
      );
      expect(rootRes.status).toBe(201);
      const rootFolder = (await rootRes.json()) as Folder;
      expect(rootFolder.name).toBe("Design Systems");
      expect(rootFolder.parentId).toBeNull();
      expect(rootFolder.visibility).toBe("private");

      const childRes = await harness.app.request(
        jsonRequest("/v1/folders", {
          method: "POST",
          body: { name: "Components", parentId: rootFolder.id },
        }),
      );
      expect(childRes.status).toBe(201);
      const childFolder = (await childRes.json()) as Folder;
      expect(childFolder.parentId).toBe(rootFolder.id);

      const grandchildRes = await harness.app.request(
        jsonRequest("/v1/folders", {
          method: "POST",
          body: { name: "Buttons", parentId: childFolder.id },
        }),
      );
      expect(grandchildRes.status).toBe(201);
      const grandchildFolder = (await grandchildRes.json()) as Folder;
      expect(grandchildFolder.parentId).toBe(childFolder.id);

      // Add artifacts to child & grandchild, plus one soft-deleted artifact in child
      const childArt = await createTestArtifact(harness.app, {
        title: "Card Component",
        folderId: childFolder.id,
      });
      const grandchildArt = await createTestArtifact(harness.app, {
        title: "Primary Button",
        folderId: grandchildFolder.id,
      });
      const deletedArt = await createTestArtifact(harness.app, {
        title: "Deprecated Component",
        folderId: childFolder.id,
      });
      const deleteArtRes = await harness.app.request(
        new Request(`http://localhost/v1/artifacts/${deletedArt.artifact.id}`, {
          method: "DELETE",
        }),
      );
      expect(deleteArtRes.status).toBe(204);

      // List folders with artifact counts (soft-deleted artifact should not be counted)
      const listRes = await harness.app.request("/v1/folders");
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as ListFoldersResponse;
      expect(listBody.items).toHaveLength(3);
      const byId = new Map(listBody.items.map((item) => [item.id, item]));
      expect(byId.get(rootFolder.id)?.artifactCount).toBe(0);
      expect(byId.get(childFolder.id)?.artifactCount).toBe(1);
      expect(byId.get(grandchildFolder.id)?.artifactCount).toBe(1);

      // Get grandchild folder: verify ancestors [root, child], children [], artifacts [grandchildArt]
      const getGrandchildRes = await harness.app.request(`/v1/folders/${grandchildFolder.id}`);
      expect(getGrandchildRes.status).toBe(200);
      const grandchildDetail = (await getGrandchildRes.json()) as GetFolderResponse;
      expect(grandchildDetail.folder.id).toBe(grandchildFolder.id);
      expect(grandchildDetail.folder.artifactCount).toBe(1);
      expect(grandchildDetail.ancestors).toEqual([
        { id: rootFolder.id, name: "Design Systems", slug: null },
        { id: childFolder.id, name: "Components", slug: null },
      ]);
      expect(grandchildDetail.children).toHaveLength(0);
      expect(grandchildDetail.artifacts.map((a) => a.id)).toEqual([grandchildArt.artifact.id]);

      // Get child folder: verify direct children [grandchild] and direct artifacts [childArt]
      const getChildRes = await harness.app.request(`/v1/folders/${childFolder.id}`);
      expect(getChildRes.status).toBe(200);
      const childDetail = (await getChildRes.json()) as GetFolderResponse;
      expect(childDetail.ancestors).toEqual([
        { id: rootFolder.id, name: "Design Systems", slug: null },
      ]);
      expect(childDetail.children.map((c) => c.id)).toEqual([grandchildFolder.id]);
      expect(childDetail.artifacts.map((a) => a.id)).toEqual([childArt.artifact.id]);

      // Rename root folder
      const renameRes = await harness.app.request(
        jsonRequest(`/v1/folders/${rootFolder.id}`, {
          method: "PATCH",
          body: { name: "UI Foundations" },
        }),
      );
      expect(renameRes.status).toBe(200);
      const renamed = (await renameRes.json()) as Folder;
      expect(renamed.name).toBe("UI Foundations");

      // Delete root folder: cascades child & grandchild, moves artifacts to root (folderId = null)
      const deleteRes = await harness.app.request(
        new Request(`http://localhost/v1/folders/${rootFolder.id}`, {
          method: "DELETE",
        }),
      );
      expect(deleteRes.status).toBe(204);

      const afterListRes = await harness.app.request("/v1/folders");
      const afterList = (await afterListRes.json()) as ListFoldersResponse;
      expect(afterList.items).toHaveLength(0);

      // Artifacts still exist and now have folderId === null
      const childArtCheck = await harness.app.request(`/v1/artifacts/${childArt.artifact.id}`);
      expect(childArtCheck.status).toBe(200);
      const childArtBody = (await childArtCheck.json()) as ArtifactDetailResponse;
      expect(childArtBody.artifact.folderId).toBeNull();

      const grandchildArtCheck = await harness.app.request(
        `/v1/artifacts/${grandchildArt.artifact.id}`,
      );
      expect(grandchildArtCheck.status).toBe(200);
      const grandchildArtBody = (await grandchildArtCheck.json()) as ArtifactDetailResponse;
      expect(grandchildArtBody.artifact.folderId).toBeNull();
    });
  });

  describe("Cycle prevention on move and patch", () => {
    it("prevents self-parenting and moving a parent into its grandchild", async () => {
      const a = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "A" } }),
        )
      ).json()) as Folder;
      const b = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "B", parentId: a.id } }),
        )
      ).json()) as Folder;
      const c = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "C", parentId: b.id } }),
        )
      ).json()) as Folder;

      // Self-parenting via POST /move
      const selfMoveRes = await harness.app.request(
        jsonRequest(`/v1/folders/${a.id}/move`, {
          method: "POST",
          body: { parentId: a.id },
        }),
      );
      expect(selfMoveRes.status).toBe(400);
      const selfMoveErr = (await selfMoveRes.json()) as ApiError;
      expect(selfMoveErr.error.code).toBe("VALIDATION_ERROR");

      // Moving A into grandchild C via POST /move
      const cycleMoveRes = await harness.app.request(
        jsonRequest(`/v1/folders/${a.id}/move`, {
          method: "POST",
          body: { parentId: c.id },
        }),
      );
      expect(cycleMoveRes.status).toBe(400);

      // Moving A into grandchild C via PATCH
      const cyclePatchRes = await harness.app.request(
        jsonRequest(`/v1/folders/${a.id}`, {
          method: "PATCH",
          body: { parentId: c.id },
        }),
      );
      expect(cyclePatchRes.status).toBe(400);

      // Valid move: moving C to root
      const validMoveRes = await harness.app.request(
        jsonRequest(`/v1/folders/${c.id}/move`, {
          method: "POST",
          body: { parentId: null },
        }),
      );
      expect(validMoveRes.status).toBe(200);
      const movedC = (await validMoveRes.json()) as Folder;
      expect(movedC.parentId).toBeNull();
    });
  });

  describe("Artifact folder organization", () => {
    it("supports creating, moving, and filtering artifacts by folderId and folderId=root", async () => {
      const folder = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "Reports" } }),
        )
      ).json()) as Folder;

      // Creating artifact with nonexistent folder fails with 404
      const missingFolderRes = await harness.app.request(
        jsonRequest("/v1/artifacts", {
          method: "POST",
          body: {
            title: "Bad Folder",
            mimeType: "text/html",
            content: "<p>x</p>",
            folderId: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAV",
          },
        }),
      );
      expect(missingFolderRes.status).toBe(404);

      const inFolder = await createTestArtifact(harness.app, {
        title: "Q1 Report",
        folderId: folder.id,
      });
      expect(inFolder.artifact.folderId).toBe(folder.id);

      const atRoot = await createTestArtifact(harness.app, {
        title: "Loose Note",
      });
      expect(atRoot.artifact.folderId).toBeNull();

      // Filter by folderId
      const folderListRes = await harness.app.request(`/v1/artifacts?folderId=${folder.id}`);
      expect(folderListRes.status).toBe(200);
      const folderList = (await folderListRes.json()) as ArtifactListResponse;
      expect(folderList.items.map((a) => a.id)).toEqual([inFolder.artifact.id]);

      // Filter by folderId=root
      const rootListRes = await harness.app.request("/v1/artifacts?folderId=root");
      expect(rootListRes.status).toBe(200);
      const rootList = (await rootListRes.json()) as ArtifactListResponse;
      expect(rootList.items.map((a) => a.id)).toEqual([atRoot.artifact.id]);

      // Move root artifact into folder via PATCH
      const moveInRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${atRoot.artifact.id}`, {
          method: "PATCH",
          body: { folderId: folder.id },
        }),
      );
      expect(moveInRes.status).toBe(200);
      const movedIn = (await moveInRes.json()) as Artifact;
      expect(movedIn.folderId).toBe(folder.id);

      // Move artifact back out to root via PATCH folderId: null
      const moveOutRes = await harness.app.request(
        jsonRequest(`/v1/artifacts/${inFolder.artifact.id}`, {
          method: "PATCH",
          body: { folderId: null },
        }),
      );
      expect(moveOutRes.status).toBe(200);
      const movedOut = (await moveOutRes.json()) as Artifact;
      expect(movedOut.folderId).toBeNull();

      const updatedRootList = (await (
        await harness.app.request("/v1/artifacts?folderId=root")
      ).json()) as ArtifactListResponse;
      expect(updatedRootList.items.map((a) => a.id)).toEqual([inFolder.artifact.id]);
    });
  });

  describe("Folder publishing and public folder endpoints", () => {
    it("publishes unlisted/public folders, rejects duplicate slugs with 409, and serves public folder + subtree preview tokens", async () => {
      const rootFolder = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "Shared Suite" } }),
        )
      ).json()) as Folder;
      const subFolder = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", {
            method: "POST",
            body: { name: "Submodule", parentId: rootFolder.id },
          }),
        )
      ).json()) as Folder;
      const otherFolder = (await (
        await harness.app.request(
          jsonRequest("/v1/folders", { method: "POST", body: { name: "Private Vault" } }),
        )
      ).json()) as Folder;

      const rootArt = await createTestArtifact(harness.app, {
        title: "Overview",
        folderId: rootFolder.id,
        visibility: "private",
      });
      const nestedArt = await createTestArtifact(harness.app, {
        title: "Nested Private Widget",
        folderId: subFolder.id,
        visibility: "private",
        content: "<main>Nested Widget</main>",
      });
      const outsideArt = await createTestArtifact(harness.app, {
        title: "Secret Outside Artifact",
        folderId: otherFolder.id,
        visibility: "private",
      });

      // Private folder is not accessible via public route (even if it has a slug)
      const privateSlugRes = await harness.app.request(
        jsonRequest(`/v1/folders/${otherFolder.id}`, {
          method: "PATCH",
          body: { slug: "private-vault" },
        }),
      );
      expect(privateSlugRes.status).toBe(200);
      const privatePublicCheck = await harness.app.request("/v1/public/folders/private-vault");
      expect(privatePublicCheck.status).toBe(404);

      // Publish rootFolder as unlisted with auto-generated slug
      const publishUnlistedRes = await harness.app.request(
        jsonRequest(`/v1/folders/${rootFolder.id}/publish`, {
          method: "POST",
          body: { visibility: "unlisted" },
        }),
      );
      expect(publishUnlistedRes.status).toBe(200);
      const unlistedPublished = (await publishUnlistedRes.json()) as PublishFolderResponse;
      expect(unlistedPublished.folder.visibility).toBe("unlisted");
      expect(unlistedPublished.slug).toMatch(/^[a-f0-9]{12}$/);
      expect(unlistedPublished.publicUrl).toBe(
        `${harness.config.webOrigin.replace(/\/+$/, "")}/f/${unlistedPublished.slug}`,
      );

      // Resolve unlisted folder -> includes X-Robots-Tag: noindex, nofollow
      const unlistedPublicRes = await harness.app.request(
        `/v1/public/folders/${unlistedPublished.slug}`,
      );
      expect(unlistedPublicRes.status).toBe(200);
      expect(unlistedPublicRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      const unlistedPublic = (await unlistedPublicRes.json()) as PublicFolderResponse;
      expect(unlistedPublic.folder.id).toBe(rootFolder.id);
      expect(unlistedPublic.folder.visibility).toBe("unlisted");
      expect(unlistedPublic.folders).toHaveLength(1);
      expect(unlistedPublic.folders[0]?.id).toBe(subFolder.id);
      expect(unlistedPublic.folders[0]?.artifactCount).toBe(1);
      expect(unlistedPublic.artifacts.map((a) => a.id).sort()).toEqual(
        [rootArt.artifact.id, nestedArt.artifact.id].sort(),
      );

      // Re-publish as public with custom slug
      const publishPublicRes = await harness.app.request(
        jsonRequest(`/v1/folders/${rootFolder.id}/publish`, {
          method: "POST",
          body: { visibility: "public", slug: "shared-suite" },
        }),
      );
      expect(publishPublicRes.status).toBe(200);
      const publicPublished = (await publishPublicRes.json()) as PublishFolderResponse;
      expect(publicPublished.slug).toBe("shared-suite");
      expect(publicPublished.folder.visibility).toBe("public");

      // Public folder should NOT have X-Robots-Tag: noindex, nofollow
      const publicRes = await harness.app.request("/v1/public/folders/shared-suite");
      expect(publicRes.status).toBe(200);
      expect(publicRes.headers.get("X-Robots-Tag")).toBeNull();

      // Duplicate slug on another folder -> 409 Conflict
      const dupSlugRes = await harness.app.request(
        jsonRequest(`/v1/folders/${otherFolder.id}/publish`, {
          method: "POST",
          body: { visibility: "public", slug: "shared-suite" },
        }),
      );
      expect(dupSlugRes.status).toBe(409);

      // Public folder artifact detail endpoint for nested private artifact
      const publicArtDetailRes = await harness.app.request(
        `/v1/public/folders/shared-suite/artifacts/${nestedArt.artifact.id}`,
      );
      expect(publicArtDetailRes.status).toBe(200);
      const publicArtDetail = (await publicArtDetailRes.json()) as {
        artifact: Artifact;
        version: ArtifactVersion;
        files: ArtifactFile[];
      };
      expect(publicArtDetail.artifact.id).toBe(nestedArt.artifact.id);
      expect(publicArtDetail.version.versionNumber).toBe(1);
      expect(publicArtDetail.files).toHaveLength(1);

      // Mint preview token for nested private artifact inside shared folder
      const tokenRes = await harness.app.request(
        jsonRequest(
          `/v1/public/folders/shared-suite/artifacts/${nestedArt.artifact.id}/preview-token`,
          {
            method: "POST",
            body: {},
          },
        ),
      );
      expect(tokenRes.status).toBe(200);
      const tokenBody = (await tokenRes.json()) as PreviewTokenResponse;
      expect(tokenBody.artifactId).toBe(nestedArt.artifact.id);
      expect(tokenBody.versionNumber).toBe(1);
      expect(tokenBody.token.length).toBeGreaterThan(10);

      // Verify minted preview token works against /v1/internal/preview/artifacts/:id/versions/:version
      const previewFetchRes = await harness.app.request(
        new Request(
          `http://localhost/v1/internal/preview/artifacts/${nestedArt.artifact.id}/versions/${tokenBody.versionNumber}`,
          {
            headers: {
              Authorization: `Bearer ${tokenBody.token}`,
            },
          },
        ),
      );
      expect(previewFetchRes.status).toBe(200);
      const previewPayload = (await previewFetchRes.json()) as {
        artifact: Artifact;
        version: ArtifactVersion;
        files: ArtifactFile[];
      };
      expect(previewPayload.artifact.id).toBe(nestedArt.artifact.id);
      expect(previewPayload.version.versionNumber).toBe(1);

      // Artifact outside shared folder subtree must return 404 for both preview-token and detail
      const outsideTokenRes = await harness.app.request(
        jsonRequest(
          `/v1/public/folders/shared-suite/artifacts/${outsideArt.artifact.id}/preview-token`,
          {
            method: "POST",
            body: {},
          },
        ),
      );
      expect(outsideTokenRes.status).toBe(404);

      const outsideDetailRes = await harness.app.request(
        `/v1/public/folders/shared-suite/artifacts/${outsideArt.artifact.id}`,
      );
      expect(outsideDetailRes.status).toBe(404);
    });
  });
});
