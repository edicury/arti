import {
  type ArtifactAssetUploadResponse,
  artifactAssetMimeTypeForPath,
  MAX_ARTIFACT_ASSET_UPLOAD_BYTES,
} from "@arti/shared";
import type { ApiConfig } from "../config.js";
import { payloadTooLarge, validationError } from "../errors.js";
import { decodeUploadedText, validateArtifactAssetBytes } from "./artifact-asset-validation.js";
import type { ArtifactService } from "./artifact-service.js";
import type { AssetUpsert, VersionService } from "./version-service.js";

const MAX_CHANGE_SUMMARY_LENGTH = 500;
const MAX_SUMMARY_PATHS = 3;

export interface ArtifactAssetServiceDeps {
  readonly artifactService: ArtifactService;
  readonly versionService: VersionService;
  readonly config: ApiConfig;
}

export interface UploadArtifactAssetsParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly artifactId: string;
  /** Normalized, unique paths and their raw bytes. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly changeSummary: string | null;
  readonly baseVersion: number | null;
}

export function defaultAssetChangeSummary(paths: readonly string[]): string {
  const shown = paths.slice(0, MAX_SUMMARY_PATHS).join(", ");
  const hidden = paths.length - MAX_SUMMARY_PATHS;
  const suffix = hidden > 0 ? ` and ${hidden} more` : "";
  const summary = `Uploaded ${shown}`;
  const available = MAX_CHANGE_SUMMARY_LENGTH - suffix.length;
  return `${summary.length > available ? `${summary.slice(0, available - 1)}…` : summary}${suffix}`;
}

export class ArtifactAssetService {
  private readonly deps: ArtifactAssetServiceDeps;

  constructor(deps: ArtifactAssetServiceDeps) {
    this.deps = deps;
  }

  getMaxAssetBytes(): number {
    return this.deps.config.maxArtifactAssetBytes;
  }

  /** Largest request the configured limits could ever accept. */
  getMaxUploadBytes(): number {
    return Math.min(MAX_ARTIFACT_ASSET_UPLOAD_BYTES, this.deps.config.maxArtifactAssetsTotalBytes);
  }

  /** Throws 404 unless the artifact is active in the workspace, 400 if an image is its entrypoint. */
  async assertCanUpload(
    workspaceId: string,
    artifactId: string,
    paths: readonly string[],
  ): Promise<void> {
    const { artifact } = await this.deps.artifactService.getArtifact({
      workspaceId,
      artifactId,
      includeFiles: false,
    });
    const entrypoint = artifact.entrypoint.toLowerCase();
    for (const path of paths) {
      if (artifactAssetMimeTypeForPath(path) !== null && path.toLowerCase() === entrypoint) {
        throw validationError(`Asset path "${path}" conflicts with the artifact entrypoint`, {
          path,
        });
      }
    }
  }

  /** Validates every file, then commits all of them as one new version. */
  async uploadAssets(params: UploadArtifactAssetsParams): Promise<ArtifactAssetUploadResponse> {
    const { workspaceId, actorId, artifactId, files, changeSummary, baseVersion } = params;
    const maxAssetBytes = this.getMaxAssetBytes();
    const assetUpserts = new Map<string, AssetUpsert>();
    const textUpserts: Array<readonly [string, string]> = [];

    for (const [path, bytes] of files) {
      if (bytes.byteLength > maxAssetBytes) {
        throw payloadTooLarge(
          `Asset "${path}" (${bytes.byteLength} bytes) exceeds maximum of ${maxAssetBytes} bytes`,
          { path, sizeBytes: bytes.byteLength, maxAssetBytes },
        );
      }
      if (artifactAssetMimeTypeForPath(path) === null) {
        textUpserts.push([path, decodeUploadedText(path, bytes)]);
      } else {
        assetUpserts.set(path, { bytes, mimeType: validateArtifactAssetBytes(path, bytes) });
      }
    }

    const result = await this.deps.versionService.createVersion({
      workspaceId,
      actorId,
      artifactId,
      input: {
        changeSummary: changeSummary ?? defaultAssetChangeSummary([...files.keys()]),
        ...(baseVersion !== null ? { baseVersion } : {}),
        ...(textUpserts.length > 0 ? { upsertFiles: Object.fromEntries(textUpserts) } : {}),
      },
      ...(assetUpserts.size > 0 ? { assetUpserts } : {}),
    });

    return {
      artifactId,
      version: result.version,
      assets: result.files.filter((file) => files.has(file.path)),
    };
  }
}
