import {
  type ArtifactMimeType,
  artifactAssetMimeTypeForPath,
  artifactMimeTypeSchema,
  isArtifactAssetMimeType,
  type PublicSiteResponse,
  publicShareResponseSchema,
  publicSiteResponseSchema,
  SITE_ACCESS_HEADER,
  type UnlockSiteResponse,
  unlockSiteResponseSchema,
} from "@arti/shared";
import { z } from "zod";

export interface PreviewArtifactPayload {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint: string;
  readonly content: string;
  readonly files?: Record<string, string> | undefined;
  readonly treeHash?: string | undefined;
  /** VFS paths of binary assets. Their bytes are never part of `files`. */
  readonly assetPaths?: readonly string[] | undefined;
}

export interface PreviewAssetPayload {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly sha256: string;
}

export interface PreviewFetcher {
  fetchByToken(params: {
    readonly artifactId: string;
    readonly versionNumber: number;
    readonly token: string;
  }): Promise<PreviewArtifactPayload | null>;

  fetchAssetByToken(params: {
    readonly artifactId: string;
    readonly versionNumber: number;
    readonly path: string;
    readonly token: string;
  }): Promise<PreviewAssetPayload | null>;

  fetchByShareSlug(slug: string): Promise<PreviewArtifactPayload | null>;

  /** ID of the artifact a share slug belongs to, without loading its files. */
  fetchShareArtifactId(slug: string): Promise<string | null>;

  /** What a site address label such as "storefront-acme" may show the holder of accessToken. */
  fetchSite(label: string, accessToken?: string): Promise<PublicSiteResponse | null>;

  /** Exchanges a site password for an access token; a string says why it was refused. */
  unlockSite(
    label: string,
    password: string,
    forwardedFor: string | undefined,
  ): Promise<UnlockSiteResponse | "incorrect" | "rate-limited">;

  fetchAssetByShareSlug(params: {
    readonly slug: string;
    readonly path: string;
  }): Promise<PreviewAssetPayload | null>;
}

export class PreviewFetchError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "PreviewFetchError";
    this.status = status;
  }
}

const previewArtifactPayloadSchema = z.object({
  artifactId: z.string().min(1),
  versionNumber: z.number().int().positive(),
  title: z.string(),
  mimeType: artifactMimeTypeSchema,
  entrypoint: z.string().min(1),
  content: z.string(),
  files: z.record(z.string(), z.string()).optional(),
  treeHash: z.string().min(1).optional(),
  assetPaths: z.array(z.string().min(1)).optional(),
});

interface ManifestFile {
  readonly path: string;
  readonly mimeType?: string | undefined;
}

function isAssetFile(file: ManifestFile): boolean {
  return file.mimeType !== undefined
    ? isArtifactAssetMimeType(file.mimeType)
    : artifactAssetMimeTypeForPath(file.path) !== null;
}

function splitManifestFiles(files: readonly ManifestFile[]): {
  readonly textPaths: string[];
  readonly assetPaths: string[];
} {
  const textPaths: string[] = [];
  const assetPaths: string[] = [];
  for (const file of files) {
    (isAssetFile(file) ? assetPaths : textPaths).push(file.path);
  }
  return { textPaths, assetPaths };
}

const FILE_FETCH_CONCURRENCY = 16;

/** Promise.all over a map, running a bounded number at once: a version can hold many files. */
async function mapWithLimit<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      results[index] = await run(item);
    }
  };
  await Promise.all(Array.from({ length: FILE_FETCH_CONCURRENCY }, worker));
  return results;
}

function encodeVfsPathSegments(vfsPath: string): string {
  return vfsPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function extractEtagSha256(etag: string | null): string {
  if (etag === null) {
    return "";
  }
  return etag.replace(/^W\//, "").replace(/^"|"$/g, "");
}

export interface HttpPreviewFetcherOptions {
  readonly apiOrigin: string;
  readonly fetchFn?: typeof fetch;
}

export class HttpPreviewFetcher implements PreviewFetcher {
  private readonly apiOrigin: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpPreviewFetcherOptions) {
    this.apiOrigin = options.apiOrigin.replace(/\/+$/, "");
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async fetchByToken(params: {
    readonly artifactId: string;
    readonly versionNumber: number;
    readonly token: string;
  }): Promise<PreviewArtifactPayload | null> {
    const url = `${this.apiOrigin}/v1/internal/preview/artifacts/${encodeURIComponent(params.artifactId)}/versions/${params.versionNumber}?token=${encodeURIComponent(params.token)}`;
    const response = await this.fetchFn(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${params.token}`,
      },
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new PreviewFetchError(
        `Failed to fetch preview artifact (${response.status})`,
        response.status,
      );
    }

    const raw: unknown = await response.json();
    const directParsed = previewArtifactPayloadSchema.safeParse(raw);
    if (directParsed.success) {
      return directParsed.data;
    }

    const manifest = z
      .object({
        artifact: z.object({
          id: z.string(),
          title: z.string(),
          mimeType: artifactMimeTypeSchema,
          entrypoint: z.string().min(1),
        }),
        version: z.object({
          versionNumber: z.number().int(),
          treeHash: z.string().min(1),
        }),
        files: z.array(
          z.object({ path: z.string().min(1), mimeType: z.string().min(1).optional() }),
        ),
      })
      .parse(raw);

    const decoder = new TextDecoder("utf-8");
    const mimeType = manifest.artifact.mimeType;
    const { textPaths, assetPaths } = splitManifestFiles(manifest.files);

    if (mimeType === "application/vnd.arti.react" || mimeType === "text/mdx") {
      const filePaths = new Set(textPaths);
      filePaths.add(manifest.artifact.entrypoint);

      const fetchedEntries = await mapWithLimit(Array.from(filePaths), async (filePath) => {
        const asset = await this.fetchAssetByToken({
          artifactId: params.artifactId,
          versionNumber: params.versionNumber,
          path: filePath,
          token: params.token,
        });
        if (asset === null) {
          return null;
        }
        return [filePath, decoder.decode(asset.bytes)] as const;
      });

      const files: Record<string, string> = {};
      for (const entry of fetchedEntries) {
        if (entry !== null) {
          files[entry[0]] = entry[1];
        }
      }

      const content = files[manifest.artifact.entrypoint];
      if (content === undefined) {
        return null;
      }

      return {
        artifactId: manifest.artifact.id,
        versionNumber: manifest.version.versionNumber,
        title: manifest.artifact.title,
        mimeType,
        entrypoint: manifest.artifact.entrypoint,
        content,
        files,
        treeHash: manifest.version.treeHash,
        assetPaths,
      };
    }

    const asset = await this.fetchAssetByToken({
      artifactId: params.artifactId,
      versionNumber: params.versionNumber,
      path: manifest.artifact.entrypoint,
      token: params.token,
    });
    if (asset === null) {
      return null;
    }

    return {
      artifactId: manifest.artifact.id,
      versionNumber: manifest.version.versionNumber,
      title: manifest.artifact.title,
      mimeType,
      entrypoint: manifest.artifact.entrypoint,
      content: decoder.decode(asset.bytes),
      treeHash: manifest.version.treeHash,
      assetPaths,
    };
  }

  async fetchAssetByToken(params: {
    readonly artifactId: string;
    readonly versionNumber: number;
    readonly path: string;
    readonly token: string;
  }): Promise<PreviewAssetPayload | null> {
    const encodedPath = encodeVfsPathSegments(params.path);
    const url = `${this.apiOrigin}/v1/internal/preview/artifacts/${encodeURIComponent(params.artifactId)}/versions/${params.versionNumber}/files/${encodedPath}?token=${encodeURIComponent(params.token)}`;
    const response = await this.fetchFn(url, {
      headers: {
        Authorization: `Bearer ${params.token}`,
      },
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new PreviewFetchError(
        `Failed to fetch preview asset (${response.status})`,
        response.status,
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const mimeType = response.headers.get("content-type") ?? "application/octet-stream";
    const sha256 = extractEtagSha256(response.headers.get("etag"));

    return { bytes, mimeType, sha256 };
  }

  private async fetchPublicJson(
    path: string,
    headers: Record<string, string> = {},
  ): Promise<unknown> {
    const response = await this.fetchFn(`${this.apiOrigin}/v1/public/${path}`, {
      headers: { Accept: "application/json", ...headers },
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new PreviewFetchError(
        `Failed to resolve ${path} (${response.status})`,
        response.status,
      );
    }
    return response.json();
  }

  async fetchShareArtifactId(slug: string): Promise<string | null> {
    const raw = await this.fetchPublicJson(`shares/${encodeURIComponent(slug)}`);
    return raw === null ? null : publicShareResponseSchema.parse(raw).artifact.id;
  }

  async fetchSite(label: string, accessToken?: string): Promise<PublicSiteResponse | null> {
    const raw = await this.fetchPublicJson(
      `sites/${encodeURIComponent(label)}`,
      accessToken === undefined ? {} : { [SITE_ACCESS_HEADER]: accessToken },
    );
    return raw === null ? null : publicSiteResponseSchema.parse(raw);
  }

  async unlockSite(
    label: string,
    password: string,
    forwardedFor: string | undefined,
  ): Promise<UnlockSiteResponse | "incorrect" | "rate-limited"> {
    const response = await this.fetchFn(
      `${this.apiOrigin}/v1/public/sites/${encodeURIComponent(label)}/unlock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          // The API limits guesses per visitor, so it has to see the visitor's address.
          ...(forwardedFor === undefined ? {} : { "X-Forwarded-For": forwardedFor }),
        },
        body: JSON.stringify({ password }),
      },
    );
    if (response.status === 429) {
      return "rate-limited";
    }
    if (response.status === 400 || response.status === 401 || response.status === 404) {
      return "incorrect";
    }
    if (!response.ok) {
      throw new PreviewFetchError(`Failed to unlock site (${response.status})`, response.status);
    }
    return unlockSiteResponseSchema.parse(await response.json());
  }

  async fetchByShareSlug(slug: string): Promise<PreviewArtifactPayload | null> {
    const metaUrl = `${this.apiOrigin}/v1/public/shares/${encodeURIComponent(slug)}`;
    const metaResponse = await this.fetchFn(metaUrl, {
      headers: { Accept: "application/json" },
    });

    if (metaResponse.status === 404) {
      return null;
    }

    if (!metaResponse.ok) {
      throw new PreviewFetchError(
        `Failed to resolve public share (${metaResponse.status})`,
        metaResponse.status,
      );
    }

    const rawMeta: unknown = await metaResponse.json();
    const parsed = publicShareResponseSchema.parse(rawMeta);
    const decoder = new TextDecoder("utf-8");
    const mimeType = parsed.artifact.mimeType;
    const { textPaths, assetPaths } = splitManifestFiles(parsed.files);

    if (mimeType === "application/vnd.arti.react" || mimeType === "text/mdx") {
      const filePaths = new Set(textPaths);
      filePaths.add(parsed.artifact.entrypoint);

      const fetchedEntries = await mapWithLimit(Array.from(filePaths), async (filePath) => {
        const asset = await this.fetchAssetByShareSlug({ slug, path: filePath });
        if (asset === null) {
          return null;
        }
        return [filePath, decoder.decode(asset.bytes)] as const;
      });

      const files: Record<string, string> = {};
      for (const entry of fetchedEntries) {
        if (entry !== null) {
          files[entry[0]] = entry[1];
        }
      }

      const content = files[parsed.artifact.entrypoint];
      if (content === undefined) {
        return null;
      }

      return {
        artifactId: parsed.artifact.id,
        versionNumber: parsed.version.versionNumber,
        title: parsed.artifact.title,
        mimeType,
        entrypoint: parsed.artifact.entrypoint,
        content,
        files,
        treeHash: parsed.version.treeHash,
        assetPaths,
      };
    }

    const asset = await this.fetchAssetByShareSlug({
      slug,
      path: parsed.artifact.entrypoint,
    });

    if (asset === null) {
      return null;
    }

    const content = decoder.decode(asset.bytes);

    return {
      artifactId: parsed.artifact.id,
      versionNumber: parsed.version.versionNumber,
      title: parsed.artifact.title,
      mimeType,
      entrypoint: parsed.artifact.entrypoint,
      content,
      treeHash: parsed.version.treeHash,
      assetPaths,
    };
  }

  async fetchAssetByShareSlug(params: {
    readonly slug: string;
    readonly path: string;
  }): Promise<PreviewAssetPayload | null> {
    const encodedPath = encodeVfsPathSegments(params.path);
    const url = `${this.apiOrigin}/v1/public/shares/${encodeURIComponent(params.slug)}/files/${encodedPath}`;
    const response = await this.fetchFn(url);

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      throw new PreviewFetchError(
        `Failed to fetch public share asset (${response.status})`,
        response.status,
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const mimeType = response.headers.get("content-type") ?? "application/octet-stream";
    const sha256 = extractEtagSha256(response.headers.get("etag"));

    return { bytes, mimeType, sha256 };
  }
}
