import {
  type ArtifactAssetUploadTicketResponse,
  type ArtifactFile,
  artifactAssetMimeTypeForPath,
  isArtifactAssetMimeType,
} from "@arti/shared";

const MIB = 1024 * 1024;

export function formatByteSize(bytes: number): string {
  if (bytes >= MIB) return `${Number((bytes / MIB).toFixed(1))} MiB`;
  if (bytes >= 1024) return `${Number((bytes / 1024).toFixed(1))} KiB`;
  return `${bytes} B`;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Explains why a path cannot be uploaded with the generated command, or returns null when it can.
 * curl ends the field name at the first `=`, and multipart parsers decode %22, %0A and %0D in it.
 */
export function describeUnsupportedAssetPath(path: string): string | null {
  if (artifactAssetMimeTypeForPath(path) === null) {
    return `Asset path "${path}" must end in .png, .jpg, .jpeg, .gif, .webp, or .avif. SVG and other text files go in files.`;
  }
  return /=|%(?:22|0a|0d)/i.test(path)
    ? `Asset path "${path}" cannot be uploaded with curl: rename it without "=", "%22", "%0A" or "%0D".`
    : null;
}

/** Builds a POSIX-shell-safe curl command with one file part per destination path. */
export function buildAssetUploadCommand(uploadUrl: string, paths: readonly string[]): string {
  const basenames = paths.map((path) => path.slice(path.lastIndexOf("/") + 1));
  const hasDuplicateBasenames = new Set(basenames).size !== basenames.length;
  const parts = paths.map((path, index) => {
    const localPath = `./${hasDuplicateBasenames ? path : basenames[index]}`;
    // Unquoted, curl treats `;` and `,` in the file name as separators.
    const curlPath = /[;,"]/.test(localPath) ? `"${localPath.replaceAll('"', '\\"')}"` : localPath;
    return `-F ${shellQuote(`${path}=@${curlPath}`)}`;
  });
  return ["curl -sSf -X POST", shellQuote(uploadUrl), ...parts].join(" ");
}

export function formatAssetUploadTicketText(
  ticket: ArtifactAssetUploadTicketResponse,
  uploadCommand: string,
): string {
  return [
    `Upload ticket for artifact ${ticket.artifactId}: ${ticket.paths.length} file(s)`,
    `Expires at: ${ticket.expiresAt} (single-use)`,
    `Limits: ${formatByteSize(ticket.maxAssetBytes)} per file, ${formatByteSize(ticket.maxBytes)} for the whole upload`,
    `Allowed MIME types: ${ticket.allowedMimeTypes.join(", ")}`,
    "",
    "Run this command, replacing each local path after '@' with the real file location:",
    uploadCommand,
    "",
    "Send exactly these paths in one request; it creates one new version. The field name before '=' is the destination path in the artifact.",
    "Do NOT read the images or pass base64 through the model context; let curl send the files.",
  ].join("\n");
}

export interface AssetSummary {
  readonly path: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export function listAssets(files: readonly ArtifactFile[]): AssetSummary[] {
  return files
    .filter((file) => isArtifactAssetMimeType(file.mimeType))
    .map(({ path, mimeType, sizeBytes }) => ({ path, mimeType, sizeBytes }));
}

/** One note per asset the caller explicitly asked to read as text. */
export function buildAssetNotes(
  assets: readonly AssetSummary[],
  requestedPaths: readonly string[] | undefined,
): string[] {
  const requested = new Set(requestedPaths);
  return assets
    .filter((asset) => requested.has(asset.path))
    .map(
      (asset) =>
        `${asset.path} is a binary asset (${asset.mimeType}, ${formatByteSize(asset.sizeBytes)}); its content is not returned as text.`,
    );
}
