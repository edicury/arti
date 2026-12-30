import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import type {
  ApiError,
  ArtifactDetailResponse,
  ArtifactListResponse,
  BackupImportResponse,
  BackupManifest,
  BoardCard,
  BoardCardAttachment,
  BoardCardDetailResponse,
  BoardDetailResponse,
  BoardSummary,
  Folder,
  FolderSummary,
  ListBoardCardAttachmentsResponse,
  ListBoardsResponse,
  ListDeletedLanesResponse,
  ListVersionsResponse,
} from "@arti/shared";
import { createAttachmentId, MAX_BOARD_ATTACHMENT_BYTES, sha256Hex } from "@arti/shared";
import { LocalFsStorageAdapter } from "@arti/storage";
import { unzipSync, zipSync } from "fflate";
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
  const storageDir = await mkdtemp(join(tmpdir(), "arti-backup-test-"));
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

async function createFolder(
  app: ReturnType<typeof createApp>,
  name: string,
  parentId?: string | null,
): Promise<Folder> {
  const res = await app.request(
    jsonRequest("/v1/folders", {
      method: "POST",
      body: { name, ...(parentId ? { parentId } : {}) },
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Folder;
}

async function createArtifact(
  app: ReturnType<typeof createApp>,
  body: Record<string, unknown>,
): Promise<ArtifactDetailResponse> {
  const res = await app.request(
    jsonRequest("/v1/artifacts", {
      method: "POST",
      body,
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactDetailResponse;
}

// Minimal valid 1x1 PNG image
const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

async function uploadCardAttachment(
  app: ReturnType<typeof createApp>,
  boardId: string,
  cardId: string,
  filename: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<BoardCardAttachment> {
  const formData = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  formData.append("file", new Blob([copy], { type: mimeType }), filename);
  const res = await app.request(
    new Request(`http://localhost/v1/boards/${boardId}/cards/${cardId}/attachments`, {
      method: "POST",
      body: formData,
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as BoardCardAttachment;
}

async function exportBackupZip(
  app: ReturnType<typeof createApp>,
  query = "",
  headers?: Record<string, string>,
): Promise<{ res: Response; zipBytes: Uint8Array; manifest: BackupManifest }> {
  const reqInit: RequestInit = { method: "GET" };
  if (headers !== undefined) {
    reqInit.headers = headers;
  }
  const res = await app.request(new Request(`http://localhost/v1/backup/export${query}`, reqInit));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/zip");
  expect(res.headers.get("content-disposition")).toMatch(
    /^attachment; filename="arti-backup-.*\.zip"$/,
  );
  expect(res.headers.get("x-arti-backup-format-version")).toBe("1");

  const zipBytes = new Uint8Array(await res.arrayBuffer());
  const entries = unzipSync(zipBytes);
  expect(entries["manifest.json"]).toBeDefined();
  const manifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"])) as BackupManifest;
  return { res, zipBytes, manifest };
}

async function importBackupZipRaw(
  app: ReturnType<typeof createApp>,
  zipBytes: Uint8Array,
  conflictPolicy?: "skip" | "create_copy" | "merge",
  headers?: Record<string, string>,
): Promise<Response> {
  const query = conflictPolicy ? `?conflictPolicy=${conflictPolicy}` : "";
  const body = new Uint8Array(zipBytes.byteLength);
  body.set(zipBytes);
  return app.request(
    new Request(`http://localhost/v1/backup/import${query}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/zip",
        ...headers,
      },
      body,
    }),
  );
}

describe("Backup Export & Import REST API integration", () => {
  let source: TestHarness;
  let target: TestHarness;

  beforeEach(async () => {
    source = await createTestHarness();
    target = await createTestHarness();
  });

  afterEach(async () => {
    await source.dbClient.close();
    await rm(source.storageDir, { recursive: true, force: true });
    await target.dbClient.close();
    await rm(target.storageDir, { recursive: true, force: true });
  });

  async function seedRichSourceWorkspace() {
    // 1. Nested folder hierarchy: parent -> child -> grandchild
    const rootFolder = await createFolder(source.app, "Engineering");
    const childFolder = await createFolder(source.app, "Backend", rootFolder.id);
    const grandchildFolder = await createFolder(source.app, "Specs", childFolder.id);

    // 2. Multi-file VFS artifact with 2 versions (used as specArtifactId)
    const specArtifact = await createArtifact(source.app, {
      title: "Payments Architecture Spec",
      description: "Core payments service RFC",
      mimeType: "application/vnd.arti.react",
      entrypoint: "App.tsx",
      folderId: grandchildFolder.id,
      tags: ["payments", "rfc"],
      files: {
        "App.tsx": "export default function App() { return <div>Spec v1</div>; }\n",
        "spec-meta.json": JSON.stringify({ version: 1, title: "Payments RFC", phases: [] }),
        "styles/main.css": "body { color: #111; }\n",
      },
    });

    const v2Res = await source.app.request(
      jsonRequest(`/v1/artifacts/${specArtifact.artifact.id}/versions`, {
        method: "POST",
        body: {
          changeSummary: "Add v2 settlement section",
          upsertFiles: {
            "App.tsx": "export default function App() { return <div>Spec v2</div>; }\n",
            "docs/settlement.md": "# Settlement\nDaily T+1 batches.\n",
          },
        },
      }),
    );
    expect(v2Res.status).toBe(201);

    // 3. Second artifact linked to cards
    const diagramArtifact = await createArtifact(source.app, {
      title: "Ledger Sequence Diagram",
      mimeType: "text/markdown",
      folderId: childFolder.id,
      tags: ["diagram"],
      content: "# Ledger Flow\nClient -> API -> Ledger\n",
    });

    // 4. Board linked to folder & specArtifactId
    const boardRes = await source.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Payments Delivery",
          description: "Track payments milestones",
          folderId: childFolder.id,
          specArtifactId: specArtifact.artifact.id,
        },
      }),
    );
    expect(boardRes.status).toBe(201);
    const board = (await boardRes.json()) as BoardSummary;

    // 5. Cards: blocker card, blocked card with linkedArtifactIds & events, and soft-deleted lane card
    const blockerCardRes = await source.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: {
          title: "Provision ledger database",
          column: "in_progress",
          priority: "p0",
          tags: ["infra", "db"],
          specPhaseId: "phase-db",
          linkedArtifactIds: [specArtifact.artifact.id],
          externalLinks: [{ label: "PR #12", url: "https://github.com/acme/pay/pull/12" }],
        },
      }),
    );
    expect(blockerCardRes.status).toBe(201);
    const blockerCard = (await blockerCardRes.json()) as BoardCard;

    const blockedCardRes = await source.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: {
          title: "Implement ledger writer",
          column: "ready",
          priority: "p1",
          tags: ["backend"],
          specPhaseId: "phase-writer",
          linkedArtifactIds: [specArtifact.artifact.id, diagramArtifact.artifact.id],
          blocked: true,
          blockedReason: "Waiting on ledger schema",
          blockedByCardIds: [blockerCard.id],
        },
      }),
    );
    expect(blockedCardRes.status).toBe(201);
    const blockedCard = (await blockedCardRes.json()) as BoardCard;

    // Add comment event to blockedCard
    const commentRes = await source.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards/${blockedCard.id}/comments`, {
        method: "POST",
        body: {
          actorType: "human",
          actorName: "edison",
          body: "Schema PR looks close to merging.",
        },
      }),
    );
    expect(commentRes.status).toBe(201);

    // Card in "legacy" topic lane that will be soft-deleted
    const deletedLaneCardRes = await source.app.request(
      jsonRequest(`/v1/boards/${board.id}/cards`, {
        method: "POST",
        body: {
          title: "Migrate legacy cron",
          column: "backlog",
          priority: "p3",
          tags: ["legacy"],
        },
      }),
    );
    expect(deletedLaneCardRes.status).toBe(201);
    const deletedLaneCard = (await deletedLaneCardRes.json()) as BoardCard;

    const delLaneRes = await source.app.request(
      jsonRequest(`/v1/boards/${board.id}/lanes/delete`, {
        method: "POST",
        body: { groupBy: "topic", laneId: "legacy" },
      }),
    );
    expect(delLaneRes.status).toBe(200);

    return {
      rootFolder,
      childFolder,
      grandchildFolder,
      specArtifact,
      diagramArtifact,
      board,
      blockerCard,
      blockedCard,
      deletedLaneCard,
    };
  }

  it("performs full round-trip export (versions=all & versions=latest) and import into a fresh workspace", async () => {
    const seeded = await seedRichSourceWorkspace();

    // 1. Export with versions=all
    const { zipBytes: allZip, manifest: allManifest } = await exportBackupZip(
      source.app,
      "?versions=all",
    );
    expect(allManifest.versionMode).toBe("all");
    expect(allManifest.stats.folderCount).toBe(3);
    expect(allManifest.stats.artifactCount).toBe(2);
    expect(allManifest.stats.versionCount).toBe(3); // 2 versions for spec + 1 for diagram
    expect(allManifest.stats.boardCount).toBe(1);
    expect(allManifest.stats.cardCount).toBe(3); // includes soft-deleted lane card

    // Folders are ordered topologically: parent before child before grandchild
    const folderNames = allManifest.folders.map((f) => f.name);
    expect(folderNames.indexOf("Engineering")).toBeLessThan(folderNames.indexOf("Backend"));
    expect(folderNames.indexOf("Backend")).toBeLessThan(folderNames.indexOf("Specs"));

    // Import into fresh target workspace
    const importRes = await importBackupZipRaw(target.app, allZip);
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as BackupImportResponse;

    expect(importBody.conflictPolicy).toBe("skip");
    expect(importBody.summary).toEqual({
      foldersCreated: 3,
      foldersSkipped: 0,
      foldersMerged: 0,
      artifactsCreated: 2,
      artifactsSkipped: 0,
      artifactsMerged: 0,
      versionsCreated: 3,
      filesRestored: 8, // v1 (3) + v2 (4) + diagram v1 (1)
      boardsCreated: 1,
      boardsSkipped: 0,
      boardsMerged: 0,
      cardsCreated: 3,
      cardsMerged: 0,
      eventsCreated: allManifest.stats.eventCount,
      attachmentsRestored: 0,
    });

    // Verify all IDs were remapped to new IDs
    const newRootFolderId = importBody.idMaps.folders[seeded.rootFolder.id]!;
    const newChildFolderId = importBody.idMaps.folders[seeded.childFolder.id]!;
    const newGrandchildFolderId = importBody.idMaps.folders[seeded.grandchildFolder.id]!;
    expect(newRootFolderId).not.toBe(seeded.rootFolder.id);
    expect(newChildFolderId).not.toBe(seeded.childFolder.id);
    expect(newGrandchildFolderId).not.toBe(seeded.grandchildFolder.id);

    // Verify folder hierarchy in target
    const targetFoldersRes = await target.app.request(jsonRequest("/v1/folders"));
    expect(targetFoldersRes.status).toBe(200);
    const targetFolders = ((await targetFoldersRes.json()) as { items: FolderSummary[] }).items;
    const targetChild = targetFolders.find((f) => f.id === newChildFolderId);
    const targetGrandchild = targetFolders.find((f) => f.id === newGrandchildFolderId);
    expect(targetChild?.parentId).toBe(newRootFolderId);
    expect(targetGrandchild?.parentId).toBe(newChildFolderId);

    // Verify artifact versions & byte-for-byte VFS file contents
    const newSpecArtifactId = importBody.idMaps.artifacts[seeded.specArtifact.artifact.id]!;
    const newDiagramArtifactId = importBody.idMaps.artifacts[seeded.diagramArtifact.artifact.id]!;
    expect(newSpecArtifactId).not.toBe(seeded.specArtifact.artifact.id);

    const versionsRes = await target.app.request(
      jsonRequest(`/v1/artifacts/${newSpecArtifactId}/versions`),
    );
    expect(versionsRes.status).toBe(200);
    const versionsBody = (await versionsRes.json()) as ListVersionsResponse;
    expect(versionsBody.items.map((v) => v.versionNumber)).toEqual([2, 1]);
    expect(versionsBody.items[0]?.parentVersionId).toBe(versionsBody.items[1]?.id);

    const v1AppRes = await target.app.request(
      new Request(`http://localhost/v1/artifacts/${newSpecArtifactId}/versions/1/files/App.tsx`),
    );
    expect(v1AppRes.status).toBe(200);
    expect(await v1AppRes.text()).toBe(
      "export default function App() { return <div>Spec v1</div>; }\n",
    );

    const v2SettlementRes = await target.app.request(
      new Request(
        `http://localhost/v1/artifacts/${newSpecArtifactId}/versions/2/files/docs/settlement.md`,
      ),
    );
    expect(v2SettlementRes.status).toBe(200);
    expect(await v2SettlementRes.text()).toBe("# Settlement\nDaily T+1 batches.\n");

    // Verify board, remapped specArtifactId, cards, blockedByCardIds, linkedArtifactIds, events
    const newBoardId = importBody.idMaps.boards[seeded.board.id]!;
    const newBlockerCardId = importBody.idMaps.cards[seeded.blockerCard.id]!;
    const newBlockedCardId = importBody.idMaps.cards[seeded.blockedCard.id]!;

    const boardDetailRes = await target.app.request(jsonRequest(`/v1/boards/${newBoardId}`));
    expect(boardDetailRes.status).toBe(200);
    const boardDetail = (await boardDetailRes.json()) as BoardDetailResponse;
    expect(boardDetail.board.folderId).toBe(newChildFolderId);
    expect(boardDetail.board.specArtifactId).toBe(newSpecArtifactId);
    // Only 2 active cards (soft-deleted lane card excluded from active board view)
    expect(boardDetail.cards).toHaveLength(2);

    const importedBlockedCard = boardDetail.cards.find((c) => c.id === newBlockedCardId);
    expect(importedBlockedCard?.blocked).toBe(true);
    expect(importedBlockedCard?.blockedReason).toBe("Waiting on ledger schema");
    expect(importedBlockedCard?.blockedByCardIds).toEqual([newBlockerCardId]);
    expect(importedBlockedCard?.linkedArtifactIds).toEqual([
      newSpecArtifactId,
      newDiagramArtifactId,
    ]);

    // Verify card events preserved
    const cardDetailRes = await target.app.request(
      jsonRequest(`/v1/boards/${newBoardId}/cards/${newBlockedCardId}`),
    );
    expect(cardDetailRes.status).toBe(200);
    const cardDetail = (await cardDetailRes.json()) as BoardCardDetailResponse;
    expect(cardDetail.events.some((e) => e.body === "Schema PR looks close to merging.")).toBe(
      true,
    );

    // Verify soft-deleted lane preserved
    const deletedLanesRes = await target.app.request(
      jsonRequest(`/v1/boards/${newBoardId}/lanes/deleted?groupBy=topic`),
    );
    expect(deletedLanesRes.status).toBe(200);
    const deletedLanes = (await deletedLanesRes.json()) as ListDeletedLanesResponse;
    expect(deletedLanes.items).toHaveLength(1);
    expect(deletedLanes.items[0]?.laneId).toBe("legacy");
    expect(deletedLanes.items[0]?.cardCount).toBe(1);

    // 2. Export with versions=latest (default) into a third fresh workspace
    const { zipBytes: latestZip, manifest: latestManifest } = await exportBackupZip(
      source.app,
      "?versions=latest",
    );
    expect(latestManifest.versionMode).toBe("latest");
    expect(latestManifest.stats.versionCount).toBe(2); // 1 latest version per artifact

    const third = await createTestHarness();
    try {
      const latestImportRes = await importBackupZipRaw(third.app, latestZip);
      expect(latestImportRes.status).toBe(200);
      const latestImportBody = (await latestImportRes.json()) as BackupImportResponse;
      expect(latestImportBody.summary.versionsCreated).toBe(2);

      const thirdSpecId = latestImportBody.idMaps.artifacts[seeded.specArtifact.artifact.id]!;
      const thirdVersionsRes = await third.app.request(
        jsonRequest(`/v1/artifacts/${thirdSpecId}/versions`),
      );
      const thirdVersions = (await thirdVersionsRes.json()) as ListVersionsResponse;
      expect(thirdVersions.items).toHaveLength(1);
      expect(thirdVersions.items[0]?.versionNumber).toBe(2);
    } finally {
      await third.dbClient.close();
      await rm(third.storageDir, { recursive: true, force: true });
    }
  });

  it("handles conflictPolicy=skip without duplicating existing entities", async () => {
    await seedRichSourceWorkspace();
    const { zipBytes } = await exportBackupZip(source.app, "?versions=latest");

    // Re-import into the exact same source workspace with conflictPolicy=skip
    const res = await importBackupZipRaw(source.app, zipBytes, "skip");
    expect(res.status).toBe(200);
    const body = (await res.json()) as BackupImportResponse;

    expect(body.conflictPolicy).toBe("skip");
    expect(body.summary.foldersCreated).toBe(0);
    expect(body.summary.foldersSkipped).toBe(3);
    expect(body.summary.artifactsCreated).toBe(0);
    expect(body.summary.artifactsSkipped).toBe(2);
    expect(body.summary.versionsCreated).toBe(0);
    expect(body.summary.boardsCreated).toBe(0);
    expect(body.summary.boardsSkipped).toBe(1);
    expect(body.summary.cardsCreated).toBe(0);

    // Verify counts unchanged
    const foldersList = (await (await source.app.request(jsonRequest("/v1/folders"))).json()) as {
      items: FolderSummary[];
    };
    const artifactsList = (await (
      await source.app.request(jsonRequest("/v1/artifacts"))
    ).json()) as ArtifactListResponse;
    const boardsList = (await (
      await source.app.request(jsonRequest("/v1/boards"))
    ).json()) as ListBoardsResponse;

    expect(foldersList.items).toHaveLength(3);
    expect(artifactsList.items).toHaveLength(2);
    expect(boardsList.items).toHaveLength(1);
  });

  it("handles conflictPolicy=create_copy by creating suffixed copies while keeping originals intact", async () => {
    await seedRichSourceWorkspace();
    const { zipBytes } = await exportBackupZip(source.app, "?versions=latest");

    const res = await importBackupZipRaw(source.app, zipBytes, "create_copy");
    expect(res.status).toBe(200);
    const body = (await res.json()) as BackupImportResponse;

    expect(body.conflictPolicy).toBe("create_copy");
    expect(body.summary.foldersCreated).toBe(3);
    expect(body.summary.artifactsCreated).toBe(2);
    expect(body.summary.boardsCreated).toBe(1);

    const foldersList = (await (await source.app.request(jsonRequest("/v1/folders"))).json()) as {
      items: FolderSummary[];
    };
    expect(foldersList.items).toHaveLength(6);
    expect(foldersList.items.some((f) => f.name === "Engineering")).toBe(true);
    expect(foldersList.items.some((f) => f.name === "Engineering (imported)")).toBe(true);

    // Child folder inside copied parent did not collide with siblings under copied parent,
    // so test root-level artifact/board copy naming directly too:
    const rootArtifact = await createArtifact(source.app, {
      title: "Standalone Note",
      mimeType: "text/markdown",
      content: "hello",
    });
    const rootBoardRes = await source.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Standalone Board" },
      }),
    );
    expect(rootBoardRes.status).toBe(201);

    const { zipBytes: secondZip } = await exportBackupZip(source.app, "?versions=latest");
    const copyRes = await importBackupZipRaw(source.app, secondZip, "create_copy");
    expect(copyRes.status).toBe(200);

    const artifactsList = (await (
      await source.app.request(jsonRequest("/v1/artifacts"))
    ).json()) as ArtifactListResponse;
    expect(artifactsList.items.some((a) => a.id === rootArtifact.artifact.id)).toBe(true);
    expect(artifactsList.items.some((a) => a.title === "Standalone Note (imported)")).toBe(true);

    const boardsList = (await (
      await source.app.request(jsonRequest("/v1/boards"))
    ).json()) as ListBoardsResponse;
    expect(boardsList.items.some((b) => b.title === "Standalone Board (imported)")).toBe(true);
  });

  it("handles conflictPolicy=merge by reusing folders/boards, appending changed artifact versions, and merging cards", async () => {
    // Seed target workspace with partial overlapping state
    const targetFolder = await createFolder(target.app, "Workspace Shared");

    const targetChangedArtifact = await createArtifact(target.app, {
      title: "API Contract",
      mimeType: "text/markdown",
      folderId: targetFolder.id,
      tags: ["existing-tag"],
      content: "# API v1\nOriginal content\n",
    });

    const targetSameArtifact = await createArtifact(target.app, {
      title: "Unchanged Doc",
      mimeType: "text/markdown",
      folderId: targetFolder.id,
      tags: ["stable"],
      content: "# Same Content\n",
    });

    const targetBoardRes = await target.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Delivery Board",
          folderId: targetFolder.id,
        },
      }),
    );
    const targetBoard = (await targetBoardRes.json()) as BoardSummary;

    const targetExistingCardRes = await target.app.request(
      jsonRequest(`/v1/boards/${targetBoard.id}/cards`, {
        method: "POST",
        body: {
          title: "Build auth middleware",
          column: "in_progress",
          tags: ["security"],
          externalLinks: [{ label: "Docs", url: "https://docs.example.com/auth" }],
        },
      }),
    );
    const targetExistingCard = (await targetExistingCardRes.json()) as BoardCard;

    // Seed source workspace with updated content, identical content, matching card with new tags/links/events, and a brand-new card
    const sourceFolder = await createFolder(source.app, "Workspace Shared");

    const sourceChangedArtifact = await createArtifact(source.app, {
      title: "API Contract",
      description: "Incoming description",
      mimeType: "text/markdown",
      folderId: sourceFolder.id,
      tags: ["incoming-tag"],
      content: "# API v2\nUpdated content from backup\n",
    });

    await createArtifact(source.app, {
      title: "Unchanged Doc",
      mimeType: "text/markdown",
      folderId: sourceFolder.id,
      tags: ["extra-tag"],
      content: "# Same Content\n",
    });

    const sourceBoardRes = await source.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: {
          title: "Delivery Board",
          folderId: sourceFolder.id,
          specArtifactId: sourceChangedArtifact.artifact.id,
        },
      }),
    );
    const sourceBoard = (await sourceBoardRes.json()) as BoardSummary;

    const sourceMatchedCardRes = await source.app.request(
      jsonRequest(`/v1/boards/${sourceBoard.id}/cards`, {
        method: "POST",
        body: {
          title: "  build auth middleware ",
          column: "ready",
          tags: ["security", "oauth"],
          linkedArtifactIds: [sourceChangedArtifact.artifact.id],
          externalLinks: [
            { label: "Docs", url: "https://docs.example.com/auth" },
            { label: "PR #55", url: "https://github.com/acme/repo/pull/55" },
          ],
        },
      }),
    );
    const sourceMatchedCard = (await sourceMatchedCardRes.json()) as BoardCard;

    await source.app.request(
      jsonRequest(`/v1/boards/${sourceBoard.id}/cards/${sourceMatchedCard.id}/comments`, {
        method: "POST",
        body: {
          actorType: "agent",
          actorName: "worker-merge",
          body: "Merged comment from source",
        },
      }),
    );

    const sourceNewCardRes = await source.app.request(
      jsonRequest(`/v1/boards/${sourceBoard.id}/cards`, {
        method: "POST",
        body: {
          title: "Add rate limiter",
          column: "ready",
          blocked: true,
          blockedByCardIds: [sourceMatchedCard.id],
        },
      }),
    );
    expect(sourceNewCardRes.status).toBe(201);

    // Export source and merge into target
    const { zipBytes } = await exportBackupZip(source.app, "?versions=latest");
    const mergeRes = await importBackupZipRaw(target.app, zipBytes, "merge");
    expect(mergeRes.status).toBe(200);
    const mergeBody = (await mergeRes.json()) as BackupImportResponse;

    expect(mergeBody.conflictPolicy).toBe("merge");
    expect(mergeBody.summary.foldersMerged).toBe(1);
    expect(mergeBody.summary.foldersCreated).toBe(0);
    expect(mergeBody.summary.artifactsMerged).toBe(2);
    expect(mergeBody.summary.artifactsCreated).toBe(0);
    // Only API Contract changed -> 1 new version created; Unchanged Doc had identical treeHash -> 0 new versions
    expect(mergeBody.summary.versionsCreated).toBe(1);
    expect(mergeBody.summary.boardsMerged).toBe(1);
    expect(mergeBody.summary.cardsMerged).toBe(1);
    expect(mergeBody.summary.cardsCreated).toBe(1);

    // Verify changed artifact now has 2 versions, merged tags, and adopted description
    const changedDetail = (await (
      await target.app.request(jsonRequest(`/v1/artifacts/${targetChangedArtifact.artifact.id}`))
    ).json()) as ArtifactDetailResponse;
    expect(changedDetail.artifact.latestVersionNumber).toBe(2);
    expect(changedDetail.artifact.tags).toEqual(
      expect.arrayContaining(["existing-tag", "incoming-tag"]),
    );
    expect(changedDetail.artifact.description).toBe("Incoming description");

    // Verify unchanged artifact still has only 1 version but merged tags
    const sameDetail = (await (
      await target.app.request(jsonRequest(`/v1/artifacts/${targetSameArtifact.artifact.id}`))
    ).json()) as ArtifactDetailResponse;
    expect(sameDetail.artifact.latestVersionNumber).toBe(1);
    expect(sameDetail.artifact.tags).toEqual(expect.arrayContaining(["stable", "extra-tag"]));

    // Verify board adopted specArtifactId and merged + added cards
    const boardDetail = (await (
      await target.app.request(jsonRequest(`/v1/boards/${targetBoard.id}`))
    ).json()) as BoardDetailResponse;
    expect(boardDetail.board.specArtifactId).toBe(targetChangedArtifact.artifact.id);
    expect(boardDetail.cards).toHaveLength(2);

    const mergedCard = boardDetail.cards.find((c) => c.id === targetExistingCard.id);
    expect(mergedCard?.tags).toEqual(expect.arrayContaining(["security", "oauth"]));
    expect(mergedCard?.linkedArtifactIds).toContain(targetChangedArtifact.artifact.id);
    expect(mergedCard?.externalLinks).toHaveLength(2);

    const mergedCardDetail = (await (
      await target.app.request(
        jsonRequest(`/v1/boards/${targetBoard.id}/cards/${targetExistingCard.id}`),
      )
    ).json()) as BoardCardDetailResponse;
    expect(mergedCardDetail.events.some((e) => e.body === "Merged comment from source")).toBe(true);

    // New card's blockedByCardIds points to the existing matched card ID!
    const addedCard = boardDetail.cards.find((c) => c.title === "Add rate limiter");
    expect(addedCard?.blockedByCardIds).toEqual([targetExistingCard.id]);

    // Re-running merge a second time is idempotent for events and versions
    const secondMergeRes = await importBackupZipRaw(target.app, zipBytes, "merge");
    expect(secondMergeRes.status).toBe(200);
    const secondMergeBody = (await secondMergeRes.json()) as BackupImportResponse;
    expect(secondMergeBody.summary.versionsCreated).toBe(0);
    expect(secondMergeBody.summary.cardsCreated).toBe(0);
    expect(secondMergeBody.summary.eventsCreated).toBe(0);
  });

  it("supports all 3 upload formats: application/zip, multipart/form-data, and application/json", async () => {
    await createArtifact(source.app, {
      title: "Upload Format Test",
      mimeType: "text/markdown",
      content: "# Format Check\n",
    });
    const { zipBytes } = await exportBackupZip(source.app, "?versions=latest");

    // 1. application/zip
    const rawRes = await importBackupZipRaw(target.app, zipBytes, "skip");
    expect(rawRes.status).toBe(200);
    const rawBody = (await rawRes.json()) as BackupImportResponse;
    expect(rawBody.summary.artifactsCreated).toBe(1);

    // 2. multipart/form-data with conflictPolicy form field
    const formData = new FormData();
    const copyBytes = new Uint8Array(zipBytes.byteLength);
    copyBytes.set(zipBytes);
    formData.append("file", new Blob([copyBytes], { type: "application/zip" }), "backup.zip");
    formData.append("conflictPolicy", "create_copy");

    const multipartRes = await target.app.request(
      new Request("http://localhost/v1/backup/import", {
        method: "POST",
        body: formData,
      }),
    );
    expect(multipartRes.status).toBe(200);
    const multipartBody = (await multipartRes.json()) as BackupImportResponse;
    expect(multipartBody.conflictPolicy).toBe("create_copy");
    expect(multipartBody.summary.artifactsCreated).toBe(1);

    // 3. application/json with archiveBase64
    const jsonRes = await target.app.request(
      jsonRequest("/v1/backup/import", {
        method: "POST",
        body: {
          archiveBase64: Buffer.from(zipBytes).toString("base64"),
          conflictPolicy: "skip",
        },
      }),
    );
    expect(jsonRes.status).toBe(200);
    const jsonBody = (await jsonRes.json()) as BackupImportResponse;
    expect(jsonBody.conflictPolicy).toBe("skip");
    expect(jsonBody.summary.artifactsSkipped).toBe(1);
  });

  it("returns 400 on corrupt zip, missing manifest.json, and invalid manifest.json", async () => {
    // 1. Corrupt zip
    const corruptRes = await importBackupZipRaw(
      target.app,
      new TextEncoder().encode("this is definitely not a zip archive"),
    );
    expect(corruptRes.status).toBe(400);
    const corruptErr = (await corruptRes.json()) as ApiError;
    expect(corruptErr.error.code).toBe("VALIDATION_ERROR");

    // 2. Valid zip without manifest.json
    const missingManifestZip = zipSync({
      "hello.txt": new TextEncoder().encode("hello"),
    });
    const missingRes = await importBackupZipRaw(target.app, missingManifestZip);
    expect(missingRes.status).toBe(400);
    const missingErr = (await missingRes.json()) as ApiError;
    expect(missingErr.error.code).toBe("VALIDATION_ERROR");

    // 3. Valid zip with invalid manifest.json
    const invalidManifestZip = zipSync({
      "manifest.json": new TextEncoder().encode(JSON.stringify({ formatVersion: 999 })),
    });
    const invalidRes = await importBackupZipRaw(target.app, invalidManifestZip);
    expect(invalidRes.status).toBe(400);
    const invalidErr = (await invalidRes.json()) as ApiError;
    expect(invalidErr.error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces ARTI_API_KEY authentication on /v1/backup/export and /v1/backup/import", async () => {
    const authed = await createTestHarness({
      artiApiKey: "super-secret-backup-key",
    });

    try {
      // Unauthenticated export -> 401
      const unauthExport = await authed.app.request(
        new Request("http://localhost/v1/backup/export", { method: "GET" }),
      );
      expect(unauthExport.status).toBe(401);

      // Unauthenticated import -> 401
      const unauthImport = await authed.app.request(
        new Request("http://localhost/v1/backup/import", {
          method: "POST",
          headers: { "Content-Type": "application/zip" },
          body: new Uint8Array([1, 2, 3]),
        }),
      );
      expect(unauthImport.status).toBe(401);

      // Authenticated export -> 200
      const { zipBytes } = await exportBackupZip(authed.app, "", {
        Authorization: "Bearer super-secret-backup-key",
      });

      // Authenticated import -> 200
      const authImport = await importBackupZipRaw(authed.app, zipBytes, "skip", {
        Authorization: "Bearer super-secret-backup-key",
      });
      expect(authImport.status).toBe(200);
    } finally {
      await authed.dbClient.close();
      await rm(authed.storageDir, { recursive: true, force: true });
    }
  });

  it("exports and imports board card attachments with blob deduplication, event ID remapping, and idempotent merge", async () => {
    const boardRes = await source.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Evidence Board" },
      }),
    );
    expect(boardRes.status).toBe(201);
    const board = (await boardRes.json()) as BoardSummary;

    const card1 = (await (
      await source.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title: "Verify UI screenshot", column: "in_review" },
        }),
      )
    ).json()) as BoardCard;

    const card2 = (await (
      await source.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title: "Verify API trace", column: "in_review" },
        }),
      )
    ).json()) as BoardCard;

    // Upload identical PNG to both cards (shared blob), plus distinct text, markdown, and JSON attachments
    const png1 = await uploadCardAttachment(
      source.app,
      board.id,
      card1.id,
      "before.png",
      VALID_PNG_BYTES,
      "image/png",
    );
    const png2 = await uploadCardAttachment(
      source.app,
      board.id,
      card2.id,
      "after.png",
      VALID_PNG_BYTES,
      "image/png",
    );
    expect(png1.sha256).toBe(png2.sha256);

    const mdBytes = new TextEncoder().encode("# Runbook\nAll checks passed.\n");
    const mdAtt = await uploadCardAttachment(
      source.app,
      board.id,
      card1.id,
      "notes.md",
      mdBytes,
      "text/markdown",
    );

    const jsonBytes = new TextEncoder().encode(JSON.stringify({ status: "ok", latencyMs: 42 }));
    const jsonAtt = await uploadCardAttachment(
      source.app,
      board.id,
      card2.id,
      "metrics.json",
      jsonBytes,
      "application/json",
    );

    const txtBytes = new TextEncoder().encode("temporary log line\n");
    const deletedAtt = await uploadCardAttachment(
      source.app,
      board.id,
      card1.id,
      "temp.txt",
      txtBytes,
      "text/plain",
    );
    const delRes = await source.app.request(
      new Request(
        `http://localhost/v1/boards/${board.id}/cards/${card1.id}/attachments/${deletedAtt.id}`,
        { method: "DELETE" },
      ),
    );
    expect(delRes.status).toBe(204);

    // Export source workspace (active attachments only by default)
    const { zipBytes, manifest } = await exportBackupZip(source.app, "?versions=latest");
    expect(manifest.stats.attachmentCount).toBe(4);

    // Verify ZIP blobs/ directory deduplicates the shared PNG blob
    const zipEntries = unzipSync(zipBytes);
    const blobEntryKeys = Object.keys(zipEntries).filter((k) => k.startsWith("blobs/"));
    expect(blobEntryKeys).toHaveLength(3); // 1 shared PNG + 1 markdown + 1 JSON
    expect(zipEntries[`blobs/${png1.sha256}`]).toEqual(VALID_PNG_BYTES);
    expect(zipEntries[`blobs/${mdAtt.sha256}`]).toEqual(mdBytes);
    expect(zipEntries[`blobs/${jsonAtt.sha256}`]).toEqual(jsonBytes);

    // Import into fresh target workspace
    const importRes = await importBackupZipRaw(target.app, zipBytes, "skip");
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as BackupImportResponse;

    expect(importBody.summary.attachmentsRestored).toBe(4);
    const newBoardId = importBody.idMaps.boards[board.id] ?? "";
    const newCard1Id = importBody.idMaps.cards[card1.id] ?? "";
    const newCard2Id = importBody.idMaps.cards[card2.id] ?? "";
    const attachmentMap = importBody.idMaps.attachments ?? {};
    const newPng1Id = attachmentMap[png1.id] ?? "";
    const newPng2Id = attachmentMap[png2.id] ?? "";
    const newMdId = attachmentMap[mdAtt.id] ?? "";
    const newJsonId = attachmentMap[jsonAtt.id] ?? "";

    expect(newPng1Id).toMatch(/^att_/);
    expect(newPng1Id).not.toBe(png1.id);
    expect(newPng2Id).toMatch(/^att_/);
    expect(newPng2Id).not.toBe(newPng1Id);

    // Verify card attachmentCount & attachment metadata + downloadable bytes
    const card1Detail = (await (
      await target.app.request(jsonRequest(`/v1/boards/${newBoardId}/cards/${newCard1Id}`))
    ).json()) as BoardCardDetailResponse;
    expect(card1Detail.card.attachmentCount).toBe(2);

    // Verify attachment_added events have remapped IDs and attachment_removed event is preserved
    const addedEvents = card1Detail.events.filter((e) => e.kind === "attachment_added");
    const removedEvents = card1Detail.events.filter((e) => e.kind === "attachment_removed");
    expect(addedEvents.some((e) => e.body?.includes(`id=${newPng1Id}`))).toBe(true);
    expect(addedEvents.some((e) => e.body?.includes(`id=${newMdId}`))).toBe(true);
    expect(removedEvents).toHaveLength(1);

    const card1Attachments = (await (
      await target.app.request(
        jsonRequest(`/v1/boards/${newBoardId}/cards/${newCard1Id}/attachments`),
      )
    ).json()) as ListBoardCardAttachmentsResponse;
    expect(card1Attachments.total).toBe(2);
    expect(card1Attachments.attachments.map((a) => a.filename)).toEqual(["before.png", "notes.md"]);
    expect(card1Attachments.attachments[0]?.detectedMimeType).toBe("image/png");
    expect(card1Attachments.attachments[0]?.sha256).toBe(png1.sha256);

    const card2Attachments = (await (
      await target.app.request(
        jsonRequest(`/v1/boards/${newBoardId}/cards/${newCard2Id}/attachments`),
      )
    ).json()) as ListBoardCardAttachmentsResponse;
    expect(card2Attachments.total).toBe(2);
    expect(card2Attachments.attachments.map((a) => a.filename)).toEqual([
      "after.png",
      "metrics.json",
    ]);

    // Download bytes and verify exact match
    const dlPng1 = await target.app.request(
      new Request(
        `http://localhost/v1/boards/${newBoardId}/cards/${newCard1Id}/attachments/${newPng1Id}/download`,
      ),
    );
    expect(dlPng1.status).toBe(200);
    expect(new Uint8Array(await dlPng1.arrayBuffer())).toEqual(VALID_PNG_BYTES);

    const dlJson = await target.app.request(
      new Request(
        `http://localhost/v1/boards/${newBoardId}/cards/${newCard2Id}/attachments/${newJsonId}/download`,
      ),
    );
    expect(dlJson.status).toBe(200);
    expect(new Uint8Array(await dlJson.arrayBuffer())).toEqual(jsonBytes);

    // Re-import / merge idempotently into target workspace
    const remergeRes = await importBackupZipRaw(target.app, zipBytes, "merge");
    expect(remergeRes.status).toBe(200);
    const remergeBody = (await remergeRes.json()) as BackupImportResponse;
    expect(remergeBody.summary.attachmentsRestored).toBe(0);
    expect(remergeBody.summary.eventsCreated).toBe(0);
    expect(remergeBody.summary.cardsCreated).toBe(0);

    const afterMergeAtts = (await (
      await target.app.request(
        jsonRequest(`/v1/boards/${newBoardId}/cards/${newCard1Id}/attachments`),
      )
    ).json()) as ListBoardCardAttachmentsResponse;
    expect(afterMergeAtts.total).toBe(2);
  });

  it("imports legacy ZIP backups without card attachments field unchanged", async () => {
    await seedRichSourceWorkspace();
    const { zipBytes, manifest } = await exportBackupZip(source.app, "?versions=latest");

    // Simulate legacy manifest: strip `attachments` from every card and `attachmentCount` from stats
    const legacyManifest = JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;
    const legacyStats = legacyManifest.stats as Record<string, unknown>;
    delete legacyStats.attachmentCount;
    for (const b of legacyManifest.boards as Array<{ cards: Array<Record<string, unknown>> }>) {
      for (const c of b.cards) {
        delete c.attachments;
      }
    }

    const entries = unzipSync(zipBytes);
    entries["manifest.json"] = new TextEncoder().encode(JSON.stringify(legacyManifest, null, 2));
    const legacyZip = zipSync(entries, { level: 6 });

    const importRes = await importBackupZipRaw(target.app, legacyZip, "skip");
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as BackupImportResponse;
    expect(importBody.summary.boardsCreated).toBe(1);
    expect(importBody.summary.cardsCreated).toBe(3);
    expect(importBody.summary.attachmentsRestored).toBe(0);
  });

  it("atomically rejects corrupt or malicious attachment archives without modifying existing target workspace data", async () => {
    // Pre-seed target workspace with an existing board so we can assert it stays untouched
    const existingTargetBoardRes = await target.app.request(
      jsonRequest("/v1/boards", {
        method: "POST",
        body: { title: "Existing Target Board" },
      }),
    );
    expect(existingTargetBoardRes.status).toBe(201);

    // Seed source workspace with a valid card + PNG attachment
    const sourceBoard = (await (
      await source.app.request(
        jsonRequest("/v1/boards", {
          method: "POST",
          body: { title: "Incoming Malicious Test Board" },
        }),
      )
    ).json()) as BoardSummary;
    const sourceCard = (await (
      await source.app.request(
        jsonRequest(`/v1/boards/${sourceBoard.id}/cards`, {
          method: "POST",
          body: { title: "Evidence card" },
        }),
      )
    ).json()) as BoardCard;
    const sourceAtt = await uploadCardAttachment(
      source.app,
      sourceBoard.id,
      sourceCard.id,
      "shot.png",
      VALID_PNG_BYTES,
      "image/png",
    );

    const { zipBytes, manifest } = await exportBackupZip(source.app, "?versions=latest");

    // 1. Mismatched blob SHA-256 (flip a byte in blobs/<sha256> while preserving byte length)
    const tamperedEntries = unzipSync(zipBytes);
    const tamperedPng = new Uint8Array(VALID_PNG_BYTES);
    tamperedPng[tamperedPng.length - 1] = (tamperedPng[tamperedPng.length - 1] ?? 0) ^ 0xff;
    tamperedEntries[`blobs/${sourceAtt.sha256}`] = tamperedPng;
    const tamperedRes = await importBackupZipRaw(target.app, zipSync(tamperedEntries), "skip");
    expect(tamperedRes.status).toBe(400);
    expect(((await tamperedRes.json()) as ApiError).error.code).toBe("VALIDATION_ERROR");

    // 2. Missing blob entry
    const missingBlobEntries = unzipSync(zipBytes);
    delete missingBlobEntries[`blobs/${sourceAtt.sha256}`];
    const missingBlobRes = await importBackupZipRaw(
      target.app,
      zipSync(missingBlobEntries),
      "skip",
    );
    expect(missingBlobRes.status).toBe(400);
    expect(((await missingBlobRes.json()) as ApiError).error.code).toBe("VALIDATION_ERROR");

    // 3. Spoofed MIME / HTML payload claiming to be text/plain with matching sha256
    const htmlBytes = new TextEncoder().encode(
      "<!doctype html><html><script>alert(1)</script></html>",
    );
    const htmlSha = sha256Hex(htmlBytes);
    const spoofedManifest = structuredClone(manifest);
    const spoofedCard = spoofedManifest.boards[0]?.cards[0];
    if (spoofedCard === undefined) {
      throw new Error("Expected card in manifest");
    }
    spoofedCard.attachments = [
      {
        id: createAttachmentId(),
        filename: "notes.txt",
        detectedMimeType: "text/plain",
        sizeBytes: htmlBytes.byteLength,
        blobSha256: htmlSha,
        createdBy: "attacker",
        createdAt: "2026-12-30T04:00:00.000Z",
        deletedAt: null,
      },
    ];
    const spoofedEntries = unzipSync(zipBytes);
    spoofedEntries["manifest.json"] = new TextEncoder().encode(JSON.stringify(spoofedManifest));
    spoofedEntries[`blobs/${htmlSha}`] = htmlBytes;
    const spoofedRes = await importBackupZipRaw(target.app, zipSync(spoofedEntries), "skip");
    expect(spoofedRes.status).toBe(415);

    // 4. Bad filename with path traversal ("../escape.png")
    const badNameManifest = structuredClone(manifest);
    const badNameAtt = badNameManifest.boards[0]?.cards[0]?.attachments[0];
    if (badNameAtt === undefined) {
      throw new Error("Expected attachment in manifest");
    }
    badNameAtt.filename = "../escape.png";
    const badNameEntries = unzipSync(zipBytes);
    badNameEntries["manifest.json"] = new TextEncoder().encode(JSON.stringify(badNameManifest));
    const badNameRes = await importBackupZipRaw(target.app, zipSync(badNameEntries), "skip");
    expect(badNameRes.status).toBe(400);
    expect(((await badNameRes.json()) as ApiError).error.code).toBe("VALIDATION_ERROR");

    // 5. Oversized payload (sizeBytes > MAX_BOARD_ATTACHMENT_BYTES)
    const oversizedManifest = structuredClone(manifest);
    const oversizedAtt = oversizedManifest.boards[0]?.cards[0]?.attachments[0];
    if (oversizedAtt === undefined) {
      throw new Error("Expected attachment in manifest");
    }
    oversizedAtt.sizeBytes = MAX_BOARD_ATTACHMENT_BYTES + 1;
    const oversizedEntries = unzipSync(zipBytes);
    oversizedEntries["manifest.json"] = new TextEncoder().encode(JSON.stringify(oversizedManifest));
    const oversizedRes = await importBackupZipRaw(target.app, zipSync(oversizedEntries), "skip");
    expect(oversizedRes.status).toBe(400);
    expect(((await oversizedRes.json()) as ApiError).error.code).toBe("VALIDATION_ERROR");

    // Verify target workspace was completely untouched by all 5 failed imports
    const targetBoards = (await (
      await target.app.request(jsonRequest("/v1/boards"))
    ).json()) as ListBoardsResponse;
    expect(targetBoards.items).toHaveLength(1);
    expect(targetBoards.items[0]?.title).toBe("Existing Target Board");
  });

  it("preserves shared blobs across artifacts and attachments when one attachment is deleted", async () => {
    const sharedMarkdown =
      "# Shared Verification Artifact\nIdentical bytes in artifact and cards.\n";
    const sharedBytes = new TextEncoder().encode(sharedMarkdown);

    // Create artifact with the shared content
    const artifact = await createArtifact(source.app, {
      title: "Shared Spec",
      mimeType: "text/markdown",
      content: sharedMarkdown,
    });

    // Create board with two cards, both attaching the exact same bytes
    const board = (await (
      await source.app.request(
        jsonRequest("/v1/boards", {
          method: "POST",
          body: { title: "Shared Blob Board" },
        }),
      )
    ).json()) as BoardSummary;

    const card1 = (await (
      await source.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title: "Card A" },
        }),
      )
    ).json()) as BoardCard;

    const card2 = (await (
      await source.app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, {
          method: "POST",
          body: { title: "Card B" },
        }),
      )
    ).json()) as BoardCard;

    const att1 = await uploadCardAttachment(
      source.app,
      board.id,
      card1.id,
      "spec-copy-a.md",
      sharedBytes,
      "text/markdown",
    );
    const att2 = await uploadCardAttachment(
      source.app,
      board.id,
      card2.id,
      "spec-copy-b.md",
      sharedBytes,
      "text/markdown",
    );
    expect(att1.sha256).toBe(att2.sha256);

    // Export and import into target workspace
    const { zipBytes } = await exportBackupZip(source.app, "?versions=latest");
    const importRes = await importBackupZipRaw(target.app, zipBytes, "skip");
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as BackupImportResponse;

    const targetArtifactId = importBody.idMaps.artifacts[artifact.artifact.id] ?? "";
    const targetBoardId = importBody.idMaps.boards[board.id] ?? "";
    const targetCard1Id = importBody.idMaps.cards[card1.id] ?? "";
    const targetCard2Id = importBody.idMaps.cards[card2.id] ?? "";
    const targetAttMap = importBody.idMaps.attachments ?? {};
    const targetAtt1Id = targetAttMap[att1.id] ?? "";
    const targetAtt2Id = targetAttMap[att2.id] ?? "";

    // Delete Card A's attachment in target workspace
    const delRes = await target.app.request(
      new Request(
        `http://localhost/v1/boards/${targetBoardId}/cards/${targetCard1Id}/attachments/${targetAtt1Id}`,
        { method: "DELETE" },
      ),
    );
    expect(delRes.status).toBe(204);

    // Card A's deleted attachment is 404
    const dlDeleted = await target.app.request(
      new Request(
        `http://localhost/v1/boards/${targetBoardId}/cards/${targetCard1Id}/attachments/${targetAtt1Id}/download`,
      ),
    );
    expect(dlDeleted.status).toBe(404);

    // Card B's attachment sharing the same blob still downloads intact
    const dlSurvivingAtt = await target.app.request(
      new Request(
        `http://localhost/v1/boards/${targetBoardId}/cards/${targetCard2Id}/attachments/${targetAtt2Id}/download`,
      ),
    );
    expect(dlSurvivingAtt.status).toBe(200);
    expect(await dlSurvivingAtt.text()).toBe(sharedMarkdown);

    // Artifact sharing the same blob still serves intact
    const dlArtifact = await target.app.request(
      new Request(`http://localhost/v1/artifacts/${targetArtifactId}/versions/1/files/README.md`),
    );
    expect(dlArtifact.status).toBe(200);
    expect(await dlArtifact.text()).toBe(sharedMarkdown);
  });
});
