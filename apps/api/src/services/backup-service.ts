import {
  type ArtiDb,
  type ArtifactFileRow,
  type ArtifactRow,
  type ArtifactVersionRow,
  artifactFiles,
  artifacts,
  artifactVersions,
  type BoardCardApprovalRow,
  type BoardCardAttachmentRow,
  type BoardCardEventRow,
  type BoardCardRow,
  type BoardRow,
  blobs,
  boardCardApprovals,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
  type FolderRow,
  folders,
  workspaces,
} from "@arti/db";
import {
  type ArtifactMimeType,
  BACKUP_FORMAT_VERSION,
  type BackupArtifactEntry,
  type BackupArtifactFileEntry,
  type BackupArtifactVersionEntry,
  type BackupBoardCardAttachmentEntry,
  type BackupBoardCardEntry,
  type BackupBoardCardEventEntry,
  type BackupBoardEntry,
  type BackupConflictPolicy,
  type BackupFolderEntry,
  type BackupImportResponse,
  type BackupManifest,
  type BackupVersionMode,
  backupImportResponseSchema,
  backupManifestSchema,
  type CardExternalLink,
  computeVersionTreeHash,
  createArtifactId,
  createAttachmentId,
  createBoardCardApprovalId,
  createBoardCardEventId,
  createBoardCardId,
  createBoardId,
  createFolderId,
  createVersionId,
  isArtifactAssetMimeType,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
} from "@arti/shared";
import { computeSha256Hex, type StorageAdapter, StorageIntegrityError } from "@arti/storage";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { unzipSync, type Zippable, zipSync } from "fflate";
import { internalError, notFound, validationError } from "../errors.js";
import {
  detectAndValidateAttachmentMimeType,
  sanitizeAttachmentFilename,
} from "./board-attachment-validation.js";
import { insertArtifactFileRows, insertBlobRows } from "./file-rows.js";

export interface BackupServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
}

export interface ExportWorkspaceBackupOptions {
  readonly versionMode?: BackupVersionMode | undefined;
  readonly includeDeleted?: boolean | undefined;
}

export interface ExportWorkspaceBackupResult {
  readonly zipBytes: Uint8Array;
  readonly filename: string;
  readonly manifest: BackupManifest;
}

export interface ImportWorkspaceBackupOptions {
  readonly conflictPolicy?: BackupConflictPolicy | undefined;
}

interface PreparedBlobEntry {
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

interface ValidatedAttachmentEntry {
  readonly sanitizedFilename: string;
  readonly detectedMimeType: BackupBoardCardAttachmentEntry["detectedMimeType"];
  readonly sha256: string;
  readonly sizeBytes: number;
}

function toTimestampMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

function sortFoldersTopologically<
  T extends { id: string; parentId: string | null; createdAt: Date | string; name: string },
>(items: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) {
    byId.set(item.id, item);
  }

  const compare = (a: T, b: T): number => {
    const timeDiff = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) {
      return nameDiff;
    }
    return a.id.localeCompare(b.id);
  };

  const childrenByParent = new Map<string | null, T[]>();
  for (const item of items) {
    const effectiveParentId =
      item.parentId !== null && byId.has(item.parentId) ? item.parentId : null;
    const list = childrenByParent.get(effectiveParentId);
    if (list !== undefined) {
      list.push(item);
    } else {
      childrenByParent.set(effectiveParentId, [item]);
    }
  }

  for (const list of childrenByParent.values()) {
    list.sort(compare);
  }

  const ordered: T[] = [];
  const visited = new Set<string>();
  const queue: T[] = [...(childrenByParent.get(null) ?? [])];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || visited.has(current.id)) {
      continue;
    }
    visited.add(current.id);
    ordered.push(current);
    const children = childrenByParent.get(current.id);
    if (children !== undefined) {
      for (const child of children) {
        if (!visited.has(child.id)) {
          queue.push(child);
        }
      }
    }
  }

  if (ordered.length < items.length) {
    const remaining = items.filter((item) => !visited.has(item.id)).sort(compare);
    ordered.push(...remaining);
  }

  return ordered;
}

function assertSafeArchivePath(archivePath: string): void {
  if (
    archivePath.length === 0 ||
    archivePath.startsWith("/") ||
    archivePath.includes("\\") ||
    archivePath.includes("\0")
  ) {
    throw validationError(`Invalid archive path: "${archivePath}"`);
  }
  const segments = archivePath.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw validationError(`Invalid archive path traversal: "${archivePath}"`);
  }
}

function makeUniqueImportedName(
  baseName: string,
  existingNames: ReadonlySet<string>,
  maxLength: number,
): string {
  const buildCandidate = (suffix: string): string => {
    const maxBaseLen = Math.max(1, maxLength - suffix.length);
    const trimmedBase = baseName.length > maxBaseLen ? baseName.slice(0, maxBaseLen) : baseName;
    return `${trimmedBase}${suffix}`;
  };

  const first = buildCandidate(" (imported)");
  if (!existingNames.has(first)) {
    return first;
  }

  let counter = 2;
  while (true) {
    const candidate = buildCandidate(` (imported ${counter})`);
    if (!existingNames.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }
}

function mergeUniqueStrings(existing: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set(existing);
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item)) {
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

function mergeExternalLinks(
  existing: readonly CardExternalLink[],
  incoming: readonly CardExternalLink[],
): CardExternalLink[] {
  const seen = new Set(existing.map((link) => link.url));
  const merged = [...existing];
  for (const link of incoming) {
    if (!seen.has(link.url)) {
      seen.add(link.url);
      merged.push(link);
    }
  }
  return merged;
}

function folderConflictKey(parentId: string | null, name: string): string {
  return `${parentId ?? ""}::${name}`;
}

function artifactConflictKey(folderId: string | null, title: string, mimeType: string): string {
  return `${folderId ?? ""}::${title}::${mimeType}`;
}

function boardConflictKey(folderId: string | null, title: string): string {
  return `${folderId ?? ""}::${title}`;
}

function eventDedupeKey(
  kind: string,
  actorName: string,
  body: string | null,
  createdAtIso: string,
): string {
  return `${kind}\0${actorName}\0${body ?? ""}\0${createdAtIso}`;
}

function attachmentDedupeKey(
  filename: string,
  blobSha256: string,
  createdAtIso: string,
  deletedAtIso: string | null,
): string {
  return `${filename}\0${blobSha256}\0${createdAtIso}\0${deletedAtIso ?? ""}`;
}

function remapAttachmentEventBody(
  kind: string,
  body: string,
  attachmentIdMap: ReadonlyMap<string, string>,
): string {
  if (kind !== "attachment_added" && kind !== "attachment_removed") {
    return body;
  }
  return body.replace(
    /\bid=(att_[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26})\b/g,
    (match, oldId: string) => {
      const mapped = attachmentIdMap.get(oldId);
      return mapped !== undefined ? `id=${mapped}` : match;
    },
  );
}

export class BackupService {
  private readonly db: ArtiDb;
  private readonly storage: StorageAdapter;

  constructor(deps: BackupServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
  }

  async exportWorkspaceBackup(
    workspaceId: string,
    options?: ExportWorkspaceBackupOptions,
  ): Promise<ExportWorkspaceBackupResult> {
    const versionMode: BackupVersionMode = options?.versionMode ?? "latest";
    const includeDeleted = options?.includeDeleted === true;

    const [workspace] = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);

    if (workspace === undefined) {
      throw notFound(`Workspace "${workspaceId}" not found`);
    }

    // 1. Folders in topological order (parents before children)
    const rawFolders = await this.db
      .select()
      .from(folders)
      .where(eq(folders.workspaceId, workspaceId));

    const sortedFolders = sortFoldersTopologically(rawFolders);
    const manifestFolders: BackupFolderEntry[] = sortedFolders.map((folder) => ({
      id: folder.id,
      parentId: folder.parentId ?? null,
      name: folder.name,
      slug: folder.slug ?? null,
      visibility: folder.visibility,
      createdAt: folder.createdAt.toISOString(),
      updatedAt: folder.updatedAt.toISOString(),
    }));

    // 2. Artifacts, versions, and VFS files
    const artifactRows = await this.db
      .select()
      .from(artifacts)
      .where(
        includeDeleted
          ? eq(artifacts.workspaceId, workspaceId)
          : and(eq(artifacts.workspaceId, workspaceId), isNull(artifacts.deletedAt)),
      )
      .orderBy(asc(artifacts.createdAt), asc(artifacts.id));

    const artifactIds = artifactRows.map((row) => row.id);
    const allVersionRows: ArtifactVersionRow[] =
      artifactIds.length > 0
        ? await this.db
            .select()
            .from(artifactVersions)
            .where(inArray(artifactVersions.artifactId, artifactIds))
            .orderBy(asc(artifactVersions.versionNumber), asc(artifactVersions.id))
        : [];

    const versionsByArtifactId = new Map<string, ArtifactVersionRow[]>();
    for (const version of allVersionRows) {
      const list = versionsByArtifactId.get(version.artifactId);
      if (list !== undefined) {
        list.push(version);
      } else {
        versionsByArtifactId.set(version.artifactId, [version]);
      }
    }

    const selectedVersionsByArtifactId = new Map<string, ArtifactVersionRow[]>();
    const selectedVersionIds: string[] = [];

    for (const artifact of artifactRows) {
      const allForArtifact = versionsByArtifactId.get(artifact.id) ?? [];
      let selected: ArtifactVersionRow[];
      if (versionMode === "all") {
        selected = allForArtifact;
      } else {
        const latestRow =
          (artifact.latestVersionId !== null
            ? allForArtifact.find((v) => v.id === artifact.latestVersionId)
            : undefined) ?? allForArtifact[allForArtifact.length - 1];
        selected = latestRow !== undefined ? [latestRow] : [];
      }
      selectedVersionsByArtifactId.set(artifact.id, selected);
      for (const v of selected) {
        selectedVersionIds.push(v.id);
      }
    }

    const allFileRows: ArtifactFileRow[] =
      selectedVersionIds.length > 0
        ? await this.db
            .select()
            .from(artifactFiles)
            .where(inArray(artifactFiles.versionId, selectedVersionIds))
            .orderBy(asc(artifactFiles.path))
        : [];

    const filesByVersionId = new Map<string, ArtifactFileRow[]>();
    for (const file of allFileRows) {
      const list = filesByVersionId.get(file.versionId);
      if (list !== undefined) {
        list.push(file);
      } else {
        filesByVersionId.set(file.versionId, [file]);
      }
    }

    const zipEntries: Record<string, Uint8Array> = {};
    const assetZipEntries: Zippable = {};
    const assetArchivePathBySha256 = new Map<string, string>();
    const manifestArtifacts: BackupArtifactEntry[] = [];
    let totalVersions = 0;
    let totalFiles = 0;

    for (const artifact of artifactRows) {
      const selectedVersions = selectedVersionsByArtifactId.get(artifact.id) ?? [];
      const versionEntries: BackupArtifactVersionEntry[] = [];

      for (const version of selectedVersions) {
        const versionFiles = filesByVersionId.get(version.id) ?? [];
        const fileEntries: BackupArtifactFileEntry[] = [];

        for (const file of versionFiles) {
          const sha256 = file.blobSha256.trim();
          const cleanPath = file.path.replace(/^\/+/, "");
          const isAsset = isArtifactAssetMimeType(file.mimeType);
          // Every version carries its images forward, so store each distinct image only once.
          const sharedArchivePath = isAsset ? assetArchivePathBySha256.get(sha256) : undefined;
          const archivePath =
            sharedArchivePath ?? `artifacts/${artifact.id}/v${version.versionNumber}/${cleanPath}`;
          if (sharedArchivePath === undefined) {
            const bytes = await this.storage.getBlob(sha256);
            if (bytes === null) {
              throw notFound(`Missing blob "${sha256}" for artifact "${artifact.id}"`);
            }
            if (isAsset) {
              // Already compressed; deflating again only costs time.
              assetZipEntries[archivePath] = [bytes, { level: 0 }];
              assetArchivePathBySha256.set(sha256, archivePath);
            } else {
              zipEntries[archivePath] = bytes;
            }
          }
          fileEntries.push({
            path: cleanPath,
            archivePath,
            sizeBytes: file.sizeBytes,
            mimeType: file.mimeType,
            sha256,
          });
          totalFiles += 1;
        }

        versionEntries.push({
          id: version.id,
          versionNumber: version.versionNumber,
          parentVersionId: version.parentVersionId ?? null,
          treeHash: version.treeHash.trim(),
          changeSummary: version.changeSummary ?? null,
          totalBytes: version.totalBytes,
          fileCount: version.fileCount,
          createdBy: version.createdBy ?? null,
          createdAt: version.createdAt.toISOString(),
          files: fileEntries,
        });
        totalVersions += 1;
      }

      manifestArtifacts.push({
        id: artifact.id,
        folderId: artifact.folderId ?? null,
        title: artifact.title,
        description: artifact.description ?? null,
        mimeType: artifact.mimeType as ArtifactMimeType,
        entrypoint: artifact.entrypoint,
        visibility: artifact.visibility as BackupArtifactEntry["visibility"],
        tags: [...(artifact.tags ?? [])],
        latestVersionNumber: artifact.latestVersionNumber,
        latestVersionId: artifact.latestVersionId ?? null,
        publishedVersionId: artifact.publishedVersionId ?? null,
        slug: artifact.slug ?? null,
        forkedFromArtifactId: artifact.forkedFromArtifactId ?? null,
        forkedFromVersionId: artifact.forkedFromVersionId ?? null,
        deletedAt: artifact.deletedAt ? artifact.deletedAt.toISOString() : null,
        createdAt: artifact.createdAt.toISOString(),
        updatedAt: artifact.updatedAt.toISOString(),
        versions: versionEntries,
      });
    }

    // 3. Boards, ALL cards (including soft-deleted), and ALL card events
    const boardRows = await this.db
      .select()
      .from(boards)
      .where(
        includeDeleted
          ? eq(boards.workspaceId, workspaceId)
          : and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)),
      )
      .orderBy(asc(boards.createdAt), asc(boards.id));

    const boardIds = boardRows.map((row) => row.id);
    const allCardRows: BoardCardRow[] =
      boardIds.length > 0
        ? await this.db
            .select()
            .from(boardCards)
            .where(inArray(boardCards.boardId, boardIds))
            .orderBy(asc(boardCards.position), asc(boardCards.createdAt), asc(boardCards.id))
        : [];

    const cardsByBoardId = new Map<string, BoardCardRow[]>();
    for (const card of allCardRows) {
      const list = cardsByBoardId.get(card.boardId);
      if (list !== undefined) {
        list.push(card);
      } else {
        cardsByBoardId.set(card.boardId, [card]);
      }
    }

    const cardIds = allCardRows.map((row) => row.id);
    const allEventRows: BoardCardEventRow[] =
      cardIds.length > 0
        ? await this.db
            .select()
            .from(boardCardEvents)
            .where(inArray(boardCardEvents.cardId, cardIds))
            .orderBy(asc(boardCardEvents.createdAt), asc(boardCardEvents.id))
        : [];

    const eventsByCardId = new Map<string, BoardCardEventRow[]>();
    for (const event of allEventRows) {
      const list = eventsByCardId.get(event.cardId);
      if (list !== undefined) {
        list.push(event);
      } else {
        eventsByCardId.set(event.cardId, [event]);
      }
    }

    const allApprovalRows: BoardCardApprovalRow[] =
      cardIds.length > 0
        ? await this.db
            .select()
            .from(boardCardApprovals)
            .where(inArray(boardCardApprovals.cardId, cardIds))
            .orderBy(asc(boardCardApprovals.createdAt), asc(boardCardApprovals.id))
        : [];

    const approvalsByCardId = new Map<string, BoardCardApprovalRow[]>();
    for (const approval of allApprovalRows) {
      const list = approvalsByCardId.get(approval.cardId);
      if (list !== undefined) {
        list.push(approval);
      } else {
        approvalsByCardId.set(approval.cardId, [approval]);
      }
    }

    const allAttachmentRows: BoardCardAttachmentRow[] =
      cardIds.length > 0
        ? await this.db
            .select()
            .from(boardCardAttachments)
            .where(
              includeDeleted
                ? inArray(boardCardAttachments.cardId, cardIds)
                : and(
                    inArray(boardCardAttachments.cardId, cardIds),
                    isNull(boardCardAttachments.deletedAt),
                  ),
            )
            .orderBy(asc(boardCardAttachments.createdAt), asc(boardCardAttachments.id))
        : [];

    const attachmentsByCardId = new Map<string, BoardCardAttachmentRow[]>();
    for (const att of allAttachmentRows) {
      const sha256 = att.blobSha256.trim();
      const blobArchivePath = `blobs/${sha256}`;
      const existingZipBytes = zipEntries[blobArchivePath];
      if (existingZipBytes !== undefined) {
        if (existingZipBytes.byteLength !== att.sizeBytes) {
          throw internalError(`Attachment blob size mismatch for "${att.id}"`, {
            attachmentId: att.id,
            expectedSizeBytes: att.sizeBytes,
            actualSizeBytes: existingZipBytes.byteLength,
          });
        }
      } else {
        let bytes: Uint8Array | null;
        try {
          bytes = await this.storage.getBlob(sha256, { verify: true });
        } catch (err) {
          if (err instanceof StorageIntegrityError) {
            throw internalError(`Attachment blob integrity verification failed for "${att.id}"`, {
              attachmentId: att.id,
              sha256,
            });
          }
          throw err;
        }
        if (bytes === null) {
          throw notFound(`Missing blob "${sha256}" for attachment "${att.id}"`);
        }
        if (bytes.byteLength !== att.sizeBytes) {
          throw internalError(`Attachment blob size mismatch for "${att.id}"`, {
            attachmentId: att.id,
            expectedSizeBytes: att.sizeBytes,
            actualSizeBytes: bytes.byteLength,
          });
        }
        const actualSha256 = computeSha256Hex(bytes);
        if (actualSha256 !== sha256) {
          throw internalError(`Attachment blob SHA-256 mismatch for "${att.id}"`, {
            attachmentId: att.id,
          });
        }
        zipEntries[blobArchivePath] = bytes;
      }

      const list = attachmentsByCardId.get(att.cardId);
      if (list !== undefined) {
        list.push(att);
      } else {
        attachmentsByCardId.set(att.cardId, [att]);
      }
    }

    let totalCards = 0;
    let totalEvents = 0;
    let totalAttachments = 0;

    const manifestBoards: BackupBoardEntry[] = boardRows.map((board) => {
      const cardsForBoard = cardsByBoardId.get(board.id) ?? [];
      const cardEntries: BackupBoardCardEntry[] = cardsForBoard.map((card) => {
        const eventsForCard = eventsByCardId.get(card.id) ?? [];
        const eventEntries: BackupBoardCardEventEntry[] = eventsForCard.map((ev) => ({
          id: ev.id,
          actorType: ev.actorType,
          actorName: ev.actorName,
          kind: ev.kind,
          body: ev.body ?? "",
          createdAt: ev.createdAt.toISOString(),
        }));
        const attachmentsForCard = attachmentsByCardId.get(card.id) ?? [];
        const attachmentEntries: BackupBoardCardAttachmentEntry[] = attachmentsForCard.map(
          (att) => ({
            id: att.id,
            filename: att.filename,
            detectedMimeType: att.detectedMimeType,
            sizeBytes: att.sizeBytes,
            blobSha256: att.blobSha256.trim(),
            createdBy: att.createdBy,
            createdAt: att.createdAt.toISOString(),
            deletedAt: att.deletedAt ? att.deletedAt.toISOString() : null,
          }),
        );
        totalCards += 1;
        totalEvents += eventEntries.length;
        totalAttachments += attachmentEntries.length;

        return {
          id: card.id,
          column: card.column,
          position: card.position,
          title: card.title,
          description: card.description ?? null,
          priority: card.priority,
          tags: [...(card.tags ?? [])],
          claimedBy: card.claimedBy ?? null,
          claimedAt: card.claimedAt ? card.claimedAt.toISOString() : null,
          leaseExpiresAt: card.leaseExpiresAt ? card.leaseExpiresAt.toISOString() : null,
          agentStatus: card.agentStatus,
          progressNote: card.progressNote ?? null,
          inputRequest: card.inputRequest ?? null,
          linkedArtifactIds: [...(card.linkedArtifactIds ?? [])],
          externalLinks: [...(card.externalLinks ?? [])],
          specPhaseId: card.specPhaseId ?? null,
          blocked: card.blocked ?? false,
          blockedReason: card.blockedReason ?? null,
          blockedByCardIds: [...(card.blockedByCardIds ?? [])],
          revision: card.revision ?? 1,
          workflowEvidence: card.workflowEvidence ?? null,
          deletedAt: card.deletedAt ? card.deletedAt.toISOString() : null,
          createdAt: card.createdAt.toISOString(),
          updatedAt: card.updatedAt.toISOString(),
          events: eventEntries,
          attachments: attachmentEntries,
          approvals: (approvalsByCardId.get(card.id) ?? []).map((apr) => ({
            id: apr.id,
            boardId: apr.boardId,
            cardId: apr.cardId,
            fromLaneId: apr.fromLaneId,
            toLaneId: apr.toLaneId,
            scope: apr.scope,
            decision: apr.decision,
            approverType: apr.approverType,
            approverId: apr.approverId ?? null,
            approverName: apr.approverName,
            cardRevision: apr.cardRevision,
            commitSha: apr.commitSha ?? null,
            evidence: apr.evidence ?? null,
            stale: apr.stale,
            staleReason: apr.staleReason ?? null,
            createdAt: apr.createdAt.toISOString(),
          })),
        };
      });

      return {
        id: board.id,
        folderId: board.folderId ?? null,
        title: board.title,
        description: board.description ?? null,
        specArtifactId: board.specArtifactId ?? null,
        visibility: board.visibility,
        slug: board.slug ?? null,
        workflow: board.workflowConfig ?? null,
        deletedAt: board.deletedAt ? board.deletedAt.toISOString() : null,
        createdAt: board.createdAt.toISOString(),
        updatedAt: board.updatedAt.toISOString(),
        cards: cardEntries,
      };
    });

    const exportedAt = new Date().toISOString();
    const manifest = backupManifestSchema.parse({
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt,
      versionMode,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
      },
      stats: {
        folderCount: manifestFolders.length,
        artifactCount: manifestArtifacts.length,
        versionCount: totalVersions,
        fileCount: totalFiles,
        boardCount: manifestBoards.length,
        cardCount: totalCards,
        eventCount: totalEvents,
        attachmentCount: totalAttachments,
      },
      folders: manifestFolders,
      artifacts: manifestArtifacts,
      boards: manifestBoards,
    });

    zipEntries["manifest.json"] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
    const zipBytes = zipSync({ ...zipEntries, ...assetZipEntries }, { level: 6 });

    const safeSlug =
      workspace.slug.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
    const dateStr = exportedAt.slice(0, 10);
    const filename = `arti-backup-${safeSlug}-${dateStr}.zip`;

    return {
      zipBytes,
      filename,
      manifest,
    };
  }

  async importWorkspaceBackup(
    workspaceId: string,
    actorId: string | null,
    zipBytes: Uint8Array,
    options?: ImportWorkspaceBackupOptions,
  ): Promise<BackupImportResponse> {
    const conflictPolicy: BackupConflictPolicy = options?.conflictPolicy ?? "skip";

    const [workspace] = await this.db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);

    if (workspace === undefined) {
      throw notFound(`Workspace "${workspaceId}" not found`);
    }

    if (zipBytes.byteLength === 0) {
      throw validationError("Backup archive is empty");
    }

    let unzipped: Record<string, Uint8Array>;
    try {
      unzipped = unzipSync(zipBytes);
    } catch (err) {
      throw validationError("Invalid or corrupt ZIP backup archive", {
        cause: err instanceof Error ? err.message : String(err),
      });
    }

    const manifestBytes = unzipped["manifest.json"];
    if (manifestBytes === undefined) {
      throw validationError("Backup archive is missing manifest.json");
    }

    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    } catch {
      throw validationError("Backup manifest.json is not valid JSON");
    }

    const parsedManifest = backupManifestSchema.safeParse(rawManifest);
    if (!parsedManifest.success) {
      throw validationError("Invalid backup manifest.json", {
        issues: parsedManifest.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      });
    }

    const manifest = parsedManifest.data;

    // Validate all referenced archivePaths before writing any blobs or touching DB
    for (const artifact of manifest.artifacts) {
      for (const version of artifact.versions) {
        for (const file of version.files) {
          assertSafeArchivePath(file.archivePath);
          assertSafeArchivePath(file.path);
          if (
            !Object.hasOwn(unzipped, file.archivePath) ||
            unzipped[file.archivePath] === undefined
          ) {
            throw validationError(
              `Backup archive is missing referenced file "${file.archivePath}"`,
              { archivePath: file.archivePath },
            );
          }
        }
      }
    }

    // Validate all board card attachments atomically before writing any blobs or touching DB
    const validatedAttachmentsByKey = new Map<string, ValidatedAttachmentEntry>();
    const uniqueAttachmentBlobsToStore = new Map<
      string,
      { readonly bytes: Uint8Array; readonly mimeType: string }
    >();

    for (let bIdx = 0; bIdx < manifest.boards.length; bIdx += 1) {
      const board = manifest.boards[bIdx];
      if (board === undefined) {
        continue;
      }
      for (let cIdx = 0; cIdx < board.cards.length; cIdx += 1) {
        const card = board.cards[cIdx];
        if (card === undefined) {
          continue;
        }
        let activeCount = 0;
        let activeTotalBytes = 0;

        for (let aIdx = 0; aIdx < card.attachments.length; aIdx += 1) {
          const att = card.attachments[aIdx];
          if (att === undefined) {
            continue;
          }

          const sanitizedFilename = sanitizeAttachmentFilename(att.filename);
          const blobArchivePath = `blobs/${att.blobSha256}`;
          assertSafeArchivePath(blobArchivePath);

          if (
            !Object.hasOwn(unzipped, blobArchivePath) ||
            unzipped[blobArchivePath] === undefined
          ) {
            throw validationError(
              `Backup archive is missing attachment blob "${blobArchivePath}"`,
              { attachmentId: att.id, blobSha256: att.blobSha256 },
            );
          }

          const bytes = unzipped[blobArchivePath];
          if (
            att.sizeBytes > MAX_BOARD_ATTACHMENT_BYTES ||
            bytes.byteLength > MAX_BOARD_ATTACHMENT_BYTES
          ) {
            throw validationError(
              `Attachment "${sanitizedFilename}" exceeds maximum allowed size of ${MAX_BOARD_ATTACHMENT_BYTES} bytes`,
              {
                attachmentId: att.id,
                sizeBytes: Math.max(att.sizeBytes, bytes.byteLength),
                maxAttachmentBytes: MAX_BOARD_ATTACHMENT_BYTES,
              },
            );
          }

          if (bytes.byteLength !== att.sizeBytes) {
            throw validationError(
              `Attachment "${sanitizedFilename}" size mismatch: manifest declares ${att.sizeBytes} bytes, archive has ${bytes.byteLength} bytes`,
              {
                attachmentId: att.id,
                declaredSizeBytes: att.sizeBytes,
                actualSizeBytes: bytes.byteLength,
              },
            );
          }

          const actualSha256 = computeSha256Hex(bytes);
          if (actualSha256 !== att.blobSha256) {
            throw validationError(`Attachment "${sanitizedFilename}" SHA-256 digest mismatch`, {
              attachmentId: att.id,
              expectedSha256: att.blobSha256,
              actualSha256,
            });
          }

          const detectedMimeType = detectAndValidateAttachmentMimeType(
            bytes,
            sanitizedFilename,
            att.detectedMimeType,
          );
          if (detectedMimeType !== att.detectedMimeType) {
            throw validationError(
              `Attachment "${sanitizedFilename}" detected MIME type "${detectedMimeType}" does not match manifest "${att.detectedMimeType}"`,
              {
                attachmentId: att.id,
                declaredMimeType: att.detectedMimeType,
                detectedMimeType,
              },
            );
          }

          const isDeleted = att.deletedAt !== undefined && att.deletedAt !== null;
          if (!isDeleted) {
            activeCount += 1;
            activeTotalBytes += bytes.byteLength;
            if (activeCount > MAX_BOARD_ATTACHMENTS_PER_CARD) {
              throw validationError(
                `Card "${card.title}" exceeds maximum of ${MAX_BOARD_ATTACHMENTS_PER_CARD} active attachments`,
                {
                  cardId: card.id,
                  activeCount,
                  maxAttachmentsPerCard: MAX_BOARD_ATTACHMENTS_PER_CARD,
                },
              );
            }
            if (activeTotalBytes > MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES) {
              throw validationError(
                `Card "${card.title}" exceeds maximum total attachment size of ${MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES} bytes`,
                {
                  cardId: card.id,
                  activeTotalBytes,
                  maxCardTotalBytes: MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
                },
              );
            }
          }

          validatedAttachmentsByKey.set(`${bIdx}:${cIdx}:${aIdx}`, {
            sanitizedFilename,
            detectedMimeType,
            sha256: actualSha256,
            sizeBytes: bytes.byteLength,
          });

          if (!uniqueAttachmentBlobsToStore.has(actualSha256)) {
            uniqueAttachmentBlobsToStore.set(actualSha256, {
              bytes,
              mimeType: detectedMimeType,
            });
          }
        }
      }
    }

    // Write invariant: pre-write all needed file & attachment blobs to storage BEFORE starting DB transaction.
    const preparedByArchivePath = new Map<string, PreparedBlobEntry>();
    for (const artifact of manifest.artifacts) {
      for (const version of artifact.versions) {
        for (const file of version.files) {
          if (preparedByArchivePath.has(file.archivePath)) {
            continue;
          }
          const bytes = unzipped[file.archivePath];
          if (bytes === undefined) {
            throw validationError(
              `Backup archive is missing referenced file "${file.archivePath}"`,
            );
          }
          const putResult = await this.storage.putBlob(bytes, file.mimeType);
          preparedByArchivePath.set(file.archivePath, {
            sha256: putResult.sha256,
            sizeBytes: putResult.sizeBytes,
            mimeType: file.mimeType,
          });
        }
      }
    }

    for (const [sha256, blobEntry] of uniqueAttachmentBlobsToStore) {
      const putResult = await this.storage.putBlob(blobEntry.bytes, blobEntry.mimeType);
      if (putResult.sha256 !== sha256 || putResult.sizeBytes !== blobEntry.bytes.byteLength) {
        throw internalError("Stored attachment blob digest or size mismatch", {
          expectedSha256: sha256,
          actualSha256: putResult.sha256,
        });
      }
    }

    const warnings: string[] = [];
    const summary = {
      foldersCreated: 0,
      foldersSkipped: 0,
      foldersMerged: 0,
      artifactsCreated: 0,
      artifactsSkipped: 0,
      artifactsMerged: 0,
      versionsCreated: 0,
      filesRestored: 0,
      boardsCreated: 0,
      boardsSkipped: 0,
      boardsMerged: 0,
      cardsCreated: 0,
      cardsMerged: 0,
      eventsCreated: 0,
      attachmentsRestored: 0,
    };

    const folderIdMap = new Map<string, string>();
    const artifactIdMap = new Map<string, string>();
    const versionIdMap = new Map<string, string>();
    const boardIdMap = new Map<string, string>();
    const cardIdMap = new Map<string, string>();
    const attachmentIdMap = new Map<string, string>();

    await this.db.transaction(async (tx) => {
      // =========================================================================
      // 1. FOLDERS (topological order: parents before children)
      // =========================================================================
      const existingFolders = await tx
        .select()
        .from(folders)
        .where(eq(folders.workspaceId, workspaceId));

      const existingFolderByKey = new Map<string, FolderRow>();
      const folderSiblingNames = new Map<string, Set<string>>();

      const trackFolder = (row: FolderRow): void => {
        const parentKey = row.parentId ?? "";
        existingFolderByKey.set(folderConflictKey(row.parentId, row.name), row);
        let names = folderSiblingNames.get(parentKey);
        if (names === undefined) {
          names = new Set<string>();
          folderSiblingNames.set(parentKey, names);
        }
        names.add(row.name);
      };

      for (const row of existingFolders) {
        trackFolder(row);
      }

      const candidateFolderSlugs = Array.from(
        new Set(
          manifest.folders
            .map((f) => f.slug)
            .filter((slug): slug is string => slug !== null && slug.length > 0),
        ),
      );
      const usedFolderSlugs = new Set<string>();
      if (candidateFolderSlugs.length > 0) {
        const slugRows = await tx
          .select({ slug: folders.slug })
          .from(folders)
          .where(inArray(folders.slug, candidateFolderSlugs));
        for (const r of slugRows) {
          if (r.slug !== null) {
            usedFolderSlugs.add(r.slug);
          }
        }
      }

      const sortedManifestFolders = sortFoldersTopologically(manifest.folders);

      for (const folder of sortedManifestFolders) {
        const remappedParentId =
          folder.parentId !== null ? (folderIdMap.get(folder.parentId) ?? null) : null;
        const existing = existingFolderByKey.get(folderConflictKey(remappedParentId, folder.name));

        if (existing !== undefined) {
          if (conflictPolicy === "skip") {
            folderIdMap.set(folder.id, existing.id);
            summary.foldersSkipped += 1;
            continue;
          }

          if (conflictPolicy === "merge") {
            folderIdMap.set(folder.id, existing.id);
            summary.foldersMerged += 1;
            if (existing.slug === null && folder.slug !== null) {
              if (!usedFolderSlugs.has(folder.slug)) {
                await tx
                  .update(folders)
                  .set({ slug: folder.slug, updatedAt: new Date() })
                  .where(eq(folders.id, existing.id));
                usedFolderSlugs.add(folder.slug);
                existing.slug = folder.slug;
              } else {
                warnings.push(
                  `Folder "${folder.name}" slug "${folder.slug}" is already in use; kept existing folder without slug.`,
                );
              }
            }
            continue;
          }

          // create_copy
          const parentKey = remappedParentId ?? "";
          const siblingNames = folderSiblingNames.get(parentKey) ?? new Set<string>();
          const uniqueName = makeUniqueImportedName(folder.name, siblingNames, 120);
          const newFolderId = createFolderId();
          if (folder.slug !== null) {
            warnings.push(
              `Folder "${folder.name}" was imported as copy "${uniqueName}" without preserving slug "${folder.slug}".`,
            );
          }
          const [inserted] = await tx
            .insert(folders)
            .values({
              id: newFolderId,
              workspaceId,
              parentId: remappedParentId,
              name: uniqueName,
              slug: null,
              visibility: folder.visibility,
              createdBy: actorId,
              createdAt: new Date(folder.createdAt),
              updatedAt: new Date(folder.updatedAt),
            })
            .returning();

          if (inserted !== undefined) {
            trackFolder(inserted);
          }
          folderIdMap.set(folder.id, newFolderId);
          summary.foldersCreated += 1;
          continue;
        }

        // No conflict -> insert new folder
        let resolvedSlug: string | null = null;
        if (folder.slug !== null) {
          if (!usedFolderSlugs.has(folder.slug)) {
            resolvedSlug = folder.slug;
            usedFolderSlugs.add(folder.slug);
          } else {
            warnings.push(
              `Folder "${folder.name}" slug "${folder.slug}" is already in use; imported without slug.`,
            );
          }
        }

        const newFolderId = createFolderId();
        const [inserted] = await tx
          .insert(folders)
          .values({
            id: newFolderId,
            workspaceId,
            parentId: remappedParentId,
            name: folder.name,
            slug: resolvedSlug,
            visibility: folder.visibility,
            createdBy: actorId,
            createdAt: new Date(folder.createdAt),
            updatedAt: new Date(folder.updatedAt),
          })
          .returning();

        if (inserted !== undefined) {
          trackFolder(inserted);
        }
        folderIdMap.set(folder.id, newFolderId);
        summary.foldersCreated += 1;
      }

      // =========================================================================
      // 2. ARTIFACTS, VERSIONS & VFS FILES
      // =========================================================================
      const existingArtifacts = await tx
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.workspaceId, workspaceId), isNull(artifacts.deletedAt)));

      const existingArtifactByKey = new Map<string, ArtifactRow>();
      const artifactSiblingTitles = new Map<string, Set<string>>();

      const trackArtifact = (row: ArtifactRow): void => {
        if (row.deletedAt !== null) {
          return;
        }
        existingArtifactByKey.set(artifactConflictKey(row.folderId, row.title, row.mimeType), row);
        const scopeKey = `${row.folderId ?? ""}::${row.mimeType}`;
        let titles = artifactSiblingTitles.get(scopeKey);
        if (titles === undefined) {
          titles = new Set<string>();
          artifactSiblingTitles.set(scopeKey, titles);
        }
        titles.add(row.title);
      };

      for (const row of existingArtifacts) {
        trackArtifact(row);
      }

      const candidateArtifactSlugs = Array.from(
        new Set(
          manifest.artifacts
            .map((a) => a.slug)
            .filter((slug): slug is string => slug !== null && slug.length > 0),
        ),
      );
      const usedArtifactSlugs = new Set<string>();
      if (candidateArtifactSlugs.length > 0) {
        const slugRows = await tx
          .select({ slug: artifacts.slug })
          .from(artifacts)
          .where(inArray(artifacts.slug, candidateArtifactSlugs));
        for (const r of slugRows) {
          if (r.slug !== null) {
            usedArtifactSlugs.add(r.slug);
          }
        }
      }

      const insertVersionFilesAndBlobs = async (
        versionId: string,
        files: readonly BackupArtifactFileEntry[],
      ): Promise<{ treeHash: string; totalBytes: number; fileCount: number }> => {
        const uniqueBlobRows = new Map<
          string,
          { sha256: string; sizeBytes: number; contentType: string }
        >();
        const fileRows: Array<{
          versionId: string;
          path: string;
          blobSha256: string;
          sizeBytes: number;
          mimeType: string;
        }> = [];
        let totalBytes = 0;

        for (const file of files) {
          const prepared = preparedByArchivePath.get(file.archivePath);
          if (prepared === undefined) {
            throw validationError(`Missing prepared blob for "${file.archivePath}"`);
          }
          totalBytes += prepared.sizeBytes;
          if (!uniqueBlobRows.has(prepared.sha256)) {
            uniqueBlobRows.set(prepared.sha256, {
              sha256: prepared.sha256,
              sizeBytes: prepared.sizeBytes,
              contentType: prepared.mimeType,
            });
          }
          fileRows.push({
            versionId,
            path: file.path,
            blobSha256: prepared.sha256,
            sizeBytes: prepared.sizeBytes,
            mimeType: file.mimeType,
          });
        }

        if (uniqueBlobRows.size > 0) {
          await insertBlobRows(tx, Array.from(uniqueBlobRows.values()));
        }

        if (fileRows.length > 0) {
          await insertArtifactFileRows(tx, fileRows);
        }

        const treeHash = computeVersionTreeHash(
          fileRows.map((f) => ({ path: f.path, blobSha256: f.blobSha256 })),
        );

        return {
          treeHash,
          totalBytes,
          fileCount: fileRows.length,
        };
      };

      const computeIncomingVersionTreeHash = (
        files: readonly BackupArtifactFileEntry[],
      ): string => {
        return computeVersionTreeHash(
          files.map((file) => {
            const prepared = preparedByArchivePath.get(file.archivePath);
            if (prepared === undefined) {
              throw validationError(`Missing prepared blob for "${file.archivePath}"`);
            }
            return { path: file.path, blobSha256: prepared.sha256 };
          }),
        );
      };

      const pendingForkRemaps: Array<{
        newArtifactId: string;
        forkedFromArtifactId: string | null;
        forkedFromVersionId: string | null;
      }> = [];

      for (const artifact of manifest.artifacts) {
        const remappedFolderId =
          artifact.folderId !== null ? (folderIdMap.get(artifact.folderId) ?? null) : null;
        const existing = existingArtifactByKey.get(
          artifactConflictKey(remappedFolderId, artifact.title, artifact.mimeType),
        );
        const sortedVersions = [...artifact.versions].sort(
          (a, b) => a.versionNumber - b.versionNumber,
        );

        if (existing !== undefined && conflictPolicy === "skip") {
          artifactIdMap.set(artifact.id, existing.id);
          if (artifact.latestVersionId !== null && existing.latestVersionId !== null) {
            versionIdMap.set(artifact.latestVersionId, existing.latestVersionId);
          }
          summary.artifactsSkipped += 1;
          continue;
        }

        if (existing !== undefined && conflictPolicy === "merge") {
          artifactIdMap.set(artifact.id, existing.id);
          summary.artifactsMerged += 1;

          const mergedTags = mergeUniqueStrings(existing.tags ?? [], artifact.tags);
          const mergedDescription = existing.description ?? artifact.description;

          let existingLatestTreeHash: string | null = null;
          if (existing.latestVersionId !== null) {
            const [existingLatestVer] = await tx
              .select({ treeHash: artifactVersions.treeHash })
              .from(artifactVersions)
              .where(eq(artifactVersions.id, existing.latestVersionId))
              .limit(1);
            existingLatestTreeHash = existingLatestVer ? existingLatestVer.treeHash.trim() : null;
          }

          const incomingLatest =
            (artifact.latestVersionId !== null
              ? sortedVersions.find((v) => v.id === artifact.latestVersionId)
              : undefined) ?? sortedVersions[sortedVersions.length - 1];

          let updatedLatestVersionId = existing.latestVersionId;
          let updatedLatestVersionNumber = existing.latestVersionNumber;

          if (incomingLatest !== undefined) {
            const incomingTreeHash = computeIncomingVersionTreeHash(incomingLatest.files);
            if (existingLatestTreeHash === null || incomingTreeHash !== existingLatestTreeHash) {
              const newVersionId = createVersionId();
              const nextVersionNumber = existing.latestVersionNumber + 1;
              let totalBytes = 0;
              for (const file of incomingLatest.files) {
                totalBytes += preparedByArchivePath.get(file.archivePath)?.sizeBytes ?? 0;
              }

              await tx.insert(artifactVersions).values({
                id: newVersionId,
                artifactId: existing.id,
                versionNumber: nextVersionNumber,
                parentVersionId: existing.latestVersionId,
                treeHash: incomingTreeHash,
                changeSummary: incomingLatest.changeSummary ?? "Merged from workspace backup",
                totalBytes,
                fileCount: incomingLatest.files.length,
                createdBy: actorId ?? incomingLatest.createdBy,
                createdAt: new Date(),
              });

              await insertVersionFilesAndBlobs(newVersionId, incomingLatest.files);

              versionIdMap.set(incomingLatest.id, newVersionId);
              updatedLatestVersionId = newVersionId;
              updatedLatestVersionNumber = nextVersionNumber;
              summary.versionsCreated += 1;
              summary.filesRestored += incomingLatest.files.length;
            } else if (existing.latestVersionId !== null) {
              versionIdMap.set(incomingLatest.id, existing.latestVersionId);
            }
          }

          await tx
            .update(artifacts)
            .set({
              tags: mergedTags,
              description: mergedDescription,
              latestVersionNumber: updatedLatestVersionNumber,
              latestVersionId: updatedLatestVersionId,
              updatedAt: new Date(),
            })
            .where(eq(artifacts.id, existing.id));

          existing.tags = mergedTags;
          existing.description = mergedDescription;
          existing.latestVersionNumber = updatedLatestVersionNumber;
          existing.latestVersionId = updatedLatestVersionId;
          continue;
        }

        // create_copy (on conflict) or no conflict -> create new artifact
        const isCopy = existing !== undefined;
        let finalTitle = artifact.title;
        if (isCopy) {
          const scopeKey = `${remappedFolderId ?? ""}::${artifact.mimeType}`;
          const siblingTitles = artifactSiblingTitles.get(scopeKey) ?? new Set<string>();
          finalTitle = makeUniqueImportedName(artifact.title, siblingTitles, 200);
        }

        let resolvedSlug: string | null = null;
        if (isCopy) {
          if (artifact.slug !== null) {
            warnings.push(
              `Artifact "${artifact.title}" was imported as copy "${finalTitle}" without preserving slug "${artifact.slug}".`,
            );
          }
        } else if (artifact.slug !== null) {
          if (!usedArtifactSlugs.has(artifact.slug)) {
            resolvedSlug = artifact.slug;
            usedArtifactSlugs.add(artifact.slug);
          } else {
            warnings.push(
              `Artifact "${artifact.title}" slug "${artifact.slug}" is already in use; imported without slug.`,
            );
          }
        }

        const newArtifactId = createArtifactId();
        const [insertedArtifact] = await tx
          .insert(artifacts)
          .values({
            id: newArtifactId,
            workspaceId,
            folderId: remappedFolderId,
            ownerId: actorId,
            title: finalTitle,
            description: artifact.description,
            mimeType: artifact.mimeType,
            entrypoint: artifact.entrypoint,
            visibility: artifact.visibility,
            tags: [...artifact.tags],
            latestVersionNumber: 0,
            latestVersionId: null,
            slug: resolvedSlug,
            publishedVersionId: null,
            forkedFromArtifactId: null,
            forkedFromVersionId: null,
            deletedAt: artifact.deletedAt ? new Date(artifact.deletedAt) : null,
            createdAt: new Date(artifact.createdAt),
            updatedAt: new Date(artifact.updatedAt),
          })
          .returning();

        let lastCreatedVersionId: string | null = null;
        let lastCreatedVersionNumber = 0;

        for (const version of sortedVersions) {
          const newVersionId = createVersionId();
          const remappedParentVersionId =
            version.parentVersionId !== null
              ? (versionIdMap.get(version.parentVersionId) ?? null)
              : null;

          const computedTreeHash = computeIncomingVersionTreeHash(version.files);
          let totalBytes = 0;
          for (const file of version.files) {
            totalBytes += preparedByArchivePath.get(file.archivePath)?.sizeBytes ?? 0;
          }

          await tx.insert(artifactVersions).values({
            id: newVersionId,
            artifactId: newArtifactId,
            versionNumber: version.versionNumber,
            parentVersionId: remappedParentVersionId,
            treeHash: computedTreeHash,
            changeSummary: version.changeSummary,
            totalBytes,
            fileCount: version.files.length,
            createdBy: actorId ?? version.createdBy,
            createdAt: new Date(version.createdAt),
          });

          await insertVersionFilesAndBlobs(newVersionId, version.files);

          versionIdMap.set(version.id, newVersionId);
          lastCreatedVersionId = newVersionId;
          lastCreatedVersionNumber = version.versionNumber;
          summary.versionsCreated += 1;
          summary.filesRestored += version.files.length;
        }

        const finalLatestVersionId =
          artifact.latestVersionId !== null
            ? (versionIdMap.get(artifact.latestVersionId) ?? lastCreatedVersionId)
            : lastCreatedVersionId;
        const finalLatestVersionNumber = lastCreatedVersionNumber;
        const finalPublishedVersionId =
          artifact.publishedVersionId !== null
            ? (versionIdMap.get(artifact.publishedVersionId) ?? null)
            : null;

        if (finalLatestVersionId !== null || finalPublishedVersionId !== null) {
          await tx
            .update(artifacts)
            .set({
              latestVersionId: finalLatestVersionId,
              latestVersionNumber: finalLatestVersionNumber,
              publishedVersionId: finalPublishedVersionId,
            })
            .where(eq(artifacts.id, newArtifactId));
        }

        if (insertedArtifact !== undefined) {
          insertedArtifact.latestVersionId = finalLatestVersionId;
          insertedArtifact.latestVersionNumber = finalLatestVersionNumber;
          insertedArtifact.publishedVersionId = finalPublishedVersionId;
          trackArtifact(insertedArtifact);
        }

        artifactIdMap.set(artifact.id, newArtifactId);
        summary.artifactsCreated += 1;

        if (artifact.forkedFromArtifactId !== null || artifact.forkedFromVersionId !== null) {
          pendingForkRemaps.push({
            newArtifactId,
            forkedFromArtifactId: artifact.forkedFromArtifactId,
            forkedFromVersionId: artifact.forkedFromVersionId,
          });
        }
      }

      // Second pass for forkedFromArtifactId / forkedFromVersionId
      for (const pending of pendingForkRemaps) {
        const remappedForkArtifactId =
          pending.forkedFromArtifactId !== null
            ? (artifactIdMap.get(pending.forkedFromArtifactId) ?? null)
            : null;
        const remappedForkVersionId =
          pending.forkedFromVersionId !== null
            ? (versionIdMap.get(pending.forkedFromVersionId) ?? null)
            : null;
        if (remappedForkArtifactId !== null || remappedForkVersionId !== null) {
          await tx
            .update(artifacts)
            .set({
              forkedFromArtifactId: remappedForkArtifactId,
              forkedFromVersionId: remappedForkVersionId,
            })
            .where(eq(artifacts.id, pending.newArtifactId));
        }
      }

      // =========================================================================
      // 3. BOARDS, CARDS & EVENTS
      // =========================================================================
      const existingBoards = await tx
        .select()
        .from(boards)
        .where(and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)));

      const existingBoardByKey = new Map<string, BoardRow>();
      const boardSiblingTitles = new Map<string, Set<string>>();

      const trackBoard = (row: BoardRow): void => {
        if (row.deletedAt !== null) {
          return;
        }
        existingBoardByKey.set(boardConflictKey(row.folderId, row.title), row);
        const scopeKey = row.folderId ?? "";
        let titles = boardSiblingTitles.get(scopeKey);
        if (titles === undefined) {
          titles = new Set<string>();
          boardSiblingTitles.set(scopeKey, titles);
        }
        titles.add(row.title);
      };

      for (const row of existingBoards) {
        trackBoard(row);
      }

      const candidateBoardSlugs = Array.from(
        new Set(
          manifest.boards
            .map((b) => b.slug)
            .filter((slug): slug is string => slug !== null && slug.length > 0),
        ),
      );
      const usedBoardSlugs = new Set<string>();
      if (candidateBoardSlugs.length > 0) {
        const slugRows = await tx
          .select({ slug: boards.slug })
          .from(boards)
          .where(inArray(boards.slug, candidateBoardSlugs));
        for (const r of slugRows) {
          if (r.slug !== null) {
            usedBoardSlugs.add(r.slug);
          }
        }
      }

      const remapLinkedArtifacts = (ids: readonly string[]): string[] => {
        const seen = new Set<string>();
        const remapped: string[] = [];
        for (const oldId of ids) {
          const mapped = artifactIdMap.get(oldId);
          if (mapped !== undefined && !seen.has(mapped)) {
            seen.add(mapped);
            remapped.push(mapped);
          }
        }
        return remapped;
      };

      const remapBlockedByCards = (ids: readonly string[], selfCardId: string): string[] => {
        const seen = new Set<string>();
        const remapped: string[] = [];
        for (const oldId of ids) {
          const mapped = cardIdMap.get(oldId);
          if (mapped !== undefined && mapped !== selfCardId && !seen.has(mapped)) {
            seen.add(mapped);
            remapped.push(mapped);
          }
        }
        return remapped;
      };

      const insertAttachmentsForNewCard = async (
        targetCardId: string,
        bIdx: number,
        cIdx: number,
        attachments: readonly BackupBoardCardAttachmentEntry[],
      ): Promise<void> => {
        if (attachments.length === 0) {
          return;
        }
        const uniqueBlobRows = new Map<
          string,
          { sha256: string; sizeBytes: number; contentType: string }
        >();
        const rowsToInsert: Array<{
          id: string;
          cardId: string;
          blobSha256: string;
          filename: string;
          detectedMimeType: BackupBoardCardAttachmentEntry["detectedMimeType"];
          sizeBytes: number;
          createdBy: string;
          createdAt: Date;
          deletedAt: Date | null;
        }> = [];

        for (let aIdx = 0; aIdx < attachments.length; aIdx += 1) {
          const att = attachments[aIdx];
          const validated = validatedAttachmentsByKey.get(`${bIdx}:${cIdx}:${aIdx}`);
          if (att === undefined || validated === undefined) {
            continue;
          }
          if (!uniqueBlobRows.has(validated.sha256)) {
            uniqueBlobRows.set(validated.sha256, {
              sha256: validated.sha256,
              sizeBytes: validated.sizeBytes,
              contentType: validated.detectedMimeType,
            });
          }
          const newAttachmentId = createAttachmentId();
          attachmentIdMap.set(att.id, newAttachmentId);
          rowsToInsert.push({
            id: newAttachmentId,
            cardId: targetCardId,
            blobSha256: validated.sha256,
            filename: validated.sanitizedFilename,
            detectedMimeType: validated.detectedMimeType,
            sizeBytes: validated.sizeBytes,
            createdBy: att.createdBy,
            createdAt: new Date(att.createdAt),
            deletedAt: att.deletedAt ? new Date(att.deletedAt) : null,
          });
        }

        if (uniqueBlobRows.size > 0) {
          await tx.insert(blobs).values(Array.from(uniqueBlobRows.values())).onConflictDoNothing();
        }
        if (rowsToInsert.length > 0) {
          await tx.insert(boardCardAttachments).values(rowsToInsert);
          summary.attachmentsRestored += rowsToInsert.length;
        }
      };

      for (let bIdx = 0; bIdx < manifest.boards.length; bIdx += 1) {
        const board = manifest.boards[bIdx];
        if (board === undefined) {
          continue;
        }
        const remappedFolderId =
          board.folderId !== null ? (folderIdMap.get(board.folderId) ?? null) : null;
        const remappedSpecArtifactId =
          board.specArtifactId !== null ? (artifactIdMap.get(board.specArtifactId) ?? null) : null;
        const existing = existingBoardByKey.get(boardConflictKey(remappedFolderId, board.title));

        if (existing !== undefined && conflictPolicy === "skip") {
          boardIdMap.set(board.id, existing.id);
          summary.boardsSkipped += 1;
          continue;
        }

        if (existing !== undefined && conflictPolicy === "merge") {
          boardIdMap.set(board.id, existing.id);
          summary.boardsMerged += 1;

          if (existing.specArtifactId === null && remappedSpecArtifactId !== null) {
            await tx
              .update(boards)
              .set({
                specArtifactId: remappedSpecArtifactId,
                updatedAt: new Date(),
              })
              .where(eq(boards.id, existing.id));
            existing.specArtifactId = remappedSpecArtifactId;
          }

          const existingCards = await tx
            .select()
            .from(boardCards)
            .where(eq(boardCards.boardId, existing.id));

          const existingCardIds = existingCards.map((c) => c.id);
          const existingEvents =
            existingCardIds.length > 0
              ? await tx
                  .select()
                  .from(boardCardEvents)
                  .where(inArray(boardCardEvents.cardId, existingCardIds))
              : [];

          const existingEventKeysByCardId = new Map<string, Set<string>>();
          for (const ev of existingEvents) {
            let keySet = existingEventKeysByCardId.get(ev.cardId);
            if (keySet === undefined) {
              keySet = new Set<string>();
              existingEventKeysByCardId.set(ev.cardId, keySet);
            }
            keySet.add(eventDedupeKey(ev.kind, ev.actorName, ev.body, ev.createdAt.toISOString()));
          }

          const existingAttachments =
            existingCardIds.length > 0
              ? await tx
                  .select()
                  .from(boardCardAttachments)
                  .where(inArray(boardCardAttachments.cardId, existingCardIds))
              : [];

          const existingAttachmentsByCardId = new Map<
            string,
            Map<string, BoardCardAttachmentRow>
          >();
          const existingActiveQuotaByCardId = new Map<
            string,
            { count: number; totalBytes: number }
          >();

          for (const att of existingAttachments) {
            let attMap = existingAttachmentsByCardId.get(att.cardId);
            if (attMap === undefined) {
              attMap = new Map<string, BoardCardAttachmentRow>();
              existingAttachmentsByCardId.set(att.cardId, attMap);
            }
            const key = attachmentDedupeKey(
              att.filename,
              att.blobSha256.trim(),
              att.createdAt.toISOString(),
              att.deletedAt ? att.deletedAt.toISOString() : null,
            );
            attMap.set(key, att);

            if (att.deletedAt === null) {
              const quota = existingActiveQuotaByCardId.get(att.cardId) ?? {
                count: 0,
                totalBytes: 0,
              };
              quota.count += 1;
              quota.totalBytes += att.sizeBytes;
              existingActiveQuotaByCardId.set(att.cardId, quota);
            }
          }

          // First pass: match incoming cards & pre-populate cardIdMap before inserting/updating
          const cardMatchMap = new Map<string, BoardCardRow | null>();
          for (const card of board.cards) {
            let matched: BoardCardRow | undefined;
            if (card.specPhaseId !== null) {
              matched = existingCards.find((ec) => ec.specPhaseId === card.specPhaseId);
            }
            if (matched === undefined) {
              const normalizedTitle = card.title.trim().toLowerCase();
              matched = existingCards.find(
                (ec) => ec.title.trim().toLowerCase() === normalizedTitle,
              );
            }

            if (matched !== undefined) {
              cardMatchMap.set(card.id, matched);
              cardIdMap.set(card.id, matched.id);
            } else {
              cardMatchMap.set(card.id, null);
              cardIdMap.set(card.id, createBoardCardId());
            }
          }

          // Second pass: update matched cards or insert new cards, then attachments, then events
          for (let cIdx = 0; cIdx < board.cards.length; cIdx += 1) {
            const card = board.cards[cIdx];
            if (card === undefined) {
              continue;
            }
            const matched = cardMatchMap.get(card.id) ?? null;
            const targetCardId = cardIdMap.get(card.id);
            if (targetCardId === undefined) {
              continue;
            }

            const remappedLinks = remapLinkedArtifacts(card.linkedArtifactIds);
            const remappedBlockedBy = remapBlockedByCards(card.blockedByCardIds, targetCardId);

            if (matched !== null) {
              const mergedTags = mergeUniqueStrings(matched.tags ?? [], card.tags);
              const mergedLinkedArtifacts = mergeUniqueStrings(
                matched.linkedArtifactIds ?? [],
                remappedLinks,
              );
              const mergedBlockedBy = mergeUniqueStrings(
                matched.blockedByCardIds ?? [],
                remappedBlockedBy,
              ).filter((id) => id !== matched.id);
              const mergedExternalLinks = mergeExternalLinks(
                matched.externalLinks ?? [],
                card.externalLinks,
              );

              await tx
                .update(boardCards)
                .set({
                  tags: mergedTags,
                  linkedArtifactIds: mergedLinkedArtifacts,
                  blockedByCardIds: mergedBlockedBy,
                  externalLinks: mergedExternalLinks,
                  updatedAt: new Date(),
                })
                .where(eq(boardCards.id, matched.id));

              matched.tags = mergedTags;
              matched.linkedArtifactIds = mergedLinkedArtifacts;
              matched.blockedByCardIds = mergedBlockedBy;
              matched.externalLinks = mergedExternalLinks;
              summary.cardsMerged += 1;

              // Restore/dedupe attachments before events so attachmentIdMap is populated for event remapping
              let cardExistingAttachments = existingAttachmentsByCardId.get(matched.id);
              if (cardExistingAttachments === undefined) {
                cardExistingAttachments = new Map<string, BoardCardAttachmentRow>();
                existingAttachmentsByCardId.set(matched.id, cardExistingAttachments);
              }
              let quota = existingActiveQuotaByCardId.get(matched.id);
              if (quota === undefined) {
                quota = { count: 0, totalBytes: 0 };
                existingActiveQuotaByCardId.set(matched.id, quota);
              }

              const newBlobRows = new Map<
                string,
                { sha256: string; sizeBytes: number; contentType: string }
              >();
              const newAttachmentRows: Array<{
                id: string;
                cardId: string;
                blobSha256: string;
                filename: string;
                detectedMimeType: BackupBoardCardAttachmentEntry["detectedMimeType"];
                sizeBytes: number;
                createdBy: string;
                createdAt: Date;
                deletedAt: Date | null;
              }> = [];

              for (let aIdx = 0; aIdx < card.attachments.length; aIdx += 1) {
                const att = card.attachments[aIdx];
                const validated = validatedAttachmentsByKey.get(`${bIdx}:${cIdx}:${aIdx}`);
                if (att === undefined || validated === undefined) {
                  continue;
                }
                const deletedAtIso = att.deletedAt ?? null;
                const dedupeKey = attachmentDedupeKey(
                  validated.sanitizedFilename,
                  validated.sha256,
                  att.createdAt,
                  deletedAtIso,
                );
                const existingAtt = cardExistingAttachments.get(dedupeKey);
                if (existingAtt !== undefined) {
                  attachmentIdMap.set(att.id, existingAtt.id);
                  continue;
                }

                if (deletedAtIso === null) {
                  if (quota.count + 1 > MAX_BOARD_ATTACHMENTS_PER_CARD) {
                    throw validationError(
                      `Merging attachments into card "${matched.title}" exceeds maximum of ${MAX_BOARD_ATTACHMENTS_PER_CARD} active attachments`,
                      {
                        cardId: matched.id,
                        maxAttachmentsPerCard: MAX_BOARD_ATTACHMENTS_PER_CARD,
                      },
                    );
                  }
                  if (
                    quota.totalBytes + validated.sizeBytes >
                    MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES
                  ) {
                    throw validationError(
                      `Merging attachments into card "${matched.title}" exceeds maximum total attachment size of ${MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES} bytes`,
                      {
                        cardId: matched.id,
                        maxCardTotalBytes: MAX_BOARD_CARD_ATTACHMENTS_TOTAL_BYTES,
                      },
                    );
                  }
                  quota.count += 1;
                  quota.totalBytes += validated.sizeBytes;
                }

                const newAttachmentId = createAttachmentId();
                attachmentIdMap.set(att.id, newAttachmentId);
                if (!newBlobRows.has(validated.sha256)) {
                  newBlobRows.set(validated.sha256, {
                    sha256: validated.sha256,
                    sizeBytes: validated.sizeBytes,
                    contentType: validated.detectedMimeType,
                  });
                }
                const row = {
                  id: newAttachmentId,
                  cardId: matched.id,
                  blobSha256: validated.sha256,
                  filename: validated.sanitizedFilename,
                  detectedMimeType: validated.detectedMimeType,
                  sizeBytes: validated.sizeBytes,
                  createdBy: att.createdBy,
                  createdAt: new Date(att.createdAt),
                  deletedAt: deletedAtIso !== null ? new Date(deletedAtIso) : null,
                };
                newAttachmentRows.push(row);
                cardExistingAttachments.set(dedupeKey, {
                  ...row,
                  clientIdempotencyKey: null,
                });
              }

              if (newBlobRows.size > 0) {
                await tx
                  .insert(blobs)
                  .values(Array.from(newBlobRows.values()))
                  .onConflictDoNothing();
              }
              if (newAttachmentRows.length > 0) {
                await tx.insert(boardCardAttachments).values(newAttachmentRows);
                summary.attachmentsRestored += newAttachmentRows.length;
              }

              let eventKeys = existingEventKeysByCardId.get(matched.id);
              if (eventKeys === undefined) {
                eventKeys = new Set<string>();
                existingEventKeysByCardId.set(matched.id, eventKeys);
              }

              for (const ev of card.events) {
                const remappedBody = remapAttachmentEventBody(ev.kind, ev.body, attachmentIdMap);
                const key = eventDedupeKey(ev.kind, ev.actorName, remappedBody, ev.createdAt);
                if (!eventKeys.has(key)) {
                  await tx.insert(boardCardEvents).values({
                    id: createBoardCardEventId(),
                    cardId: matched.id,
                    actorType: ev.actorType,
                    actorName: ev.actorName,
                    kind: ev.kind,
                    body: remappedBody,
                    createdAt: new Date(ev.createdAt),
                  });
                  eventKeys.add(key);
                  summary.eventsCreated += 1;
                }
              }
            } else {
              await tx.insert(boardCards).values({
                id: targetCardId,
                boardId: existing.id,
                column: card.column,
                position: card.position,
                title: card.title,
                description: card.description,
                priority: card.priority,
                tags: [...card.tags],
                claimedBy: card.claimedBy,
                claimedAt: card.claimedAt ? new Date(card.claimedAt) : null,
                leaseExpiresAt: card.leaseExpiresAt ? new Date(card.leaseExpiresAt) : null,
                agentStatus: card.agentStatus,
                progressNote: card.progressNote,
                inputRequest: card.inputRequest,
                linkedArtifactIds: remappedLinks,
                externalLinks: [...card.externalLinks],
                specPhaseId: card.specPhaseId,
                blocked: card.blocked,
                blockedReason: card.blockedReason,
                blockedByCardIds: remappedBlockedBy,
                revision: card.revision ?? 1,
                workflowEvidence: card.workflowEvidence ?? null,
                deletedAt: card.deletedAt ? new Date(card.deletedAt) : null,
                createdAt: new Date(card.createdAt),
                updatedAt: new Date(card.updatedAt),
              });
              summary.cardsCreated += 1;

              await insertAttachmentsForNewCard(targetCardId, bIdx, cIdx, card.attachments);

              if (card.events.length > 0) {
                await tx.insert(boardCardEvents).values(
                  card.events.map((ev) => ({
                    id: createBoardCardEventId(),
                    cardId: targetCardId,
                    actorType: ev.actorType,
                    actorName: ev.actorName,
                    kind: ev.kind,
                    body: remapAttachmentEventBody(ev.kind, ev.body, attachmentIdMap),
                    createdAt: new Date(ev.createdAt),
                  })),
                );
                summary.eventsCreated += card.events.length;
              }

              if (card.approvals.length > 0) {
                await tx.insert(boardCardApprovals).values(
                  card.approvals.map((apr) => ({
                    id: createBoardCardApprovalId(),
                    boardId: existing.id,
                    cardId: targetCardId,
                    fromLaneId: apr.fromLaneId,
                    toLaneId: apr.toLaneId,
                    scope: apr.scope,
                    decision: apr.decision,
                    approverType: apr.approverType,
                    approverId: apr.approverId,
                    approverName: apr.approverName,
                    cardRevision: apr.cardRevision,
                    commitSha: apr.commitSha,
                    evidence: apr.evidence,
                    stale: apr.stale,
                    staleReason: apr.staleReason,
                    createdAt: new Date(apr.createdAt),
                  })),
                );
              }
            }
          }

          continue;
        }

        // create_copy (on conflict) or no conflict -> create new board
        const isCopy = existing !== undefined;
        let finalTitle = board.title;
        if (isCopy) {
          const scopeKey = remappedFolderId ?? "";
          const siblingTitles = boardSiblingTitles.get(scopeKey) ?? new Set<string>();
          finalTitle = makeUniqueImportedName(board.title, siblingTitles, 200);
        }

        let resolvedSlug: string | null = null;
        if (isCopy) {
          if (board.slug !== null) {
            warnings.push(
              `Board "${board.title}" was imported as copy "${finalTitle}" without preserving slug "${board.slug}".`,
            );
          }
        } else if (board.slug !== null) {
          if (!usedBoardSlugs.has(board.slug)) {
            resolvedSlug = board.slug;
            usedBoardSlugs.add(board.slug);
          } else {
            warnings.push(
              `Board "${board.title}" slug "${board.slug}" is already in use; imported without slug.`,
            );
          }
        }

        const newBoardId = createBoardId();
        const [insertedBoard] = await tx
          .insert(boards)
          .values({
            id: newBoardId,
            workspaceId,
            ownerId: actorId,
            folderId: remappedFolderId,
            title: finalTitle,
            description: board.description,
            specArtifactId: remappedSpecArtifactId,
            visibility: board.visibility,
            slug: resolvedSlug,
            workflowConfig: board.workflow ?? null,
            deletedAt: board.deletedAt ? new Date(board.deletedAt) : null,
            createdAt: new Date(board.createdAt),
            updatedAt: new Date(board.updatedAt),
          })
          .returning();

        if (insertedBoard !== undefined) {
          trackBoard(insertedBoard);
        }
        boardIdMap.set(board.id, newBoardId);
        summary.boardsCreated += 1;

        // Pre-allocate IDs for all cards on this board so blockedByCardIds remaps cleanly
        for (const card of board.cards) {
          cardIdMap.set(card.id, createBoardCardId());
        }

        for (let cIdx = 0; cIdx < board.cards.length; cIdx += 1) {
          const card = board.cards[cIdx];
          if (card === undefined) {
            continue;
          }
          const newCardId = cardIdMap.get(card.id);
          if (newCardId === undefined) {
            continue;
          }
          const remappedLinks = remapLinkedArtifacts(card.linkedArtifactIds);
          const remappedBlockedBy = remapBlockedByCards(card.blockedByCardIds, newCardId);

          await tx.insert(boardCards).values({
            id: newCardId,
            boardId: newBoardId,
            column: card.column,
            position: card.position,
            title: card.title,
            description: card.description,
            priority: card.priority,
            tags: [...card.tags],
            claimedBy: card.claimedBy,
            claimedAt: card.claimedAt ? new Date(card.claimedAt) : null,
            leaseExpiresAt: card.leaseExpiresAt ? new Date(card.leaseExpiresAt) : null,
            agentStatus: card.agentStatus,
            progressNote: card.progressNote,
            inputRequest: card.inputRequest,
            linkedArtifactIds: remappedLinks,
            externalLinks: [...card.externalLinks],
            specPhaseId: card.specPhaseId,
            blocked: card.blocked,
            blockedReason: card.blockedReason,
            blockedByCardIds: remappedBlockedBy,
            revision: card.revision ?? 1,
            workflowEvidence: card.workflowEvidence ?? null,
            deletedAt: card.deletedAt ? new Date(card.deletedAt) : null,
            createdAt: new Date(card.createdAt),
            updatedAt: new Date(card.updatedAt),
          });
          summary.cardsCreated += 1;

          await insertAttachmentsForNewCard(newCardId, bIdx, cIdx, card.attachments);

          if (card.events.length > 0) {
            await tx.insert(boardCardEvents).values(
              card.events.map((ev) => ({
                id: createBoardCardEventId(),
                cardId: newCardId,
                actorType: ev.actorType,
                actorName: ev.actorName,
                kind: ev.kind,
                body: remapAttachmentEventBody(ev.kind, ev.body, attachmentIdMap),
                createdAt: new Date(ev.createdAt),
              })),
            );
            summary.eventsCreated += card.events.length;
          }

          if (card.approvals.length > 0) {
            await tx.insert(boardCardApprovals).values(
              card.approvals.map((apr) => ({
                id: createBoardCardApprovalId(),
                boardId: newBoardId,
                cardId: newCardId,
                fromLaneId: apr.fromLaneId,
                toLaneId: apr.toLaneId,
                scope: apr.scope,
                decision: apr.decision,
                approverType: apr.approverType,
                approverId: apr.approverId,
                approverName: apr.approverName,
                cardRevision: apr.cardRevision,
                commitSha: apr.commitSha,
                evidence: apr.evidence,
                stale: apr.stale,
                staleReason: apr.staleReason,
                createdAt: new Date(apr.createdAt),
              })),
            );
          }
        }
      }
    });

    return backupImportResponseSchema.parse({
      conflictPolicy,
      sourceWorkspace: manifest.workspace,
      summary,
      idMaps: {
        folders: Object.fromEntries(folderIdMap),
        artifacts: Object.fromEntries(artifactIdMap),
        versions: Object.fromEntries(versionIdMap),
        boards: Object.fromEntries(boardIdMap),
        cards: Object.fromEntries(cardIdMap),
        attachments: Object.fromEntries(attachmentIdMap),
      },
      warnings,
    });
  }
}
