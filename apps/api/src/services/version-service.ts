import {
  type ArtiDb,
  type ArtifactRow,
  artifactFiles,
  artifacts,
  artifactVersions,
  auditEvents,
  blobs,
} from "@arti/db";
import {
  type Artifact,
  type ArtifactAssetMimeType,
  type ArtifactFile,
  type ArtifactVersion,
  computeVersionTreeHash,
  createArtifactId,
  createAuditEventId,
  createVersionId,
  isArtifactAssetMimeType,
  type Visibility,
} from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { ApiConfig } from "../config.js";
import { conflict, notFound, payloadTooLarge, validationError } from "../errors.js";
import {
  inferFileMimeType,
  mapArtifactRow,
  mapFileRow,
  mapVersionRow,
  normalizePathOrThrow,
  validateFileMapOrThrow,
} from "./artifact-service.js";

const VERSION_NUMBER_RE = /^v?(\d+)$/i;

export type VersionRef = number | string;

export interface VersionServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly config: ApiConfig;
}

export interface ListVersionsParams {
  readonly workspaceId: string;
  readonly artifactId: string;
}

export interface ResolveVersionParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly versionRef: VersionRef;
}

export interface GetVersionParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly versionRef: VersionRef;
}

export interface VersionWithFiles {
  readonly version: ArtifactVersion;
  readonly files: ArtifactFile[];
}

export interface GetVersionFileParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly versionRef: VersionRef;
  readonly rawPath: string;
}

export interface VersionFileContent {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface CreateVersionInput {
  readonly content?: string | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
  readonly upsertFiles?: Readonly<Record<string, string>> | undefined;
  readonly deleteFiles?: readonly string[] | undefined;
  readonly baseVersion?: number | undefined;
  readonly changeSummary?: string | null | undefined;
}

export interface AssetUpsert {
  readonly bytes: Uint8Array;
  readonly mimeType: ArtifactAssetMimeType;
}

export interface CreateVersionParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly input: CreateVersionInput;
  /**
   * Binary files to add or replace, keyed by normalized path. Only for trusted internal callers
   * that have already validated the bytes, so it is kept out of `input`, which holds request JSON.
   */
  readonly assetUpserts?: ReadonlyMap<string, AssetUpsert> | undefined;
  readonly ifMatchVersion?: number | undefined;
}

export interface RestoreVersionParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly targetVersion: VersionRef;
  readonly changeSummary?: string | null | undefined;
}

export interface ForkArtifactParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly versionRef?: VersionRef | undefined;
  readonly title?: string | undefined;
  readonly visibility?: Visibility | undefined;
}

export interface ForkArtifactResult {
  readonly artifact: Artifact;
  readonly version: ArtifactVersion;
  readonly files: ArtifactFile[];
}

interface TreeFileSpec {
  readonly path: string;
  readonly blobSha256: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export class VersionService {
  private readonly db: ArtiDb;
  private readonly storage: StorageAdapter;
  private readonly config: ApiConfig;

  constructor(deps: VersionServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.config = deps.config;
  }

  private async getActiveArtifactRow(
    workspaceId: string,
    artifactId: string,
  ): Promise<ArtifactRow> {
    const rows = await this.db
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.id, artifactId),
          eq(artifacts.workspaceId, workspaceId),
          isNull(artifacts.deletedAt),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      throw notFound(`Artifact "${artifactId}" not found`);
    }
    return row;
  }

  async listVersions(params: ListVersionsParams): Promise<ArtifactVersion[]> {
    const { workspaceId, artifactId } = params;
    await this.getActiveArtifactRow(workspaceId, artifactId);

    const rows = await this.db
      .select()
      .from(artifactVersions)
      .where(eq(artifactVersions.artifactId, artifactId))
      .orderBy(desc(artifactVersions.versionNumber));

    return rows.map(mapVersionRow);
  }

  async resolveVersion(params: ResolveVersionParams): Promise<ArtifactVersion> {
    const { workspaceId, artifactId, versionRef } = params;
    const artifact = await this.getActiveArtifactRow(workspaceId, artifactId);

    if (typeof versionRef === "number") {
      if (!Number.isInteger(versionRef) || versionRef < 1) {
        throw validationError(`Invalid version number: ${versionRef}`);
      }
      const rows = await this.db
        .select()
        .from(artifactVersions)
        .where(
          and(
            eq(artifactVersions.artifactId, artifactId),
            eq(artifactVersions.versionNumber, versionRef),
          ),
        )
        .limit(1);

      const row = rows[0];
      if (row === undefined) {
        throw notFound(`Version v${versionRef} not found for artifact "${artifactId}"`);
      }
      return mapVersionRow(row);
    }

    const trimmed = versionRef.trim();
    if (trimmed === "latest") {
      if (artifact.latestVersionId === null) {
        throw notFound(`Artifact "${artifactId}" has no versions`);
      }
      const rows = await this.db
        .select()
        .from(artifactVersions)
        .where(
          and(
            eq(artifactVersions.artifactId, artifactId),
            eq(artifactVersions.id, artifact.latestVersionId),
          ),
        )
        .limit(1);

      const row = rows[0];
      if (row === undefined) {
        throw notFound(`Latest version not found for artifact "${artifactId}"`);
      }
      return mapVersionRow(row);
    }

    if (trimmed.startsWith("ver_")) {
      const rows = await this.db
        .select()
        .from(artifactVersions)
        .where(and(eq(artifactVersions.artifactId, artifactId), eq(artifactVersions.id, trimmed)))
        .limit(1);

      const row = rows[0];
      if (row === undefined) {
        throw notFound(`Version "${trimmed}" not found for artifact "${artifactId}"`);
      }
      return mapVersionRow(row);
    }

    const match = VERSION_NUMBER_RE.exec(trimmed);
    if (match !== null && match[1] !== undefined) {
      const parsedNumber = Number.parseInt(match[1], 10);
      if (!Number.isInteger(parsedNumber) || parsedNumber < 1) {
        throw validationError(`Invalid version reference: "${versionRef}"`);
      }
      const rows = await this.db
        .select()
        .from(artifactVersions)
        .where(
          and(
            eq(artifactVersions.artifactId, artifactId),
            eq(artifactVersions.versionNumber, parsedNumber),
          ),
        )
        .limit(1);

      const row = rows[0];
      if (row === undefined) {
        throw notFound(`Version "${versionRef}" not found for artifact "${artifactId}"`);
      }
      return mapVersionRow(row);
    }

    throw validationError(`Invalid version reference: "${versionRef}"`);
  }

  async getVersion(params: GetVersionParams): Promise<VersionWithFiles> {
    const version = await this.resolveVersion(params);
    const fileRows = await this.db
      .select()
      .from(artifactFiles)
      .where(eq(artifactFiles.versionId, version.id))
      .orderBy(asc(artifactFiles.path));

    return {
      version,
      files: fileRows.map(mapFileRow),
    };
  }

  async getVersionFile(params: GetVersionFileParams): Promise<VersionFileContent> {
    const normalizedPath = normalizePathOrThrow(params.rawPath);
    const version = await this.resolveVersion({
      workspaceId: params.workspaceId,
      artifactId: params.artifactId,
      versionRef: params.versionRef,
    });

    const rows = await this.db
      .select()
      .from(artifactFiles)
      .where(and(eq(artifactFiles.versionId, version.id), eq(artifactFiles.path, normalizedPath)))
      .limit(1);

    const fileRow = rows[0];
    if (fileRow === undefined) {
      throw notFound(`File "${normalizedPath}" not found in version v${version.versionNumber}`);
    }

    const sha256 = fileRow.blobSha256.trim();
    const bytes = await this.storage.getBlob(sha256);
    if (bytes === null) {
      throw notFound(`Blob content for "${normalizedPath}" not found in storage`);
    }

    return {
      path: fileRow.path,
      bytes,
      sha256,
      mimeType: fileRow.mimeType,
      sizeBytes: fileRow.sizeBytes,
    };
  }

  private async loadVersionTree(versionId: string | null): Promise<Map<string, TreeFileSpec>> {
    const tree = new Map<string, TreeFileSpec>();
    if (versionId === null) {
      return tree;
    }
    const rows = await this.db
      .select()
      .from(artifactFiles)
      .where(eq(artifactFiles.versionId, versionId));
    for (const row of rows) {
      tree.set(row.path, {
        path: row.path,
        blobSha256: row.blobSha256.trim(),
        sizeBytes: row.sizeBytes,
        mimeType: row.mimeType,
      });
    }
    return tree;
  }

  async createVersion(params: CreateVersionParams): Promise<VersionWithFiles> {
    const { workspaceId, actorId, artifactId, input, assetUpserts, ifMatchVersion } = params;
    const artifact = await this.getActiveArtifactRow(workspaceId, artifactId);

    if (
      input.baseVersion !== undefined &&
      ifMatchVersion !== undefined &&
      input.baseVersion !== ifMatchVersion
    ) {
      throw conflict("Conflicting baseVersion and If-Match version headers", {
        baseVersion: input.baseVersion,
        ifMatchVersion,
      });
    }

    const expectedBase = input.baseVersion ?? ifMatchVersion;
    if (expectedBase !== undefined && expectedBase !== artifact.latestVersionNumber) {
      throw conflict(
        `Version conflict: expected base version ${expectedBase}, but latest is ${artifact.latestVersionNumber}`,
        {
          expectedVersion: expectedBase,
          currentVersion: artifact.latestVersionNumber,
        },
      );
    }

    const isSnapshot = input.content !== undefined || input.files !== undefined;
    const isPatch =
      input.upsertFiles !== undefined ||
      input.deleteFiles !== undefined ||
      assetUpserts !== undefined;

    if (isSnapshot && isPatch) {
      throw validationError(
        "Cannot combine snapshot fields ('content'/'files') with patch fields ('upsertFiles'/'deleteFiles')",
      );
    }
    if (!isSnapshot && !isPatch) {
      throw validationError(
        "Provide either snapshot ('content' or 'files') or patch ('upsertFiles'/'deleteFiles')",
      );
    }
    if (input.content !== undefined && input.files !== undefined) {
      throw validationError("Provide either 'content' or 'files', not both");
    }

    const encoder = new TextEncoder();
    const newFilesToWrite: Array<{ path: string; bytes: Uint8Array; mimeType: string }> = [];
    const preservedFiles = await this.loadVersionTree(artifact.latestVersionId);

    if (isSnapshot) {
      let normalizedFiles: Record<string, string>;
      if (input.content !== undefined) {
        normalizedFiles = { [artifact.entrypoint]: input.content };
      } else {
        normalizedFiles = validateFileMapOrThrow(input.files ?? {});
      }

      // Snapshots are text-only, so uploaded assets they cannot mention are carried over.
      const carriedByLower = new Map<string, string>();
      for (const [existingPath, file] of preservedFiles) {
        if (
          isArtifactAssetMimeType(file.mimeType) &&
          !Object.hasOwn(normalizedFiles, existingPath)
        ) {
          carriedByLower.set(existingPath.toLowerCase(), existingPath);
        } else {
          preservedFiles.delete(existingPath);
        }
      }

      for (const [filePath, content] of Object.entries(normalizedFiles)) {
        const carriedPath = carriedByLower.get(filePath.toLowerCase());
        if (carriedPath !== undefined) {
          throw validationError(
            `VFS path collision: "${filePath}" conflicts with uploaded asset "${carriedPath}"`,
          );
        }
        newFilesToWrite.push({
          path: filePath,
          bytes: encoder.encode(content),
          mimeType: inferFileMimeType(filePath, artifact.mimeType),
        });
      }
    } else {
      // Patch mode: start from current latest version files.
      if (input.deleteFiles !== undefined) {
        for (const rawDeletePath of input.deleteFiles) {
          const normalized = normalizePathOrThrow(rawDeletePath);
          preservedFiles.delete(normalized);
        }
      }

      if (input.upsertFiles !== undefined) {
        const normalizedUpserts = validateFileMapOrThrow(input.upsertFiles);

        // Check for case-insensitive collisions against preserved files that are not exact matches.
        const preservedLower = new Map<string, string>();
        for (const existingPath of preservedFiles.keys()) {
          preservedLower.set(existingPath.toLowerCase(), existingPath);
        }

        for (const [upsertPath, content] of Object.entries(normalizedUpserts)) {
          const existingSameLower = preservedLower.get(upsertPath.toLowerCase());
          if (existingSameLower !== undefined && existingSameLower !== upsertPath) {
            throw validationError(
              `VFS path collision: "${upsertPath}" conflicts with existing "${existingSameLower}"`,
            );
          }

          preservedFiles.delete(upsertPath);
          newFilesToWrite.push({
            path: upsertPath,
            bytes: encoder.encode(content),
            mimeType: inferFileMimeType(upsertPath, artifact.mimeType),
          });
        }
      }

      if (assetUpserts !== undefined) {
        const existingByLower = new Map(
          Array.from(preservedFiles.values(), (file) => [file.path.toLowerCase(), file] as const),
        );
        for (const [assetPath, asset] of assetUpserts) {
          const lower = assetPath.toLowerCase();
          if (lower === artifact.entrypoint.toLowerCase()) {
            throw validationError(
              `Asset path "${assetPath}" conflicts with the artifact entrypoint`,
            );
          }
          const existing = existingByLower.get(lower);
          if (
            existing !== undefined &&
            (existing.path !== assetPath || !isArtifactAssetMimeType(existing.mimeType))
          ) {
            throw validationError(
              `VFS path collision: "${assetPath}" conflicts with existing "${existing.path}"`,
            );
          }
          preservedFiles.delete(assetPath);
          newFilesToWrite.push({ path: assetPath, bytes: asset.bytes, mimeType: asset.mimeType });
        }
      }
    }

    let totalBytes = 0;
    let assetBytes = 0;
    let textFileCount = 0;
    const countFile = (sizeBytes: number, mimeType: string): void => {
      totalBytes += sizeBytes;
      if (isArtifactAssetMimeType(mimeType)) {
        assetBytes += sizeBytes;
      } else {
        textFileCount += 1;
      }
    };
    for (const preserved of preservedFiles.values()) {
      countFile(preserved.sizeBytes, preserved.mimeType);
    }
    for (const item of newFilesToWrite) {
      countFile(item.bytes.byteLength, item.mimeType);
    }

    const totalFileCount = preservedFiles.size + newFilesToWrite.length;
    // Uploaded assets are not content on their own: something must still render them.
    if (textFileCount === 0) {
      throw validationError("Version must contain at least one file");
    }
    if (totalFileCount > this.config.maxFilesPerVersion) {
      throw payloadTooLarge(
        `Version exceeds maximum of ${this.config.maxFilesPerVersion} files per version`,
        {
          fileCount: totalFileCount,
          maxFilesPerVersion: this.config.maxFilesPerVersion,
        },
      );
    }

    const textBytes = totalBytes - assetBytes;
    if (textBytes > this.config.maxArtifactBytes) {
      throw payloadTooLarge(
        `Version payload (${textBytes} bytes) exceeds maximum of ${this.config.maxArtifactBytes} bytes`,
        {
          totalBytes: textBytes,
          maxArtifactBytes: this.config.maxArtifactBytes,
        },
      );
    }
    // Checked only when adding assets, so lowering the limit never blocks text edits.
    if (assetUpserts !== undefined && assetBytes > this.config.maxArtifactAssetsTotalBytes) {
      throw payloadTooLarge(
        `Version assets (${assetBytes} bytes) exceed maximum of ${this.config.maxArtifactAssetsTotalBytes} bytes`,
        {
          assetBytes,
          maxArtifactAssetsTotalBytes: this.config.maxArtifactAssetsTotalBytes,
        },
      );
    }

    // Atomic version commit invariant: write new blobs to StorageAdapter BEFORE DB transaction.
    const uniqueNewBlobs = new Map<
      string,
      { sha256: string; sizeBytes: number; contentType: string }
    >();
    const finalTreeFiles: TreeFileSpec[] = Array.from(preservedFiles.values());

    for (const item of newFilesToWrite) {
      const putResult = await this.storage.putBlob(item.bytes, item.mimeType);
      finalTreeFiles.push({
        path: item.path,
        blobSha256: putResult.sha256,
        sizeBytes: putResult.sizeBytes,
        mimeType: item.mimeType,
      });
      if (!uniqueNewBlobs.has(putResult.sha256)) {
        uniqueNewBlobs.set(putResult.sha256, {
          sha256: putResult.sha256,
          sizeBytes: putResult.sizeBytes,
          contentType: item.mimeType,
        });
      }
    }

    finalTreeFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

    const treeHash = computeVersionTreeHash(
      finalTreeFiles.map((file) => ({ path: file.path, blobSha256: file.blobSha256 })),
    );

    const newVersionId = createVersionId();
    const nextVersionNumber = artifact.latestVersionNumber + 1;
    const now = new Date();

    return this.db.transaction(async (tx) => {
      const updatedArtifacts = await tx
        .update(artifacts)
        .set({
          latestVersionNumber: nextVersionNumber,
          latestVersionId: newVersionId,
          updatedAt: now,
        })
        .where(
          and(
            eq(artifacts.id, artifactId),
            eq(artifacts.workspaceId, workspaceId),
            isNull(artifacts.deletedAt),
            eq(artifacts.latestVersionNumber, artifact.latestVersionNumber),
          ),
        )
        .returning({ id: artifacts.id });

      if (updatedArtifacts.length === 0) {
        throw conflict("Concurrent version update detected; retry with latest baseVersion", {
          currentVersion: artifact.latestVersionNumber,
        });
      }

      if (uniqueNewBlobs.size > 0) {
        await tx.insert(blobs).values(Array.from(uniqueNewBlobs.values())).onConflictDoNothing();
      }

      const [versionRow] = await tx
        .insert(artifactVersions)
        .values({
          id: newVersionId,
          artifactId,
          versionNumber: nextVersionNumber,
          parentVersionId: artifact.latestVersionId,
          treeHash,
          changeSummary: input.changeSummary ?? null,
          totalBytes,
          fileCount: finalTreeFiles.length,
          createdBy: actorId,
          createdAt: now,
        })
        .returning();

      const fileRows = await tx
        .insert(artifactFiles)
        .values(
          finalTreeFiles.map((file) => ({
            versionId: newVersionId,
            path: file.path,
            blobSha256: file.blobSha256,
            sizeBytes: file.sizeBytes,
            mimeType: file.mimeType,
          })),
        )
        .returning();

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "version.created",
        resourceType: "artifact_version",
        resourceId: newVersionId,
        metadata: {
          artifactId,
          versionNumber: nextVersionNumber,
          fileCount: finalTreeFiles.length,
          totalBytes,
        },
        createdAt: now,
      });

      if (versionRow === undefined) {
        throw new Error("Failed to persist new artifact version");
      }

      return {
        version: mapVersionRow(versionRow),
        files: fileRows
          .map(mapFileRow)
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      };
    });
  }

  async restoreVersion(params: RestoreVersionParams): Promise<VersionWithFiles> {
    const { workspaceId, actorId, artifactId, targetVersion, changeSummary } = params;
    const artifact = await this.getActiveArtifactRow(workspaceId, artifactId);

    const { version: target, files: targetFiles } = await this.getVersion({
      workspaceId,
      artifactId,
      versionRef: targetVersion,
    });

    const newVersionId = createVersionId();
    const nextVersionNumber = artifact.latestVersionNumber + 1;
    const now = new Date();
    const summary = changeSummary ?? `Restored from v${target.versionNumber}`;

    // Never rewrite history: append version N + 1 reusing target blob references (zero duplication).
    return this.db.transaction(async (tx) => {
      const updatedArtifacts = await tx
        .update(artifacts)
        .set({
          latestVersionNumber: nextVersionNumber,
          latestVersionId: newVersionId,
          updatedAt: now,
        })
        .where(
          and(
            eq(artifacts.id, artifactId),
            eq(artifacts.workspaceId, workspaceId),
            isNull(artifacts.deletedAt),
            eq(artifacts.latestVersionNumber, artifact.latestVersionNumber),
          ),
        )
        .returning({ id: artifacts.id });

      if (updatedArtifacts.length === 0) {
        throw conflict("Concurrent version update detected during restore");
      }

      const [versionRow] = await tx
        .insert(artifactVersions)
        .values({
          id: newVersionId,
          artifactId,
          versionNumber: nextVersionNumber,
          parentVersionId: artifact.latestVersionId,
          treeHash: target.treeHash,
          changeSummary: summary,
          totalBytes: target.totalBytes,
          fileCount: target.fileCount,
          createdBy: actorId,
          createdAt: now,
        })
        .returning();

      const fileRows =
        targetFiles.length > 0
          ? await tx
              .insert(artifactFiles)
              .values(
                targetFiles.map((file) => ({
                  versionId: newVersionId,
                  path: file.path,
                  blobSha256: file.blobSha256,
                  sizeBytes: file.sizeBytes,
                  mimeType: file.mimeType,
                })),
              )
              .returning()
          : [];

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "version.restored",
        resourceType: "artifact_version",
        resourceId: newVersionId,
        metadata: {
          artifactId,
          restoredFromVersionId: target.id,
          restoredFromVersionNumber: target.versionNumber,
          versionNumber: nextVersionNumber,
        },
        createdAt: now,
      });

      if (versionRow === undefined) {
        throw new Error("Failed to persist restored artifact version");
      }

      return {
        version: mapVersionRow(versionRow),
        files: fileRows
          .map(mapFileRow)
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      };
    });
  }

  async forkArtifact(params: ForkArtifactParams): Promise<ForkArtifactResult> {
    const { workspaceId, actorId, artifactId, versionRef = "latest", title, visibility } = params;
    const sourceArtifact = await this.getActiveArtifactRow(workspaceId, artifactId);

    const { version: sourceVersion, files: sourceFiles } = await this.getVersion({
      workspaceId,
      artifactId,
      versionRef,
    });

    const newArtifactId = createArtifactId();
    const newVersionId = createVersionId();
    const now = new Date();
    const forkedTitle = title ?? `${sourceArtifact.title} (Fork)`;
    const forkedVisibility: Visibility = visibility ?? "private";

    // Zero-copy fork: reuse existing blob_sha256 references without writing storage objects.
    return this.db.transaction(async (tx) => {
      const [artifactRow] = await tx
        .insert(artifacts)
        .values({
          id: newArtifactId,
          workspaceId,
          ownerId: actorId,
          title: forkedTitle,
          description: sourceArtifact.description,
          mimeType: sourceArtifact.mimeType,
          entrypoint: sourceArtifact.entrypoint,
          visibility: forkedVisibility,
          tags: [...sourceArtifact.tags],
          latestVersionNumber: 1,
          latestVersionId: newVersionId,
          forkedFromArtifactId: sourceArtifact.id,
          forkedFromVersionId: sourceVersion.id,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const [versionRow] = await tx
        .insert(artifactVersions)
        .values({
          id: newVersionId,
          artifactId: newArtifactId,
          versionNumber: 1,
          parentVersionId: null,
          treeHash: sourceVersion.treeHash,
          changeSummary: `Forked from ${sourceArtifact.id} v${sourceVersion.versionNumber}`,
          totalBytes: sourceVersion.totalBytes,
          fileCount: sourceVersion.fileCount,
          createdBy: actorId,
          createdAt: now,
        })
        .returning();

      const fileRows =
        sourceFiles.length > 0
          ? await tx
              .insert(artifactFiles)
              .values(
                sourceFiles.map((file) => ({
                  versionId: newVersionId,
                  path: file.path,
                  blobSha256: file.blobSha256,
                  sizeBytes: file.sizeBytes,
                  mimeType: file.mimeType,
                })),
              )
              .returning()
          : [];

      await tx
        .update(artifacts)
        .set({
          forkCount: sql`${artifacts.forkCount} + 1`,
        })
        .where(eq(artifacts.id, sourceArtifact.id));

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "artifact.forked",
        resourceType: "artifact",
        resourceId: newArtifactId,
        metadata: {
          forkedFromArtifactId: sourceArtifact.id,
          forkedFromVersionId: sourceVersion.id,
          forkedFromVersionNumber: sourceVersion.versionNumber,
        },
        createdAt: now,
      });

      if (artifactRow === undefined || versionRow === undefined) {
        throw new Error("Failed to persist forked artifact");
      }

      return {
        artifact: mapArtifactRow(artifactRow),
        version: mapVersionRow(versionRow),
        files: fileRows
          .map(mapFileRow)
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      };
    });
  }
}
