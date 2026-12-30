import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDbClient, type DbClient } from "./client.js";
import { migrateDb } from "./migrate.js";
import {
  artifactFiles,
  artifacts,
  artifactVersions,
  blobs,
  boardCardAttachments,
  boardCards,
  boards,
  folders,
  workspaces,
} from "./schema/index.js";
import { LOCAL_WORKSPACE_ID, LOCAL_WORKSPACE_SLUG, seedLocalWorkspace } from "./seed.js";

const SAMPLE_BLOB_SHA = "a".repeat(64);
const SAMPLE_TREE_HASH = "b".repeat(64);
const MISSING_BLOB_SHA = "f".repeat(64);

describe("@arti/db integration (PGlite memory://)", () => {
  let client: DbClient;

  beforeEach(async () => {
    client = createDbClient({ databaseUrl: "memory://" });
    expect(client.driver).toBe("pglite");
    await migrateDb(client);
  });

  afterEach(async () => {
    await client.close();
  });

  it("seeds the local workspace idempotently", async () => {
    await seedLocalWorkspace(client.db);
    await seedLocalWorkspace(client.db);

    const rows = await client.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, LOCAL_WORKSPACE_ID));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.slug).toBe(LOCAL_WORKSPACE_SLUG);
    expect(rows[0]?.ownerId).toBe("local_owner");
  });

  it("inserts blobs, artifacts, versions, and files with referential integrity", async () => {
    await seedLocalWorkspace(client.db);

    await client.db.insert(blobs).values({
      sha256: SAMPLE_BLOB_SHA,
      sizeBytes: 42,
      contentType: "text/html",
    });

    await client.db.insert(artifacts).values({
      id: "art_test_01",
      workspaceId: LOCAL_WORKSPACE_ID,
      title: "Hello World",
      description: "Sample HTML artifact",
      mimeType: "text/html",
      entrypoint: "index.html",
      visibility: "private",
      tags: ["demo", "html"],
      latestVersionNumber: 1,
      latestVersionId: "ver_test_01",
    });

    await client.db.insert(artifactVersions).values({
      id: "ver_test_01",
      artifactId: "art_test_01",
      versionNumber: 1,
      treeHash: SAMPLE_TREE_HASH,
      changeSummary: "Initial version",
      totalBytes: 42,
      fileCount: 1,
    });

    await client.db.insert(artifactFiles).values({
      versionId: "ver_test_01",
      path: "index.html",
      blobSha256: SAMPLE_BLOB_SHA,
      sizeBytes: 42,
      mimeType: "text/html",
    });

    const savedArtifacts = await client.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.id, "art_test_01"));
    expect(savedArtifacts).toHaveLength(1);
    expect(savedArtifacts[0]?.tags).toEqual(["demo", "html"]);

    const savedFiles = await client.db
      .select()
      .from(artifactFiles)
      .where(eq(artifactFiles.versionId, "ver_test_01"));
    expect(savedFiles).toHaveLength(1);
    expect(savedFiles[0]?.blobSha256).toBe(SAMPLE_BLOB_SHA);
  });

  it("rejects duplicate (artifact_id, version_number) pairs", async () => {
    await seedLocalWorkspace(client.db);

    await client.db.insert(artifacts).values({
      id: "art_dup_ver",
      workspaceId: LOCAL_WORKSPACE_ID,
      title: "Duplicate Version Guard",
      mimeType: "text/html",
      entrypoint: "index.html",
    });

    await client.db.insert(artifactVersions).values({
      id: "ver_dup_1",
      artifactId: "art_dup_ver",
      versionNumber: 1,
      treeHash: SAMPLE_TREE_HASH,
      totalBytes: 10,
      fileCount: 1,
    });

    await expect(
      client.db.insert(artifactVersions).values({
        id: "ver_dup_2",
        artifactId: "art_dup_ver",
        versionNumber: 1,
        treeHash: SAMPLE_TREE_HASH,
        totalBytes: 10,
        fileCount: 1,
      }),
    ).rejects.toThrow();
  });

  it("rejects artifact_files referencing a non-existent blob_sha256", async () => {
    await seedLocalWorkspace(client.db);

    await client.db.insert(artifacts).values({
      id: "art_fk_blob",
      workspaceId: LOCAL_WORKSPACE_ID,
      title: "FK Blob Guard",
      mimeType: "text/html",
      entrypoint: "index.html",
    });

    await client.db.insert(artifactVersions).values({
      id: "ver_fk_blob",
      artifactId: "art_fk_blob",
      versionNumber: 1,
      treeHash: SAMPLE_TREE_HASH,
      totalBytes: 10,
      fileCount: 1,
    });

    await expect(
      client.db.insert(artifactFiles).values({
        versionId: "ver_fk_blob",
        path: "index.html",
        blobSha256: MISSING_BLOB_SHA,
        sizeBytes: 10,
        mimeType: "text/html",
      }),
    ).rejects.toThrow();
  });

  it("supports N-level nested folders, cascade-deletes child folders, and sets artifacts.folder_id to null", async () => {
    await seedLocalWorkspace(client.db);

    await client.db.insert(folders).values([
      {
        id: "fld_root",
        workspaceId: LOCAL_WORKSPACE_ID,
        parentId: null,
        name: "Root",
        slug: "root-folder",
        visibility: "unlisted",
      },
      {
        id: "fld_child",
        workspaceId: LOCAL_WORKSPACE_ID,
        parentId: "fld_root",
        name: "Child",
      },
      {
        id: "fld_grandchild",
        workspaceId: LOCAL_WORKSPACE_ID,
        parentId: "fld_child",
        name: "Grandchild",
      },
    ]);

    await client.db.insert(artifacts).values([
      {
        id: "art_in_root",
        workspaceId: LOCAL_WORKSPACE_ID,
        folderId: "fld_root",
        title: "Root Artifact",
        mimeType: "text/html",
        entrypoint: "index.html",
      },
      {
        id: "art_in_grandchild",
        workspaceId: LOCAL_WORKSPACE_ID,
        folderId: "fld_grandchild",
        title: "Grandchild Artifact",
        mimeType: "text/html",
        entrypoint: "index.html",
      },
    ]);

    const beforeDelete = await client.db.select().from(folders);
    expect(beforeDelete).toHaveLength(3);

    // Deleting the root folder cascades to child and grandchild folders
    await client.db.delete(folders).where(eq(folders.id, "fld_root"));

    const remainingFolders = await client.db.select().from(folders);
    expect(remainingFolders).toHaveLength(0);

    // Artifacts survive with folderId set to null
    const savedRootArtifact = await client.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.id, "art_in_root"));
    const savedGrandchildArtifact = await client.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.id, "art_in_grandchild"));

    expect(savedRootArtifact).toHaveLength(1);
    expect(savedRootArtifact[0]?.folderId).toBeNull();
    expect(savedGrandchildArtifact).toHaveLength(1);
    expect(savedGrandchildArtifact[0]?.folderId).toBeNull();
  });

  it("enforces board_card_attachments FKs and partial idempotency unique index", async () => {
    await seedLocalWorkspace(client.db);

    await client.db.insert(blobs).values({
      sha256: SAMPLE_BLOB_SHA,
      sizeBytes: 128,
      contentType: "image/png",
    });

    await client.db.insert(boards).values({
      id: "brd_att_test",
      workspaceId: LOCAL_WORKSPACE_ID,
      title: "Attachment Test Board",
    });

    await client.db.insert(boardCards).values({
      id: "crd_att_test",
      boardId: "brd_att_test",
      title: "Attachment Test Card",
    });

    // Rejects non-existent blob_sha256
    await expect(
      client.db.insert(boardCardAttachments).values({
        id: "att_missing_blob",
        cardId: "crd_att_test",
        blobSha256: MISSING_BLOB_SHA,
        filename: "missing.png",
        detectedMimeType: "image/png",
        sizeBytes: 128,
        createdBy: "local_owner",
      }),
    ).rejects.toThrow();

    // Inserts valid attachment with idempotency key
    await client.db.insert(boardCardAttachments).values({
      id: "att_1",
      cardId: "crd_att_test",
      blobSha256: SAMPLE_BLOB_SHA,
      filename: "diagram.png",
      detectedMimeType: "image/png",
      sizeBytes: 128,
      createdBy: "local_owner",
      clientIdempotencyKey: "idem-key-1",
    });

    // Rejects duplicate active (card_id, client_idempotency_key)
    await expect(
      client.db.insert(boardCardAttachments).values({
        id: "att_2",
        cardId: "crd_att_test",
        blobSha256: SAMPLE_BLOB_SHA,
        filename: "diagram-dup.png",
        detectedMimeType: "image/png",
        sizeBytes: 128,
        createdBy: "local_owner",
        clientIdempotencyKey: "idem-key-1",
      }),
    ).rejects.toThrow();

    // Deleting referenced blob is restricted
    await expect(
      client.db.delete(blobs).where(eq(blobs.sha256, SAMPLE_BLOB_SHA)),
    ).rejects.toThrow();

    // Soft-deleting allows reusing the same client_idempotency_key
    await client.db
      .update(boardCardAttachments)
      .set({ deletedAt: new Date() })
      .where(eq(boardCardAttachments.id, "att_1"));

    await client.db.insert(boardCardAttachments).values({
      id: "att_3",
      cardId: "crd_att_test",
      blobSha256: SAMPLE_BLOB_SHA,
      filename: "diagram-reupload.png",
      detectedMimeType: "image/png",
      sizeBytes: 128,
      createdBy: "local_owner",
      clientIdempotencyKey: "idem-key-1",
    });

    // Deleting card cascades to board_card_attachments
    await client.db.delete(boardCards).where(eq(boardCards.id, "crd_att_test"));
    const remaining = await client.db.select().from(boardCardAttachments);
    expect(remaining).toHaveLength(0);
  });
});

const testPostgresUrl = process.env.TEST_POSTGRES_URL;

describe.skipIf(!testPostgresUrl)("@arti/db parity (PostgreSQL)", () => {
  it("applies migrations and seeds the local workspace on PostgreSQL", async () => {
    const pgClient = createDbClient({ databaseUrl: testPostgresUrl });
    expect(pgClient.driver).toBe("postgres");
    try {
      await migrateDb(pgClient);
      await seedLocalWorkspace(pgClient.db);
      const rows = await pgClient.db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, LOCAL_WORKSPACE_ID));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.slug).toBe(LOCAL_WORKSPACE_SLUG);
    } finally {
      await pgClient.close();
    }
  });
});
