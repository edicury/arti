import {
  type ArtiDb,
  type ArtifactFileRow,
  type ArtifactRow,
  type ArtifactVersionRow,
  artifactFiles,
  artifacts,
  artifactVersions,
  auditEvents,
  blobs,
  folders,
} from "@arti/db";
import {
  type Artifact,
  type ArtifactFile,
  type ArtifactMimeType,
  type ArtifactVersion,
  type CursorPage,
  computeVersionTreeHash,
  createArtifactId,
  createAuditEventId,
  createVersionId,
  DEFAULT_ENTRYPOINTS,
  normalizeVfsPath,
  VfsPathError,
  type Visibility,
  validateVfsFileMap,
} from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { and, asc, desc, eq, gt, ilike, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { ApiConfig } from "../config.js";
import { notFound, payloadTooLarge, validationError } from "../errors.js";

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  ".tsx": "text/tsx",
  ".ts": "text/typescript",
  ".jsx": "text/jsx",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".htm": "text/html",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".mdx": "text/mdx",
  ".mmd": "text/vnd.mermaid",
  ".mermaid": "text/vnd.mermaid",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".py": "text/x-python",
  ".go": "text/x-go",
  ".rs": "text/x-rust",
  ".java": "text/x-java",
  ".c": "text/x-c",
  ".cpp": "text/x-c++",
  ".h": "text/x-c",
  ".sh": "text/x-shellscript",
  ".sql": "text/x-sql",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
  ".toml": "application/toml",
  ".txt": "text/plain",
};

export function inferFileMimeType(filePath: string, fallbackMimeType: string): string {
  const lower = filePath.toLowerCase();
  const dotIndex = lower.lastIndexOf(".");
  if (dotIndex >= 0) {
    const ext = lower.slice(dotIndex);
    const mapped = EXTENSION_MIME_TYPES[ext];
    if (mapped !== undefined) {
      return mapped;
    }
  }
  return fallbackMimeType;
}

export function normalizePathOrThrow(rawPath: string): string {
  try {
    return normalizeVfsPath(rawPath);
  } catch (err) {
    if (err instanceof VfsPathError) {
      throw validationError(err.message);
    }
    throw err;
  }
}

export function validateFileMapOrThrow<T>(files: Readonly<Record<string, T>>): Record<string, T> {
  try {
    return validateVfsFileMap(files);
  } catch (err) {
    if (err instanceof VfsPathError) {
      throw validationError(err.message);
    }
    throw err;
  }
}

export function mapArtifactRow(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    ownerId: row.ownerId,
    title: row.title,
    description: row.description,
    mimeType: row.mimeType as ArtifactMimeType,
    entrypoint: row.entrypoint,
    visibility: row.visibility as Visibility,
    tags: row.tags,
    folderId: row.folderId ?? null,
    latestVersionNumber: row.latestVersionNumber,
    latestVersionId: row.latestVersionId,
    slug: row.slug,
    publishedVersionId: row.publishedVersionId,
    forkCount: row.forkCount,
    forkedFromArtifactId: row.forkedFromArtifactId,
    forkedFromVersionId: row.forkedFromVersionId,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapVersionRow(row: ArtifactVersionRow): ArtifactVersion {
  return {
    id: row.id,
    artifactId: row.artifactId,
    versionNumber: row.versionNumber,
    parentVersionId: row.parentVersionId,
    treeHash: row.treeHash.trim(),
    changeSummary: row.changeSummary,
    totalBytes: row.totalBytes,
    fileCount: row.fileCount,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapFileRow(row: ArtifactFileRow): ArtifactFile {
  return {
    versionId: row.versionId,
    path: row.path,
    blobSha256: row.blobSha256.trim(),
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
  };
}

function escapeLikePattern(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

interface ListCursorPayload {
  readonly v: string;
  readonly id: string;
}

function encodeCursor(payload: ListCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(raw: string): ListCursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "v" in parsed &&
      "id" in parsed &&
      typeof (parsed as { v: unknown }).v === "string" &&
      typeof (parsed as { id: unknown }).id === "string" &&
      (parsed as { id: string }).id.length > 0
    ) {
      return {
        v: (parsed as { v: string }).v,
        id: (parsed as { id: string }).id,
      };
    }
  } catch {
    // Handled below
  }
  throw validationError("Invalid pagination cursor");
}

export interface ArtifactServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly config: ApiConfig;
}

export interface CreateArtifactInput {
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint?: string | undefined;
  readonly visibility?: Visibility | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly folderId?: string | null | undefined;
  readonly content?: string | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
  readonly changeSummary?: string | null | undefined;
}

export interface CreateArtifactParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly input: CreateArtifactInput;
}

export interface CreateArtifactResult {
  readonly artifact: Artifact;
  readonly version: ArtifactVersion;
  readonly files: ArtifactFile[];
}

export type ArtifactSortField = "updatedAt" | "createdAt" | "title";
export type SortOrder = "asc" | "desc";

export interface ListArtifactsQuery {
  readonly q?: string | undefined;
  readonly mimeType?: ArtifactMimeType | undefined;
  readonly tag?: string | undefined;
  readonly visibility?: Visibility | undefined;
  readonly folderId?: string | undefined;
  readonly sort?: ArtifactSortField | undefined;
  readonly order?: SortOrder | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface ListArtifactsParams {
  readonly workspaceId: string;
  readonly query: ListArtifactsQuery;
}

export interface GetArtifactParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly includeFiles?: boolean | undefined;
}

export interface GetArtifactResult {
  readonly artifact: Artifact;
  readonly latestVersion: ArtifactVersion | null;
  readonly files?: ArtifactFile[];
}

export interface UpdateArtifactInput {
  readonly title?: string | undefined;
  readonly description?: string | null | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly visibility?: Visibility | undefined;
  readonly folderId?: string | null | undefined;
}

export interface UpdateArtifactParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly input: UpdateArtifactInput;
}

export interface DeleteArtifactParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
}

interface PreparedBlobFile {
  readonly path: string;
  readonly blobSha256: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export class ArtifactService {
  private readonly db: ArtiDb;
  private readonly storage: StorageAdapter;
  private readonly config: ApiConfig;

  constructor(deps: ArtifactServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.config = deps.config;
  }

  private async assertFolderExists(workspaceId: string, folderId: string): Promise<void> {
    const rows = await this.db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
      .limit(1);

    if (rows[0] === undefined) {
      throw notFound("Folder not found");
    }
  }

  async createArtifact(params: CreateArtifactParams): Promise<CreateArtifactResult> {
    const { workspaceId, actorId, input } = params;

    if (input.folderId !== undefined && input.folderId !== null) {
      await this.assertFolderExists(workspaceId, input.folderId);
    }

    if (input.content !== undefined && input.files !== undefined) {
      throw validationError("Provide either 'content' or 'files', not both");
    }
    if (input.content === undefined && input.files === undefined) {
      throw validationError("Either 'content' or 'files' is required");
    }

    let normalizedFiles: Record<string, string>;
    let entrypoint: string;

    if (input.content !== undefined) {
      entrypoint =
        input.entrypoint !== undefined
          ? normalizePathOrThrow(input.entrypoint)
          : DEFAULT_ENTRYPOINTS[input.mimeType];
      normalizedFiles = { [entrypoint]: input.content };
    } else {
      normalizedFiles = validateFileMapOrThrow(input.files ?? {});
      const paths = Object.keys(normalizedFiles).sort();
      if (paths.length === 0) {
        throw validationError("Artifact must contain at least one file");
      }

      if (input.entrypoint !== undefined) {
        entrypoint = normalizePathOrThrow(input.entrypoint);
        if (!Object.hasOwn(normalizedFiles, entrypoint)) {
          throw validationError(`Entrypoint "${entrypoint}" does not exist in files`);
        }
      } else {
        const defaultEntry = DEFAULT_ENTRYPOINTS[input.mimeType];
        const firstPath = paths[0];
        if (Object.hasOwn(normalizedFiles, defaultEntry)) {
          entrypoint = defaultEntry;
        } else if (firstPath !== undefined) {
          entrypoint = firstPath;
        } else {
          throw validationError("Artifact must contain at least one file");
        }
      }
    }

    const entries = Object.entries(normalizedFiles).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    if (entries.length > this.config.maxFilesPerVersion) {
      throw payloadTooLarge(
        `Artifact exceeds maximum of ${this.config.maxFilesPerVersion} files per version`,
        {
          fileCount: entries.length,
          maxFilesPerVersion: this.config.maxFilesPerVersion,
        },
      );
    }

    const encoder = new TextEncoder();
    const encodedEntries: Array<{
      path: string;
      bytes: Uint8Array;
      mimeType: string;
    }> = [];
    let totalBytes = 0;

    for (const [filePath, content] of entries) {
      const bytes = encoder.encode(content);
      totalBytes += bytes.byteLength;
      encodedEntries.push({
        path: filePath,
        bytes,
        mimeType: inferFileMimeType(filePath, input.mimeType),
      });
    }

    if (totalBytes > this.config.maxArtifactBytes) {
      throw payloadTooLarge(
        `Artifact payload (${totalBytes} bytes) exceeds maximum of ${this.config.maxArtifactBytes} bytes`,
        {
          totalBytes,
          maxArtifactBytes: this.config.maxArtifactBytes,
        },
      );
    }

    // Atomic version commit invariant: write blobs to StorageAdapter BEFORE DB transaction.
    const preparedFiles: PreparedBlobFile[] = [];
    const uniqueBlobs = new Map<
      string,
      { sha256: string; sizeBytes: number; contentType: string }
    >();

    for (const item of encodedEntries) {
      const putResult = await this.storage.putBlob(item.bytes, item.mimeType);
      preparedFiles.push({
        path: item.path,
        blobSha256: putResult.sha256,
        sizeBytes: putResult.sizeBytes,
        mimeType: item.mimeType,
      });
      if (!uniqueBlobs.has(putResult.sha256)) {
        uniqueBlobs.set(putResult.sha256, {
          sha256: putResult.sha256,
          sizeBytes: putResult.sizeBytes,
          contentType: item.mimeType,
        });
      }
    }

    const treeHash = computeVersionTreeHash(
      preparedFiles.map((file) => ({ path: file.path, blobSha256: file.blobSha256 })),
    );

    const artifactId = createArtifactId();
    const versionId = createVersionId();
    const now = new Date();
    const visibility: Visibility = input.visibility ?? "private";
    const tags = input.tags !== undefined ? [...input.tags] : [];
    const description = input.description ?? null;
    const changeSummary = input.changeSummary ?? "Initial version";

    const result = await this.db.transaction(async (tx) => {
      if (uniqueBlobs.size > 0) {
        await tx.insert(blobs).values(Array.from(uniqueBlobs.values())).onConflictDoNothing();
      }

      const [artifactRow] = await tx
        .insert(artifacts)
        .values({
          id: artifactId,
          workspaceId,
          folderId: input.folderId ?? null,
          ownerId: actorId,
          title: input.title,
          description,
          mimeType: input.mimeType,
          entrypoint,
          visibility,
          tags,
          latestVersionNumber: 1,
          latestVersionId: versionId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const [versionRow] = await tx
        .insert(artifactVersions)
        .values({
          id: versionId,
          artifactId,
          versionNumber: 1,
          parentVersionId: null,
          treeHash,
          changeSummary,
          totalBytes,
          fileCount: preparedFiles.length,
          createdBy: actorId,
          createdAt: now,
        })
        .returning();

      const fileRows = await tx
        .insert(artifactFiles)
        .values(
          preparedFiles.map((file) => ({
            versionId,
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
        action: "artifact.created",
        resourceType: "artifact",
        resourceId: artifactId,
        metadata: {
          versionId,
          versionNumber: 1,
          mimeType: input.mimeType,
          fileCount: preparedFiles.length,
          totalBytes,
        },
        createdAt: now,
      });

      if (artifactRow === undefined || versionRow === undefined) {
        throw new Error("Failed to persist artifact and initial version");
      }

      return {
        artifact: mapArtifactRow(artifactRow),
        version: mapVersionRow(versionRow),
        files: fileRows
          .map(mapFileRow)
          .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
      };
    });

    return result;
  }

  async listArtifacts(params: ListArtifactsParams): Promise<CursorPage<Artifact>> {
    const { workspaceId, query } = params;
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const sort: ArtifactSortField = query.sort ?? "updatedAt";
    const order: SortOrder = query.order ?? (sort === "title" ? "asc" : "desc");

    const conditions: SQL[] = [eq(artifacts.workspaceId, workspaceId), isNull(artifacts.deletedAt)];

    if (query.q !== undefined && query.q.trim().length > 0) {
      const pattern = `%${escapeLikePattern(query.q.trim())}%`;
      const searchCondition = or(
        ilike(artifacts.title, pattern),
        ilike(artifacts.description, pattern),
      );
      if (searchCondition !== undefined) {
        conditions.push(searchCondition);
      }
    }

    if (query.mimeType !== undefined) {
      conditions.push(eq(artifacts.mimeType, query.mimeType));
    }

    if (query.visibility !== undefined) {
      conditions.push(eq(artifacts.visibility, query.visibility));
    }

    if (query.folderId === "root") {
      conditions.push(isNull(artifacts.folderId));
    } else if (query.folderId !== undefined) {
      conditions.push(eq(artifacts.folderId, query.folderId));
    }

    if (query.tag !== undefined && query.tag.length > 0) {
      conditions.push(sql`${artifacts.tags} @> ${JSON.stringify([query.tag])}::jsonb`);
    }

    if (query.cursor !== undefined && query.cursor.length > 0) {
      const cursor = decodeCursor(query.cursor);
      const cmp = order === "asc" ? gt : lt;

      if (sort === "title") {
        const cursorCond = or(
          cmp(artifacts.title, cursor.v),
          and(eq(artifacts.title, cursor.v), cmp(artifacts.id, cursor.id)),
        );
        if (cursorCond !== undefined) {
          conditions.push(cursorCond);
        }
      } else {
        const cursorDate = new Date(cursor.v);
        if (Number.isNaN(cursorDate.getTime())) {
          throw validationError("Invalid pagination cursor timestamp");
        }
        const dateCol = sort === "createdAt" ? artifacts.createdAt : artifacts.updatedAt;
        const cursorCond = or(
          cmp(dateCol, cursorDate),
          and(eq(dateCol, cursorDate), cmp(artifacts.id, cursor.id)),
        );
        if (cursorCond !== undefined) {
          conditions.push(cursorCond);
        }
      }
    }

    const orderFn = order === "asc" ? asc : desc;
    const sortCol =
      sort === "title"
        ? artifacts.title
        : sort === "createdAt"
          ? artifacts.createdAt
          : artifacts.updatedAt;

    const rows = await this.db
      .select()
      .from(artifacts)
      .where(and(...conditions))
      .orderBy(orderFn(sortCol), orderFn(artifacts.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = pageRows.map(mapArtifactRow);

    let nextCursor: string | null = null;
    if (hasMore) {
      const last = pageRows[pageRows.length - 1];
      if (last !== undefined) {
        const cursorValue =
          sort === "title"
            ? last.title
            : sort === "createdAt"
              ? last.createdAt.toISOString()
              : last.updatedAt.toISOString();
        nextCursor = encodeCursor({ v: cursorValue, id: last.id });
      }
    }

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  async getArtifact(params: GetArtifactParams): Promise<GetArtifactResult> {
    const { workspaceId, artifactId, includeFiles = false } = params;

    const artifactRows = await this.db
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

    const artifactRow = artifactRows[0];
    if (artifactRow === undefined) {
      throw notFound(`Artifact "${artifactId}" not found`);
    }

    let latestVersion: ArtifactVersion | null = null;
    let files: ArtifactFile[] | undefined;

    if (artifactRow.latestVersionId !== null) {
      const versionRows = await this.db
        .select()
        .from(artifactVersions)
        .where(eq(artifactVersions.id, artifactRow.latestVersionId))
        .limit(1);

      const versionRow = versionRows[0];
      if (versionRow !== undefined) {
        latestVersion = mapVersionRow(versionRow);

        if (includeFiles) {
          const fileRows = await this.db
            .select()
            .from(artifactFiles)
            .where(eq(artifactFiles.versionId, versionRow.id))
            .orderBy(asc(artifactFiles.path));
          files = fileRows.map(mapFileRow);
        }
      }
    } else if (includeFiles) {
      files = [];
    }

    const artifact = mapArtifactRow(artifactRow);
    if (files !== undefined) {
      return { artifact, latestVersion, files };
    }
    return { artifact, latestVersion };
  }

  async updateArtifact(params: UpdateArtifactParams): Promise<Artifact> {
    const { workspaceId, actorId, artifactId, input } = params;

    const existingRows = await this.db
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

    if (existingRows[0] === undefined) {
      throw notFound(`Artifact "${artifactId}" not found`);
    }

    const now = new Date();
    const updates: Partial<typeof artifacts.$inferInsert> = {
      updatedAt: now,
    };

    if (input.title !== undefined) {
      updates.title = input.title;
    }
    if (input.description !== undefined) {
      updates.description = input.description;
    }
    if (input.tags !== undefined) {
      updates.tags = [...input.tags];
    }
    if (input.visibility !== undefined) {
      updates.visibility = input.visibility;
    }
    if (input.folderId !== undefined) {
      if (input.folderId !== null) {
        await this.assertFolderExists(workspaceId, input.folderId);
      }
      updates.folderId = input.folderId;
    }

    const updated = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(artifacts)
        .set(updates)
        .where(
          and(
            eq(artifacts.id, artifactId),
            eq(artifacts.workspaceId, workspaceId),
            isNull(artifacts.deletedAt),
          ),
        )
        .returning();

      if (row === undefined) {
        throw notFound(`Artifact "${artifactId}" not found`);
      }

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "artifact.updated",
        resourceType: "artifact",
        resourceId: artifactId,
        metadata: {
          updatedFields: Object.keys(updates).filter((key) => key !== "updatedAt"),
        },
        createdAt: now,
      });

      return mapArtifactRow(row);
    });

    return updated;
  }

  async deleteArtifact(params: DeleteArtifactParams): Promise<void> {
    const { workspaceId, actorId, artifactId } = params;
    const now = new Date();

    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(artifacts)
        .set({
          deletedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(artifacts.id, artifactId),
            eq(artifacts.workspaceId, workspaceId),
            isNull(artifacts.deletedAt),
          ),
        )
        .returning({ id: artifacts.id });

      if (row === undefined) {
        throw notFound(`Artifact "${artifactId}" not found`);
      }

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "artifact.deleted",
        resourceType: "artifact",
        resourceId: artifactId,
        metadata: {},
        createdAt: now,
      });
    });
  }
}
