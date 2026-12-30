import { describe, expect, it } from "vitest";
import {
  BACKUP_CONFLICT_POLICIES,
  BACKUP_FORMAT_VERSION,
  BACKUP_VERSION_MODES,
  backupBoardCardAttachmentEntrySchema,
  backupConflictPolicySchema,
  backupExportQuerySchema,
  backupImportJsonRequestSchema,
  backupImportQuerySchema,
  backupImportResponseSchema,
  backupManifestSchema,
  createArtifactId,
  createAttachmentId,
  createBoardCardEventId,
  createBoardCardId,
  createBoardId,
  createFolderId,
  createVersionId,
  createWorkspaceId,
  MCP_TOOL_ANNOTATIONS,
  MCP_TOOL_NAMES,
  sha256Hex,
} from "./index.js";

describe("@arti/shared backup schemas and MCP tool metadata", () => {
  it("registers export_workspace_backup and import_workspace_backup in MCP_TOOL_NAMES and annotations", () => {
    expect(MCP_TOOL_NAMES).toContain("export_workspace_backup");
    expect(MCP_TOOL_NAMES).toContain("import_workspace_backup");

    expect(MCP_TOOL_ANNOTATIONS.export_workspace_backup).toMatchObject({
      title: "Export Workspace Backup",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });

    expect(MCP_TOOL_ANNOTATIONS.import_workspace_backup).toMatchObject({
      title: "Import Workspace Backup",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it("validates conflict policies including skip, create_copy, and merge", () => {
    expect(BACKUP_CONFLICT_POLICIES).toEqual(["skip", "create_copy", "merge"]);
    for (const policy of BACKUP_CONFLICT_POLICIES) {
      expect(backupConflictPolicySchema.parse(policy)).toBe(policy);
    }
    expect(backupConflictPolicySchema.safeParse("overwrite").success).toBe(false);
  });

  it("parses export and import query defaults and transforms", () => {
    expect(BACKUP_VERSION_MODES).toEqual(["latest", "all"]);
    expect(backupExportQuerySchema.parse({})).toEqual({
      versions: "latest",
      includeDeleted: false,
    });
    expect(backupExportQuerySchema.parse({ versions: "all", includeDeleted: "true" })).toEqual({
      versions: "all",
      includeDeleted: true,
    });
    expect(backupImportQuerySchema.parse({})).toEqual({ conflictPolicy: "skip" });
    expect(backupImportQuerySchema.parse({ conflictPolicy: "merge" })).toEqual({
      conflictPolicy: "merge",
    });
    expect(
      backupImportJsonRequestSchema.parse({
        archiveBase64: "UEsDBAoAAAAAA",
        conflictPolicy: "create_copy",
      }),
    ).toEqual({
      archiveBase64: "UEsDBAoAAAAAA",
      conflictPolicy: "create_copy",
    });
  });

  it("validates a complete backup manifest and import response", () => {
    const now = "2026-12-29T22:00:00.000Z";
    const workspaceId = createWorkspaceId();
    const folderId = createFolderId();
    const artifactId = createArtifactId();
    const versionId = createVersionId();
    const boardId = createBoardId();
    const cardId = createBoardCardId();
    const eventId = createBoardCardEventId();
    const hash = sha256Hex("hello world");

    const manifest = backupManifestSchema.parse({
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: now,
      versionMode: "all",
      workspace: {
        id: workspaceId,
        name: "My Workspace",
        slug: "my-workspace",
      },
      stats: {
        folderCount: 1,
        artifactCount: 1,
        versionCount: 1,
        fileCount: 1,
        boardCount: 1,
        cardCount: 1,
        eventCount: 1,
      },
      folders: [
        {
          id: folderId,
          parentId: null,
          name: "Specs",
          slug: "specs",
          visibility: "private",
          createdAt: now,
          updatedAt: now,
        },
      ],
      artifacts: [
        {
          id: artifactId,
          folderId,
          title: "App Spec",
          description: "Spec doc",
          mimeType: "text/markdown",
          entrypoint: "README.md",
          visibility: "private",
          tags: ["spec"],
          latestVersionNumber: 1,
          latestVersionId: versionId,
          publishedVersionId: null,
          slug: null,
          forkedFromArtifactId: null,
          forkedFromVersionId: null,
          createdAt: now,
          updatedAt: now,
          versions: [
            {
              id: versionId,
              versionNumber: 1,
              parentVersionId: null,
              treeHash: hash,
              changeSummary: "Initial",
              totalBytes: 11,
              fileCount: 1,
              createdBy: "local_owner",
              createdAt: now,
              files: [
                {
                  path: "README.md",
                  archivePath: `artifacts/${artifactId}/v1/README.md`,
                  sizeBytes: 11,
                  mimeType: "text/markdown",
                  sha256: hash,
                },
              ],
            },
          ],
        },
      ],
      boards: [
        {
          id: boardId,
          folderId,
          title: "Roadmap",
          description: "Main board",
          specArtifactId: artifactId,
          visibility: "private",
          slug: null,
          createdAt: now,
          updatedAt: now,
          cards: [
            {
              id: cardId,
              column: "ready",
              position: 0,
              title: "Ship backup",
              description: "Implement backup & restore",
              priority: "p1",
              tags: ["backend"],
              claimedBy: null,
              claimedAt: null,
              leaseExpiresAt: null,
              agentStatus: "idle",
              progressNote: null,
              inputRequest: null,
              linkedArtifactIds: [artifactId],
              externalLinks: [{ label: "Docs", url: "https://arti.oudapp.io" }],
              specPhaseId: "phase-1",
              blocked: false,
              blockedReason: null,
              blockedByCardIds: [],
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
              events: [
                {
                  id: eventId,
                  actorType: "human",
                  actorName: "local_owner",
                  kind: "comment",
                  body: "Created",
                  createdAt: now,
                },
              ],
            },
          ],
        },
      ],
    });

    expect(manifest.formatVersion).toBe(1);
    expect(manifest.boards[0]?.cards[0]?.events).toHaveLength(1);
    // Legacy manifest without attachments defaults to []
    expect(manifest.boards[0]?.cards[0]?.attachments).toEqual([]);
    expect(manifest.stats.attachmentCount).toBeUndefined();

    const importResp = backupImportResponseSchema.parse({
      conflictPolicy: "merge",
      sourceWorkspace: manifest.workspace,
      summary: {
        foldersCreated: 0,
        foldersSkipped: 0,
        foldersMerged: 1,
        artifactsCreated: 0,
        artifactsSkipped: 0,
        artifactsMerged: 1,
        versionsCreated: 1,
        filesRestored: 1,
        boardsCreated: 0,
        boardsSkipped: 0,
        boardsMerged: 1,
        cardsCreated: 0,
        cardsMerged: 1,
        eventsCreated: 1,
      },
      idMaps: {
        folders: { [folderId]: createFolderId() },
        artifacts: { [artifactId]: createArtifactId() },
        versions: { [versionId]: createVersionId() },
        boards: { [boardId]: createBoardId() },
        cards: { [cardId]: createBoardCardId() },
      },
      warnings: [],
    });

    expect(importResp.conflictPolicy).toBe("merge");
    expect(importResp.summary.foldersMerged).toBe(1);
  });

  it("validates backup manifests with card attachments and rejects invalid attachment entries", () => {
    const now = "2026-12-30T04:00:00.000Z";
    const workspaceId = createWorkspaceId();
    const boardId = createBoardId();
    const cardId = createBoardCardId();
    const attachmentId = createAttachmentId();
    const eventId = createBoardCardEventId();
    const blobSha = sha256Hex("fake png bytes");

    const manifest = backupManifestSchema.parse({
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: now,
      versionMode: "latest",
      workspace: {
        id: workspaceId,
        name: "Evidence Workspace",
        slug: "evidence-workspace",
      },
      stats: {
        folderCount: 0,
        artifactCount: 0,
        versionCount: 0,
        fileCount: 0,
        boardCount: 1,
        cardCount: 1,
        eventCount: 1,
        attachmentCount: 1,
      },
      folders: [],
      artifacts: [],
      boards: [
        {
          id: boardId,
          folderId: null,
          title: "QA Board",
          description: null,
          specArtifactId: null,
          visibility: "private",
          slug: null,
          createdAt: now,
          updatedAt: now,
          cards: [
            {
              id: cardId,
              column: "in_review",
              position: 0,
              title: "Verify checkout screenshot",
              description: null,
              priority: "p1",
              tags: ["qa"],
              claimedBy: null,
              claimedAt: null,
              leaseExpiresAt: null,
              agentStatus: "idle",
              progressNote: null,
              inputRequest: null,
              linkedArtifactIds: [],
              externalLinks: [],
              specPhaseId: null,
              blocked: false,
              blockedReason: null,
              blockedByCardIds: [],
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
              events: [
                {
                  id: eventId,
                  actorType: "human",
                  actorName: "local_owner",
                  kind: "attachment_added",
                  body: `Added attachment "checkout.png" (image/png, 14 bytes, id=${attachmentId})`,
                  createdAt: now,
                },
              ],
              attachments: [
                {
                  id: attachmentId,
                  filename: "checkout.png",
                  detectedMimeType: "image/png",
                  sizeBytes: 14,
                  blobSha256: blobSha,
                  createdBy: "local_owner",
                  createdAt: now,
                  deletedAt: null,
                },
              ],
            },
          ],
        },
      ],
    });

    expect(manifest.stats.attachmentCount).toBe(1);
    expect(manifest.boards[0]?.cards[0]?.attachments).toHaveLength(1);
    expect(manifest.boards[0]?.cards[0]?.attachments[0]?.id).toBe(attachmentId);
    expect(manifest.boards[0]?.cards[0]?.attachments[0]?.blobSha256).toBe(blobSha);

    // Disallowed MIME type is rejected by schema
    expect(
      backupBoardCardAttachmentEntrySchema.safeParse({
        id: attachmentId,
        filename: "evil.html",
        detectedMimeType: "text/html",
        sizeBytes: 25,
        blobSha256: blobSha,
        createdBy: "local_owner",
        createdAt: now,
      }).success,
    ).toBe(false);

    // Invalid attachment ID prefix is rejected
    expect(
      backupBoardCardAttachmentEntrySchema.safeParse({
        id: "not_an_attachment_id",
        filename: "notes.txt",
        detectedMimeType: "text/plain",
        sizeBytes: 10,
        blobSha256: blobSha,
        createdBy: "local_owner",
        createdAt: now,
      }).success,
    ).toBe(false);

    // Import response accepts optional attachmentsRestored and idMaps.attachments
    const newAttachmentId = createAttachmentId();
    const importResp = backupImportResponseSchema.parse({
      conflictPolicy: "skip",
      sourceWorkspace: manifest.workspace,
      summary: {
        foldersCreated: 0,
        foldersSkipped: 0,
        foldersMerged: 0,
        artifactsCreated: 0,
        artifactsSkipped: 0,
        artifactsMerged: 0,
        versionsCreated: 0,
        filesRestored: 0,
        boardsCreated: 1,
        boardsSkipped: 0,
        boardsMerged: 0,
        cardsCreated: 1,
        cardsMerged: 0,
        eventsCreated: 1,
        attachmentsRestored: 1,
      },
      idMaps: {
        folders: {},
        artifacts: {},
        versions: {},
        boards: { [boardId]: createBoardId() },
        cards: { [cardId]: createBoardCardId() },
        attachments: { [attachmentId]: newAttachmentId },
      },
      warnings: [],
    });

    expect(importResp.summary.attachmentsRestored).toBe(1);
    expect(importResp.idMaps.attachments?.[attachmentId]).toBe(newAttachmentId);
  });
});
