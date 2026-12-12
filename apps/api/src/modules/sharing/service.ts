import { randomBytes } from "node:crypto";
import {
  type ArtiDb,
  type ArtifactRow,
  artifactFiles,
  artifacts,
  artifactVersions,
  auditEvents,
  shareLinks,
} from "@arti/db";
import {
  type Artifact,
  type ArtifactLineageResponse,
  createAuditEventId,
  customSlugSchema,
  type LineageForkSummary,
  type LineageParent,
  type PublicArtifactResponse,
  type PublishArtifactResponse,
  type Visibility,
} from "@arti/shared";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { ApiConfig } from "../../config.js";
import { conflict, notFound, validationError } from "../../errors.js";
import { mapArtifactRow, mapFileRow, mapVersionRow } from "../../services/artifact-service.js";
import type { VersionRef, VersionService } from "../../services/version-service.js";

function generateArtifactSlug(): string {
  return randomBytes(6).toString("hex");
}

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

export interface SharingServiceDeps {
  readonly db: ArtiDb;
  readonly config: ApiConfig;
  readonly versionService: VersionService;
}

export interface PublishArtifactParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly visibility?: "public" | "unlisted" | undefined;
  readonly versionRef?: VersionRef | undefined;
  readonly slug?: string | undefined;
}

export interface SetVisibilityParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly visibility: Visibility;
}

export interface GetLineageParams {
  readonly workspaceId: string;
  readonly artifactId: string;
}

export interface ResolvePublicArtifactParams {
  readonly slugOrToken: string;
}

export class SharingService {
  private readonly db: ArtiDb;
  private readonly config: ApiConfig;
  private readonly versionService: VersionService;

  constructor(deps: SharingServiceDeps) {
    this.db = deps.db;
    this.config = deps.config;
    this.versionService = deps.versionService;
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

  private async loadVersionWithFiles(
    artifactRow: ArtifactRow,
    targetVersionId: string | null,
  ): Promise<{
    artifact: Artifact;
    version: ReturnType<typeof mapVersionRow>;
    files: ReturnType<typeof mapFileRow>[];
  }> {
    if (targetVersionId === null) {
      throw notFound("Artifact not found");
    }

    const versionRows = await this.db
      .select()
      .from(artifactVersions)
      .where(
        and(
          eq(artifactVersions.id, targetVersionId),
          eq(artifactVersions.artifactId, artifactRow.id),
        ),
      )
      .limit(1);

    const versionRow = versionRows[0];
    if (versionRow === undefined) {
      throw notFound("Artifact not found");
    }

    const fileRows = await this.db
      .select()
      .from(artifactFiles)
      .where(eq(artifactFiles.versionId, versionRow.id))
      .orderBy(asc(artifactFiles.path));

    return {
      artifact: mapArtifactRow(artifactRow),
      version: mapVersionRow(versionRow),
      files: fileRows.map(mapFileRow),
    };
  }

  async publish(params: PublishArtifactParams): Promise<PublishArtifactResponse> {
    const { workspaceId, actorId, artifactId, visibility = "public", versionRef, slug } = params;

    const existing = await this.getActiveArtifactRow(workspaceId, artifactId);

    const resolvedVersion = await this.versionService.resolveVersion({
      workspaceId,
      artifactId,
      versionRef: versionRef ?? "latest",
    });

    let finalSlug: string;
    if (slug !== undefined) {
      const parsedSlug = customSlugSchema.safeParse(slug);
      if (!parsedSlug.success) {
        const message = parsedSlug.error.issues[0]?.message ?? "Invalid custom slug";
        throw validationError(message, { slug });
      }
      finalSlug = parsedSlug.data;
    } else if (existing.slug !== null) {
      finalSlug = existing.slug;
    } else {
      finalSlug = generateArtifactSlug();
    }

    const conflictingRows = await this.db
      .select({ id: artifacts.id })
      .from(artifacts)
      .where(and(eq(artifacts.slug, finalSlug), ne(artifacts.id, artifactId)))
      .limit(1);

    if (conflictingRows[0] !== undefined) {
      throw conflict(`Slug "${finalSlug}" is already in use`, { slug: finalSlug });
    }

    const now = new Date();
    let updatedArtifact: Artifact;

    try {
      updatedArtifact = await this.db.transaction(async (tx) => {
        const [updatedRow] = await tx
          .update(artifacts)
          .set({
            visibility,
            slug: finalSlug,
            publishedVersionId: resolvedVersion.id,
            updatedAt: now,
          })
          .where(
            and(
              eq(artifacts.id, artifactId),
              eq(artifacts.workspaceId, workspaceId),
              isNull(artifacts.deletedAt),
            ),
          )
          .returning();

        if (updatedRow === undefined) {
          throw notFound(`Artifact "${artifactId}" not found`);
        }

        await tx.insert(auditEvents).values({
          id: createAuditEventId(),
          workspaceId,
          actorId,
          action: "artifact.published",
          resourceType: "artifact",
          resourceId: artifactId,
          metadata: {
            visibility,
            slug: finalSlug,
            publishedVersionId: resolvedVersion.id,
            versionNumber: resolvedVersion.versionNumber,
          },
          createdAt: now,
        });

        return mapArtifactRow(updatedRow);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict(`Slug "${finalSlug}" is already in use`, { slug: finalSlug });
      }
      throw err;
    }

    const webOrigin = this.config.webOrigin.replace(/\/+$/, "");

    return {
      artifact: updatedArtifact,
      publishedVersionId: resolvedVersion.id,
      slug: finalSlug,
      publicUrl: `${webOrigin}/s/${finalSlug}`,
      embedUrl: `${webOrigin}/embed/${finalSlug}`,
    };
  }

  async setVisibility(params: SetVisibilityParams): Promise<Artifact> {
    const { workspaceId, actorId, artifactId, visibility } = params;
    await this.getActiveArtifactRow(workspaceId, artifactId);

    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [updatedRow] = await tx
        .update(artifacts)
        .set({
          visibility,
          updatedAt: now,
        })
        .where(
          and(
            eq(artifacts.id, artifactId),
            eq(artifacts.workspaceId, workspaceId),
            isNull(artifacts.deletedAt),
          ),
        )
        .returning();

      if (updatedRow === undefined) {
        throw notFound(`Artifact "${artifactId}" not found`);
      }

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "artifact.visibility_updated",
        resourceType: "artifact",
        resourceId: artifactId,
        metadata: {
          visibility,
        },
        createdAt: now,
      });

      return mapArtifactRow(updatedRow);
    });
  }

  async getLineage(params: GetLineageParams): Promise<ArtifactLineageResponse> {
    const { workspaceId, artifactId } = params;
    const artifactRow = await this.getActiveArtifactRow(workspaceId, artifactId);

    let parent: LineageParent | null = null;
    if (artifactRow.forkedFromArtifactId !== null) {
      const parentRows = await this.db
        .select()
        .from(artifacts)
        .where(eq(artifacts.id, artifactRow.forkedFromArtifactId))
        .limit(1);

      const parentRow = parentRows[0];
      const isParentAccessible =
        parentRow !== undefined &&
        parentRow.deletedAt === null &&
        (parentRow.visibility === "public" || parentRow.visibility === "unlisted");

      if (isParentAccessible) {
        parent = {
          artifactId: parentRow.id,
          versionId: artifactRow.forkedFromVersionId,
          available: true,
          title: parentRow.title,
          slug: parentRow.slug,
        };
      } else {
        parent = {
          artifactId: artifactRow.forkedFromArtifactId,
          versionId: artifactRow.forkedFromVersionId,
          available: false,
          title: null,
          slug: null,
        };
      }
    }

    const forkRows = await this.db
      .select({
        id: artifacts.id,
        title: artifacts.title,
        slug: artifacts.slug,
        createdAt: artifacts.createdAt,
      })
      .from(artifacts)
      .where(
        and(
          eq(artifacts.forkedFromArtifactId, artifactRow.id),
          eq(artifacts.visibility, "public"),
          isNull(artifacts.deletedAt),
        ),
      )
      .orderBy(desc(artifacts.createdAt));

    const publicForks: LineageForkSummary[] = forkRows.map((row) => ({
      artifactId: row.id,
      title: row.title,
      slug: row.slug,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      artifactId: artifactRow.id,
      forkCount: artifactRow.forkCount,
      parent,
      publicForks,
    };
  }

  async resolvePublicArtifact(
    params: ResolvePublicArtifactParams,
  ): Promise<PublicArtifactResponse> {
    const { slugOrToken } = params;

    const artifactRows = await this.db
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.slug, slugOrToken),
          inArray(artifacts.visibility, ["public", "unlisted"]),
          isNull(artifacts.deletedAt),
        ),
      )
      .limit(1);

    const artifactRow = artifactRows[0];
    if (artifactRow !== undefined) {
      const targetVersionId = artifactRow.publishedVersionId ?? artifactRow.latestVersionId;
      const loaded = await this.loadVersionWithFiles(artifactRow, targetVersionId);
      const visibility: "public" | "unlisted" =
        artifactRow.visibility === "public" ? "public" : "unlisted";

      return {
        artifact: loaded.artifact,
        version: loaded.version,
        files: loaded.files,
        visibility,
      };
    }

    const shareRows = await this.db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.slug, slugOrToken))
      .limit(1);

    const shareRow = shareRows[0];
    if (shareRow === undefined) {
      throw notFound("Artifact not found");
    }

    if (shareRow.revokedAt !== null) {
      throw notFound("Artifact not found");
    }

    if (shareRow.expiresAt !== null && shareRow.expiresAt.getTime() <= Date.now()) {
      throw notFound("Artifact not found");
    }

    const sharedArtifactRows = await this.db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, shareRow.artifactId), isNull(artifacts.deletedAt)))
      .limit(1);

    const sharedArtifactRow = sharedArtifactRows[0];
    if (sharedArtifactRow === undefined) {
      throw notFound("Artifact not found");
    }

    const targetVersionId =
      shareRow.pinnedVersionId ??
      sharedArtifactRow.publishedVersionId ??
      sharedArtifactRow.latestVersionId;
    const loaded = await this.loadVersionWithFiles(sharedArtifactRow, targetVersionId);
    const visibility: "public" | "unlisted" =
      sharedArtifactRow.visibility === "public" ? "public" : "unlisted";

    return {
      artifact: loaded.artifact,
      version: loaded.version,
      files: loaded.files,
      visibility,
    };
  }
}
