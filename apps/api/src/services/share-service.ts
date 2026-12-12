import { randomBytes } from "node:crypto";
import {
  type ArtiDb,
  artifactFiles,
  artifacts,
  artifactVersions,
  auditEvents,
  type ShareLinkRow,
  shareLinks,
} from "@arti/db";
import {
  type Artifact,
  type ArtifactFile,
  type ArtifactVersion,
  createAuditEventId,
  createShareLinkId,
  type ShareLink,
} from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { conflict, notFound, validationError } from "../errors.js";
import {
  mapArtifactRow,
  mapFileRow,
  mapVersionRow,
  normalizePathOrThrow,
} from "./artifact-service.js";
import type { VersionFileContent, VersionRef, VersionService } from "./version-service.js";

const SHARE_SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;

function mapShareLinkRow(row: ShareLinkRow): ShareLink {
  return {
    id: row.id,
    slug: row.slug,
    artifactId: row.artifactId,
    pinnedVersionId: row.pinnedVersionId,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function generateShareSlug(): string {
  return randomBytes(9).toString("base64url");
}

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

export interface ShareServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly versionService: VersionService;
}

export interface CreateShareParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  readonly slug?: string | undefined;
  readonly pinnedVersion?: VersionRef | null | undefined;
  readonly expiresAt?: string | Date | null | undefined;
}

export interface ListSharesParams {
  readonly workspaceId: string;
  readonly artifactId: string;
}

export interface RevokeShareParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly shareId: string;
}

export interface ResolvePublicShareParams {
  readonly slug: string;
}

export interface PublicShareResolution {
  readonly share: ShareLink;
  readonly artifact: Artifact;
  readonly version: ArtifactVersion;
  readonly files: ArtifactFile[];
}

export interface GetPublicShareFileParams {
  readonly slug: string;
  readonly rawPath: string;
}

export class ShareService {
  private readonly db: ArtiDb;
  private readonly storage: StorageAdapter;
  private readonly versionService: VersionService;

  constructor(deps: ShareServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.versionService = deps.versionService;
  }

  private async ensureActiveArtifact(workspaceId: string, artifactId: string): Promise<void> {
    const rows = await this.db
      .select({ id: artifacts.id })
      .from(artifacts)
      .where(
        and(
          eq(artifacts.id, artifactId),
          eq(artifacts.workspaceId, workspaceId),
          isNull(artifacts.deletedAt),
        ),
      )
      .limit(1);

    if (rows[0] === undefined) {
      throw notFound(`Artifact "${artifactId}" not found`);
    }
  }

  async createShare(params: CreateShareParams): Promise<ShareLink> {
    const { workspaceId, actorId, artifactId, slug, pinnedVersion, expiresAt } = params;
    await this.ensureActiveArtifact(workspaceId, artifactId);

    const finalSlug = slug !== undefined ? slug.trim() : generateShareSlug();
    if (!SHARE_SLUG_RE.test(finalSlug)) {
      throw validationError(
        "Share slug must be 1-64 URL-safe characters (letters, numbers, '-', '_')",
      );
    }

    let pinnedVersionId: string | null = null;
    if (pinnedVersion !== undefined && pinnedVersion !== null) {
      const resolved = await this.versionService.resolveVersion({
        workspaceId,
        artifactId,
        versionRef: pinnedVersion,
      });
      pinnedVersionId = resolved.id;
    }

    let expiresAtDate: Date | null = null;
    if (expiresAt !== undefined && expiresAt !== null) {
      expiresAtDate = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
      if (Number.isNaN(expiresAtDate.getTime())) {
        throw validationError("Invalid expiresAt timestamp");
      }
    }

    const existingSlug = await this.db
      .select({ id: shareLinks.id })
      .from(shareLinks)
      .where(eq(shareLinks.slug, finalSlug))
      .limit(1);

    if (existingSlug[0] !== undefined) {
      throw conflict(`Share slug "${finalSlug}" is already in use`, { slug: finalSlug });
    }

    const shareId = createShareLinkId();
    const now = new Date();

    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(shareLinks)
          .values({
            id: shareId,
            slug: finalSlug,
            artifactId,
            pinnedVersionId,
            expiresAt: expiresAtDate,
            revokedAt: null,
            createdAt: now,
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: createAuditEventId(),
          workspaceId,
          actorId,
          action: "share.created",
          resourceType: "share_link",
          resourceId: shareId,
          metadata: {
            artifactId,
            slug: finalSlug,
            pinnedVersionId,
            expiresAt: expiresAtDate ? expiresAtDate.toISOString() : null,
          },
          createdAt: now,
        });

        if (row === undefined) {
          throw new Error("Failed to create share link");
        }

        return mapShareLinkRow(row);
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict(`Share slug "${finalSlug}" is already in use`, { slug: finalSlug });
      }
      throw err;
    }
  }

  async listShares(params: ListSharesParams): Promise<ShareLink[]> {
    const { workspaceId, artifactId } = params;
    await this.ensureActiveArtifact(workspaceId, artifactId);

    const rows = await this.db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.artifactId, artifactId))
      .orderBy(desc(shareLinks.createdAt));

    return rows.map(mapShareLinkRow);
  }

  async revokeShare(params: RevokeShareParams): Promise<ShareLink> {
    const { workspaceId, actorId, shareId } = params;

    const joined = await this.db
      .select({
        share: shareLinks,
      })
      .from(shareLinks)
      .innerJoin(artifacts, eq(shareLinks.artifactId, artifacts.id))
      .where(and(eq(shareLinks.id, shareId), eq(artifacts.workspaceId, workspaceId)))
      .limit(1);

    const match = joined[0];
    if (match === undefined) {
      throw notFound(`Share link "${shareId}" not found`);
    }

    if (match.share.revokedAt !== null) {
      return mapShareLinkRow(match.share);
    }

    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(shareLinks)
        .set({ revokedAt: now })
        .where(eq(shareLinks.id, shareId))
        .returning();

      await tx.insert(auditEvents).values({
        id: createAuditEventId(),
        workspaceId,
        actorId,
        action: "share.revoked",
        resourceType: "share_link",
        resourceId: shareId,
        metadata: {
          artifactId: match.share.artifactId,
          slug: match.share.slug,
        },
        createdAt: now,
      });

      if (row === undefined) {
        throw notFound(`Share link "${shareId}" not found`);
      }

      return mapShareLinkRow(row);
    });
  }

  async resolvePublicShare(params: ResolvePublicShareParams): Promise<PublicShareResolution> {
    const { slug } = params;

    const shareRows = await this.db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.slug, slug))
      .limit(1);

    const shareRow = shareRows[0];
    if (shareRow === undefined) {
      const publishedRows = await this.db
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.slug, slug), isNull(artifacts.deletedAt)))
        .limit(1);

      const publishedArtifact = publishedRows[0];
      if (
        publishedArtifact === undefined ||
        (publishedArtifact.visibility !== "public" && publishedArtifact.visibility !== "unlisted")
      ) {
        throw notFound(`Share link "${slug}" not found`);
      }

      const targetVersionId =
        publishedArtifact.publishedVersionId ?? publishedArtifact.latestVersionId;
      if (targetVersionId === null) {
        throw notFound(`Shared artifact for "${slug}" has no published versions`);
      }

      const versionRows = await this.db
        .select()
        .from(artifactVersions)
        .where(
          and(
            eq(artifactVersions.id, targetVersionId),
            eq(artifactVersions.artifactId, publishedArtifact.id),
          ),
        )
        .limit(1);

      const versionRow = versionRows[0];
      if (versionRow === undefined) {
        throw notFound(`Target version for share link "${slug}" not found`);
      }

      const fileRows = await this.db
        .select()
        .from(artifactFiles)
        .where(eq(artifactFiles.versionId, versionRow.id))
        .orderBy(asc(artifactFiles.path));

      return {
        share: {
          id: createShareLinkId(),
          slug,
          artifactId: publishedArtifact.id,
          pinnedVersionId: publishedArtifact.publishedVersionId,
          expiresAt: null,
          revokedAt: null,
          createdAt: publishedArtifact.createdAt.toISOString(),
        },
        artifact: mapArtifactRow(publishedArtifact),
        version: mapVersionRow(versionRow),
        files: fileRows.map(mapFileRow),
      };
    }

    if (shareRow.revokedAt !== null) {
      throw notFound(`Share link "${slug}" is no longer active`);
    }

    if (shareRow.expiresAt !== null && shareRow.expiresAt.getTime() <= Date.now()) {
      throw notFound(`Share link "${slug}" has expired`);
    }

    const artifactRows = await this.db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.id, shareRow.artifactId), isNull(artifacts.deletedAt)))
      .limit(1);

    const artifactRow = artifactRows[0];
    if (artifactRow === undefined) {
      throw notFound(`Shared artifact for "${slug}" is no longer available`);
    }

    const targetVersionId = shareRow.pinnedVersionId ?? artifactRow.latestVersionId;
    if (targetVersionId === null) {
      throw notFound(`Shared artifact for "${slug}" has no published versions`);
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
      throw notFound(`Target version for share link "${slug}" not found`);
    }

    const fileRows = await this.db
      .select()
      .from(artifactFiles)
      .where(eq(artifactFiles.versionId, versionRow.id))
      .orderBy(asc(artifactFiles.path));

    return {
      share: mapShareLinkRow(shareRow),
      artifact: mapArtifactRow(artifactRow),
      version: mapVersionRow(versionRow),
      files: fileRows.map(mapFileRow),
    };
  }

  async getPublicShareFile(params: GetPublicShareFileParams): Promise<VersionFileContent> {
    const normalizedPath = normalizePathOrThrow(params.rawPath);
    const resolved = await this.resolvePublicShare({ slug: params.slug });

    const file = resolved.files.find((entry) => entry.path === normalizedPath);
    if (file === undefined) {
      throw notFound(`File "${normalizedPath}" not found in shared artifact`);
    }

    const bytes = await this.storage.getBlob(file.blobSha256);
    if (bytes === null) {
      throw notFound(`Blob content for "${normalizedPath}" not found in storage`);
    }

    return {
      path: file.path,
      bytes,
      sha256: file.blobSha256,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
    };
  }
}
