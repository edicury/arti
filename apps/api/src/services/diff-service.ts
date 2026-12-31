import type { ArtiDb } from "@arti/db";
import { type ArtifactFile, isArtifactAssetMimeType } from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { createTwoFilesPatch } from "diff";
import type { VersionRef, VersionService } from "./version-service.js";

export interface DiffServiceDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly versionService: VersionService;
}

export interface DiffVersionsParams {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly from: VersionRef;
  readonly to: VersionRef;
}

export type FileDiffStatus = "added" | "removed" | "modified";

export interface FileDiffEntry {
  readonly path: string;
  readonly status: FileDiffStatus;
  readonly oldSha256: string | null;
  readonly newSha256: string | null;
  readonly patch: string;
}

export interface VersionDiffResult {
  readonly artifactId: string;
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly files: FileDiffEntry[];
}

const textDecoder = new TextDecoder("utf-8", { fatal: false });

/** Git-style patch when either side is a binary asset, or null when both sides are text. */
function binaryPatch(
  path: string,
  fromFile: ArtifactFile | undefined,
  toFile: ArtifactFile | undefined,
): string | null {
  const isBinary = [fromFile, toFile].some(
    (file) => file !== undefined && isArtifactAssetMimeType(file.mimeType),
  );
  if (!isBinary) {
    return null;
  }
  const from = fromFile !== undefined ? `a/${path}` : "/dev/null";
  const to = toFile !== undefined ? `b/${path}` : "/dev/null";
  return `Binary files ${from} and ${to} differ\n`;
}

export class DiffService {
  readonly db: ArtiDb;
  private readonly storage: StorageAdapter;
  private readonly versionService: VersionService;

  constructor(deps: DiffServiceDeps) {
    this.db = deps.db;
    this.storage = deps.storage;
    this.versionService = deps.versionService;
  }

  private async readBlobText(sha256: string): Promise<string> {
    const bytes = await this.storage.getBlob(sha256);
    if (bytes === null) {
      return "";
    }
    return textDecoder.decode(bytes);
  }

  async diffVersions(params: DiffVersionsParams): Promise<VersionDiffResult> {
    const { workspaceId, artifactId, from, to } = params;

    const [fromResult, toResult] = await Promise.all([
      this.versionService.getVersion({ workspaceId, artifactId, versionRef: from }),
      this.versionService.getVersion({ workspaceId, artifactId, versionRef: to }),
    ]);

    const fromMap = new Map<string, ArtifactFile>();
    for (const file of fromResult.files) {
      fromMap.set(file.path, file);
    }

    const toMap = new Map<string, ArtifactFile>();
    for (const file of toResult.files) {
      toMap.set(file.path, file);
    }

    const allPaths = Array.from(new Set([...fromMap.keys(), ...toMap.keys()])).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );

    const fromHeader = `v${fromResult.version.versionNumber}`;
    const toHeader = `v${toResult.version.versionNumber}`;
    const files: FileDiffEntry[] = [];

    for (const filePath of allPaths) {
      const fromFile = fromMap.get(filePath);
      const toFile = toMap.get(filePath);

      const binary = binaryPatch(filePath, fromFile, toFile);
      if (binary !== null) {
        if (fromFile?.blobSha256 !== toFile?.blobSha256) {
          files.push({
            path: filePath,
            status:
              fromFile === undefined ? "added" : toFile === undefined ? "removed" : "modified",
            oldSha256: fromFile?.blobSha256 ?? null,
            newSha256: toFile?.blobSha256 ?? null,
            patch: binary,
          });
        }
        continue;
      }

      if (fromFile !== undefined && toFile !== undefined) {
        if (fromFile.blobSha256 === toFile.blobSha256) {
          continue;
        }
        const [oldText, newText] = await Promise.all([
          this.readBlobText(fromFile.blobSha256),
          this.readBlobText(toFile.blobSha256),
        ]);
        const patch = createTwoFilesPatch(
          filePath,
          filePath,
          oldText,
          newText,
          fromHeader,
          toHeader,
        );
        files.push({
          path: filePath,
          status: "modified",
          oldSha256: fromFile.blobSha256,
          newSha256: toFile.blobSha256,
          patch,
        });
      } else if (fromFile === undefined && toFile !== undefined) {
        const newText = await this.readBlobText(toFile.blobSha256);
        const patch = createTwoFilesPatch(filePath, filePath, "", newText, fromHeader, toHeader);
        files.push({
          path: filePath,
          status: "added",
          oldSha256: null,
          newSha256: toFile.blobSha256,
          patch,
        });
      } else if (fromFile !== undefined && toFile === undefined) {
        const oldText = await this.readBlobText(fromFile.blobSha256);
        const patch = createTwoFilesPatch(filePath, filePath, oldText, "", fromHeader, toHeader);
        files.push({
          path: filePath,
          status: "removed",
          oldSha256: fromFile.blobSha256,
          newSha256: null,
          patch,
        });
      }
    }

    return {
      artifactId,
      fromVersion: fromResult.version.versionNumber,
      toVersion: toResult.version.versionNumber,
      files,
    };
  }
}
