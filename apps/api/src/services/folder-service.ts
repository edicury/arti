import { randomBytes } from "node:crypto";
import { type ArtiDb, artifacts, type FolderRow, folders } from "@arti/db";
import {
  type Artifact,
  createFolderId,
  type Folder,
  type FolderBreadcrumb,
  type FolderSummary,
  type GetFolderResponse,
  type PublicFolderItem,
  type PublicFolderResponse,
  type PublishFolderResponse,
  type Visibility,
  wouldCreateFolderCycle,
} from "@arti/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { badRequest, conflict, notFound } from "../errors.js";
import { mapArtifactRow } from "./artifact-service.js";

function generateFolderSlug(): string {
  return randomBytes(6).toString("hex");
}

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

export function mapFolderRow(row: FolderRow): Folder {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    parentId: row.parentId ?? null,
    name: row.name,
    slug: row.slug ?? null,
    visibility: row.visibility,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface FolderServiceDeps {
  readonly db: ArtiDb;
}

export interface CreateFolderParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly name: string;
  readonly parentId?: string | null | undefined;
  readonly visibility?: Visibility | undefined;
  readonly slug?: string | undefined;
}

export interface UpdateFolderParams {
  readonly workspaceId: string;
  readonly folderId: string;
  readonly name?: string | undefined;
  readonly parentId?: string | null | undefined;
  readonly visibility?: Visibility | undefined;
  readonly slug?: string | null | undefined;
}

export interface MoveFolderParams {
  readonly workspaceId: string;
  readonly folderId: string;
  readonly parentId: string | null;
}

export interface PublishFolderParams {
  readonly workspaceId: string;
  readonly folderId: string;
  readonly visibility?: "public" | "unlisted" | undefined;
  readonly slug?: string | undefined;
  readonly webOrigin: string;
}

export interface AssertArtifactInPublicFolderResult {
  readonly folder: Folder;
  readonly workspaceId: string;
  readonly artifact: Artifact;
}

export class FolderService {
  private readonly db: ArtiDb;

  constructor(deps: FolderServiceDeps) {
    this.db = deps.db;
  }

  private async getWorkspaceFolderRow(workspaceId: string, folderId: string): Promise<FolderRow> {
    const rows = await this.db
      .select()
      .from(folders)
      .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      throw notFound(`Folder "${folderId}" not found`);
    }
    return row;
  }

  private async assertSlugAvailable(slug: string, excludeFolderId?: string): Promise<void> {
    const condition =
      excludeFolderId !== undefined
        ? and(eq(folders.slug, slug), ne(folders.id, excludeFolderId))
        : eq(folders.slug, slug);

    const existing = await this.db
      .select({ id: folders.id })
      .from(folders)
      .where(condition)
      .limit(1);

    if (existing[0] !== undefined) {
      throw conflict("Folder slug is already in use", { slug });
    }
  }

  private async getArtifactCountsByFolderId(workspaceId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({
        folderId: artifacts.folderId,
        count: sql<number>`count(*)::int`,
      })
      .from(artifacts)
      .where(
        and(
          eq(artifacts.workspaceId, workspaceId),
          isNull(artifacts.deletedAt),
          isNotNull(artifacts.folderId),
        ),
      )
      .groupBy(artifacts.folderId);

    const counts = new Map<string, number>();
    for (const row of rows) {
      if (row.folderId !== null) {
        counts.set(row.folderId, Number(row.count));
      }
    }
    return counts;
  }

  private async collectDescendantFolders(
    workspaceId: string,
    rootFolderId: string,
  ): Promise<FolderRow[]> {
    const allFolders = await this.db
      .select()
      .from(folders)
      .where(eq(folders.workspaceId, workspaceId))
      .orderBy(asc(folders.name));

    const childrenByParent = new Map<string, FolderRow[]>();
    for (const folder of allFolders) {
      if (folder.parentId !== null) {
        const list = childrenByParent.get(folder.parentId);
        if (list !== undefined) {
          list.push(folder);
        } else {
          childrenByParent.set(folder.parentId, [folder]);
        }
      }
    }

    const descendants: FolderRow[] = [];
    const visited = new Set<string>([rootFolderId]);
    const queue: string[] = [rootFolderId];

    while (queue.length > 0) {
      const currentId = queue.shift();
      if (currentId === undefined) {
        continue;
      }
      const children = childrenByParent.get(currentId);
      if (children === undefined) {
        continue;
      }
      for (const child of children) {
        if (!visited.has(child.id)) {
          visited.add(child.id);
          descendants.push(child);
          queue.push(child.id);
        }
      }
    }

    descendants.sort((a, b) => a.name.localeCompare(b.name));
    return descendants;
  }

  async createFolder(params: CreateFolderParams): Promise<Folder> {
    const { workspaceId, actorId, name, parentId = null, visibility = "private", slug } = params;

    if (parentId !== null) {
      await this.getWorkspaceFolderRow(workspaceId, parentId);
    }

    if (slug !== undefined) {
      await this.assertSlugAvailable(slug);
    }

    const id = createFolderId();
    const now = new Date();

    try {
      const [row] = await this.db
        .insert(folders)
        .values({
          id,
          workspaceId,
          parentId,
          name,
          slug: slug ?? null,
          visibility,
          createdBy: actorId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (row === undefined) {
        throw new Error("Failed to create folder");
      }

      return mapFolderRow(row);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict("Folder slug is already in use", { slug });
      }
      throw err;
    }
  }

  async listFolders(workspaceId: string): Promise<FolderSummary[]> {
    const [folderRows, counts] = await Promise.all([
      this.db
        .select()
        .from(folders)
        .where(eq(folders.workspaceId, workspaceId))
        .orderBy(asc(folders.name)),
      this.getArtifactCountsByFolderId(workspaceId),
    ]);

    return folderRows.map((row) => ({
      ...mapFolderRow(row),
      artifactCount: counts.get(row.id) ?? 0,
    }));
  }

  async getFolder(workspaceId: string, folderId: string): Promise<GetFolderResponse> {
    const [allFolders, counts, directArtifacts] = await Promise.all([
      this.db
        .select()
        .from(folders)
        .where(eq(folders.workspaceId, workspaceId))
        .orderBy(asc(folders.name)),
      this.getArtifactCountsByFolderId(workspaceId),
      this.db
        .select()
        .from(artifacts)
        .where(
          and(
            eq(artifacts.workspaceId, workspaceId),
            eq(artifacts.folderId, folderId),
            isNull(artifacts.deletedAt),
          ),
        )
        .orderBy(desc(artifacts.updatedAt)),
    ]);

    const byId = new Map<string, FolderRow>();
    for (const row of allFolders) {
      byId.set(row.id, row);
    }

    const target = byId.get(folderId);
    if (target === undefined) {
      throw notFound(`Folder "${folderId}" not found`);
    }

    const ancestors: FolderBreadcrumb[] = [];
    const visited = new Set<string>([folderId]);
    let currentParentId = target.parentId;
    while (currentParentId !== null && !visited.has(currentParentId)) {
      visited.add(currentParentId);
      const parent = byId.get(currentParentId);
      if (parent === undefined) {
        break;
      }
      ancestors.unshift({
        id: parent.id,
        name: parent.name,
        slug: parent.slug ?? null,
      });
      currentParentId = parent.parentId;
    }

    const children: FolderSummary[] = allFolders
      .filter((row) => row.parentId === folderId)
      .map((row) => ({
        ...mapFolderRow(row),
        artifactCount: counts.get(row.id) ?? 0,
      }));

    return {
      folder: {
        ...mapFolderRow(target),
        artifactCount: counts.get(target.id) ?? 0,
      },
      ancestors,
      children,
      artifacts: directArtifacts.map(mapArtifactRow),
    };
  }

  async updateFolder(params: UpdateFolderParams): Promise<Folder> {
    const { workspaceId, folderId, name, parentId, visibility, slug } = params;

    const existing = await this.getWorkspaceFolderRow(workspaceId, folderId);

    if (parentId !== undefined) {
      const allRows = await this.db
        .select({ id: folders.id, parentId: folders.parentId })
        .from(folders)
        .where(eq(folders.workspaceId, workspaceId));

      const parentById = new Map<string, string | null>();
      for (const row of allRows) {
        parentById.set(row.id, row.parentId);
      }

      if (parentId !== null && !parentById.has(parentId)) {
        throw notFound(`Parent folder "${parentId}" not found`);
      }

      if (wouldCreateFolderCycle(folderId, parentId, parentById)) {
        throw badRequest("Cannot move a folder into itself or one of its descendants");
      }
    }

    if (slug !== undefined && slug !== null && slug !== existing.slug) {
      await this.assertSlugAvailable(slug, folderId);
    }

    const updates: Partial<typeof folders.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (name !== undefined) {
      updates.name = name;
    }
    if (parentId !== undefined) {
      updates.parentId = parentId;
    }
    if (visibility !== undefined) {
      updates.visibility = visibility;
    }
    if (slug !== undefined) {
      updates.slug = slug;
    }

    try {
      const [row] = await this.db
        .update(folders)
        .set(updates)
        .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
        .returning();

      if (row === undefined) {
        throw notFound(`Folder "${folderId}" not found`);
      }

      return mapFolderRow(row);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict("Folder slug is already in use", { slug });
      }
      throw err;
    }
  }

  async moveFolder(params: MoveFolderParams): Promise<Folder> {
    return this.updateFolder({
      workspaceId: params.workspaceId,
      folderId: params.folderId,
      parentId: params.parentId,
    });
  }

  async publishFolder(params: PublishFolderParams): Promise<PublishFolderResponse> {
    const { workspaceId, folderId, visibility = "unlisted", slug, webOrigin } = params;

    const existing = await this.getWorkspaceFolderRow(workspaceId, folderId);

    const buildResponse = (row: FolderRow, finalSlug: string): PublishFolderResponse => ({
      folder: mapFolderRow(row),
      slug: finalSlug,
      publicUrl: `${webOrigin.replace(/\/+$/, "")}/f/${finalSlug}`,
    });

    if (slug !== undefined) {
      await this.assertSlugAvailable(slug, folderId);
      try {
        const [row] = await this.db
          .update(folders)
          .set({
            visibility,
            slug,
            updatedAt: new Date(),
          })
          .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
          .returning();

        if (row === undefined) {
          throw notFound(`Folder "${folderId}" not found`);
        }

        return buildResponse(row, slug);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw conflict("Folder slug is already in use", { slug });
        }
        throw err;
      }
    }

    if (existing.slug !== null) {
      const [row] = await this.db
        .update(folders)
        .set({
          visibility,
          updatedAt: new Date(),
        })
        .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
        .returning();

      if (row === undefined) {
        throw notFound(`Folder "${folderId}" not found`);
      }

      return buildResponse(row, existing.slug);
    }

    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const candidateSlug = generateFolderSlug();
      try {
        const [row] = await this.db
          .update(folders)
          .set({
            visibility,
            slug: candidateSlug,
            updatedAt: new Date(),
          })
          .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
          .returning();

        if (row === undefined) {
          throw notFound(`Folder "${folderId}" not found`);
        }

        return buildResponse(row, candidateSlug);
      } catch (err) {
        if (isUniqueConstraintError(err) && attempt < maxAttempts - 1) {
          continue;
        }
        if (isUniqueConstraintError(err)) {
          throw conflict("Folder slug is already in use");
        }
        throw err;
      }
    }

    throw conflict("Failed to generate a unique folder slug");
  }

  async deleteFolder(workspaceId: string, folderId: string): Promise<void> {
    const [deleted] = await this.db
      .delete(folders)
      .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
      .returning({ id: folders.id });

    if (deleted === undefined) {
      throw notFound(`Folder "${folderId}" not found`);
    }
  }

  async resolvePublicFolder(slug: string): Promise<PublicFolderResponse> {
    const folderRows = await this.db
      .select()
      .from(folders)
      .where(and(eq(folders.slug, slug), inArray(folders.visibility, ["public", "unlisted"])))
      .limit(1);

    const folderRow = folderRows[0];
    if (folderRow === undefined) {
      throw notFound("Folder not found");
    }

    const descendants = await this.collectDescendantFolders(folderRow.workspaceId, folderRow.id);
    const subtreeIds = [folderRow.id, ...descendants.map((d) => d.id)];

    const artifactRows = await this.db
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.workspaceId, folderRow.workspaceId),
          inArray(artifacts.folderId, subtreeIds),
          isNull(artifacts.deletedAt),
        ),
      )
      .orderBy(desc(artifacts.updatedAt));

    const artifactCounts = new Map<string, number>();
    for (const art of artifactRows) {
      if (art.folderId !== null) {
        artifactCounts.set(art.folderId, (artifactCounts.get(art.folderId) ?? 0) + 1);
      }
    }

    const publicFolders: PublicFolderItem[] = descendants.map((row) => ({
      id: row.id,
      parentId: row.parentId ?? null,
      name: row.name,
      slug: row.slug ?? null,
      artifactCount: artifactCounts.get(row.id) ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));

    const visibility: "public" | "unlisted" =
      folderRow.visibility === "public" ? "public" : "unlisted";

    return {
      folder: {
        id: folderRow.id,
        parentId: folderRow.parentId ?? null,
        name: folderRow.name,
        slug: folderRow.slug ?? null,
        visibility,
        createdAt: folderRow.createdAt.toISOString(),
        updatedAt: folderRow.updatedAt.toISOString(),
      },
      folders: publicFolders,
      artifacts: artifactRows.map(mapArtifactRow),
    };
  }

  async assertArtifactInPublicFolder(
    slug: string,
    artifactId: string,
  ): Promise<AssertArtifactInPublicFolderResult> {
    const folderRows = await this.db
      .select()
      .from(folders)
      .where(and(eq(folders.slug, slug), inArray(folders.visibility, ["public", "unlisted"])))
      .limit(1);

    const folderRow = folderRows[0];
    if (folderRow === undefined) {
      throw notFound("Folder not found");
    }

    const descendants = await this.collectDescendantFolders(folderRow.workspaceId, folderRow.id);
    const subtreeIdSet = new Set<string>([folderRow.id, ...descendants.map((d) => d.id)]);

    const artifactRows = await this.db
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.id, artifactId),
          eq(artifacts.workspaceId, folderRow.workspaceId),
          isNull(artifacts.deletedAt),
        ),
      )
      .limit(1);

    const artifactRow = artifactRows[0];
    if (
      artifactRow === undefined ||
      artifactRow.folderId === null ||
      !subtreeIdSet.has(artifactRow.folderId)
    ) {
      throw notFound("Artifact not found");
    }

    return {
      folder: mapFolderRow(folderRow),
      workspaceId: folderRow.workspaceId,
      artifact: mapArtifactRow(artifactRow),
    };
  }
}
