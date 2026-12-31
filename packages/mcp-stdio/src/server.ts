import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ARTIFACT_MIME_TYPES,
  type ArtifactMimeType,
  artifactAssetUploadTicketRequestSchema,
  artifactIdSchema,
  artifactMimeTypeSchema,
  artifactSortFieldSchema,
  attachmentIdSchema,
  BOARD_ATTACHMENT_IMAGE_MIME_TYPES,
  type BoardCard,
  type BoardCardAttachment,
  backupConflictPolicySchema,
  backupVersionModeSchema,
  boardCardIdSchema,
  boardColumnSchema,
  boardIdSchema,
  buildFolderTree,
  buildMcpAppOnlyToolMeta,
  buildMcpAppResourceMeta,
  buildMcpAppToolMeta,
  cardAgentStatusSchema,
  cardExternalLinkSchema,
  cardInputKindSchema,
  cardPrioritySchema,
  cardWorkflowEvidenceSchema,
  customSlugSchema,
  detectLayoutWarnings,
  folderIdSchema,
  isArtifactAssetMimeType,
  MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  MAX_VFS_PATH_LENGTH,
  MCP_APP_LEGACY_RESOURCE_URIS,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  MCP_TOOL_ANNOTATIONS,
  MIME_REGISTRY,
  RENDERER_FAMILIES,
  MCP_TOOL_NAMES as SHARED_MCP_TOOL_NAMES,
  siteNameSchema,
  sortOrderSchema,
  toOpaquePreviewUrl,
  versionRefSchema,
  vfsPathSchema,
  visibilitySchema,
  workflowPresetIdSchema,
} from "@arti/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  buildAssetNotes,
  buildAssetUploadCommand,
  describeUnsupportedAssetPath,
  formatAssetUploadTicketText,
  listAssets,
} from "./asset-upload.js";
import { type FetchFn, StdioApiClient, StdioApiError } from "./client.js";
import { buildStdioMcpAppViewerHtml } from "./viewer.js";

export const RUNTIME_CAPABILITIES_URI = "arti://runtime/capabilities" as const;

export const MCP_TOOL_NAMES = SHARED_MCP_TOOL_NAMES;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const DEFAULT_PREVIEW_URL = "http://localhost:4001" as const;

const MAX_MCP_INLINE_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_MCP_INLINE_TEXT_BYTES = 256 * 1024;

const INLINE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set(BOARD_ATTACHMENT_IMAGE_MIME_TYPES);
const INLINE_TEXT_MIME_TYPES: ReadonlySet<string> = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

const ATTACHMENT_EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
};

function inferAttachmentMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return ATTACHMENT_EXTENSION_MIME_MAP[ext] ?? "application/octet-stream";
}

function isUrlLikePath(filePath: string): boolean {
  return (
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(filePath) || /^(?:http|https|file|data):/i.test(filePath)
  );
}

function decodeBoundedBase64(
  rawBase64: string,
  maxBytes: number,
):
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly code: "VALIDATION_ERROR" | "PAYLOAD_TOO_LARGE";
      readonly message: string;
    } {
  const cleaned = rawBase64.replace(/\s+/g, "");
  if (cleaned.length === 0) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      message: "Attachment contentBase64 cannot be empty.",
    };
  }
  if (cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    return {
      ok: false,
      code: "VALIDATION_ERROR",
      message: "Invalid base64 encoding in 'contentBase64'.",
    };
  }
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const estimatedBytes = Math.floor((cleaned.length * 3) / 4) - padding;
  if (estimatedBytes > maxBytes) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      message: `Decoded contentBase64 exceeds the ${maxBytes} byte (5 MiB) inline MCP upload limit. Use 'filePath' for larger local files up to 20 MiB.`,
    };
  }
  const bytes = new Uint8Array(Buffer.from(cleaned, "base64"));
  if (bytes.byteLength === 0) {
    return { ok: false, code: "VALIDATION_ERROR", message: "Attachment cannot be empty." };
  }
  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      message: `Decoded contentBase64 (${bytes.byteLength} bytes) exceeds the ${maxBytes} byte (5 MiB) inline MCP upload limit.`,
    };
  }
  return { ok: true, bytes };
}

export interface CreateStdioMcpServerOptions {
  readonly apiUrl: string;
  readonly webUrl: string;
  readonly previewUrl?: string;
  readonly apiKey?: string;
  readonly fetchFn?: FetchFn;
  readonly inspectorUrl?: string;
}

export interface RuntimeCapabilities {
  readonly platform: "arti";
  readonly protocol: "mcp";
  readonly artifactTypes: ReadonlyArray<{
    readonly mimeType: ArtifactMimeType;
    readonly label: string;
    readonly rendererFamily: string;
    readonly defaultEntrypoint: string;
    readonly allowedExtensions: readonly string[];
    readonly maxPayloadBytes: number;
  }>;
  readonly rendererFamilies: readonly string[];
  readonly pinnedLibraries: Readonly<Record<string, string>>;
  readonly limits: {
    readonly maxVfsPathLength: number;
  };
  readonly sandbox: {
    readonly iframeSandbox: string;
    readonly cspSummary: string;
  };
}

export function getRuntimeCapabilities(): RuntimeCapabilities {
  return {
    platform: "arti",
    protocol: "mcp",
    artifactTypes: ARTIFACT_MIME_TYPES.map((mimeType) => {
      const meta = MIME_REGISTRY[mimeType];
      return {
        mimeType,
        label: meta.label,
        rendererFamily: meta.rendererFamily,
        defaultEntrypoint: meta.defaultEntrypoint,
        allowedExtensions: meta.allowedExtensions,
        maxPayloadBytes: meta.maxPayloadBytes,
      };
    }),
    rendererFamilies: [...RENDERER_FAMILIES],
    pinnedLibraries: {
      react: "19.0.0",
      "react-dom": "19.0.0",
      "lucide-react": "0.469.0",
      recharts: "2.15.0",
      "framer-motion": "11.15.0",
      d3: "7.9.0",
      three: "0.172.0",
      mermaid: "11.4.1",
      "vega-lite": "5.22.0",
    },
    limits: {
      maxVfsPathLength: MAX_VFS_PATH_LENGTH,
    },
    sandbox: {
      iframeSandbox: "allow-scripts allow-forms allow-downloads",
      cspSummary:
        "Strict isolated preview origin; no allow-same-origin; pinned CDN ESM imports only; no arbitrary network exfiltration.",
    },
  };
}

interface ArtiPreviewMeta {
  readonly previewUrl: string;
  readonly expiresAt: string;
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly previewOrigin: string;
}

interface ToolResultMeta {
  readonly [key: string]: unknown;
  readonly artiPreview?: ArtiPreviewMeta;
}

interface TextToolResult {
  readonly [key: string]: unknown;
  readonly content: Array<{ readonly type: "text"; readonly text: string }>;
  readonly structuredContent?: Record<string, unknown>;
  readonly _meta?: ToolResultMeta;
  readonly isError?: boolean;
}

function okResult(payload: unknown, meta?: ToolResultMeta): TextToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    ...(payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? { structuredContent: payload as Record<string, unknown> }
      : {}),
    ...(meta !== undefined ? { _meta: meta } : {}),
  };
}

function errorResult(payload: unknown): TextToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function formatToolError(err: unknown): TextToolResult {
  if (err instanceof StdioApiError) {
    const detailsObj =
      err.details !== null &&
      err.details !== undefined &&
      typeof err.details === "object" &&
      !Array.isArray(err.details)
        ? err.details
        : null;
    const hasTransitionPolicyDetails =
      detailsObj !== null &&
      (Array.isArray(detailsObj.reasons) || Array.isArray(detailsObj.allowedTransitions));

    return errorResult({
      error: {
        code: err.code,
        status: err.status,
        message: err.message,
        ...(hasTransitionPolicyDetails
          ? {
              action:
                "Inspect availableTransitions via get_card, satisfy required checks/workflowEvidence, or request human approval via request_input.",
            }
          : {}),
        ...(err.details !== undefined ? { details: err.details } : {}),
        ...(err.requestId !== undefined ? { requestId: err.requestId } : {}),
      },
    });
  }

  if (err instanceof Error) {
    return errorResult({
      error: {
        code: "INTERNAL_ERROR",
        message: err.message,
      },
    });
  }

  return errorResult({
    error: {
      code: "INTERNAL_ERROR",
      message: String(err),
    },
  });
}

function buildWorkbenchUrl(webUrl: string, artifactId: string, versionNumber: number): string {
  const base = webUrl.replace(/\/+$/, "");
  return `${base}/a/${encodeURIComponent(artifactId)}?v=${versionNumber}`;
}

function buildShareUrl(
  webUrl: string,
  artifact?: { readonly visibility?: string; readonly slug?: string | null },
): string | undefined {
  if (
    artifact !== undefined &&
    (artifact.visibility === "public" || artifact.visibility === "unlisted") &&
    typeof artifact.slug === "string" &&
    artifact.slug.length > 0
  ) {
    const base = webUrl.replace(/\/+$/, "");
    return `${base}/s/${encodeURIComponent(artifact.slug)}`;
  }
  return undefined;
}

function buildBoardUrl(webUrl: string, boardId: string): string {
  const base = webUrl.replace(/\/+$/, "");
  return `${base}/b/${encodeURIComponent(boardId)}`;
}

export function createStdioMcpServer(options: CreateStdioMcpServerOptions): McpServer {
  const client = new StdioApiClient({
    apiUrl: options.apiUrl,
    ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
    ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
  });
  const fetchFn: FetchFn = options.fetchFn ?? globalThis.fetch;
  const apiBaseUrl = options.apiUrl.replace(/\/+$/, "");
  const webUrl = options.webUrl.replace(/\/+$/, "");
  const previewOrigin = new URL(options.previewUrl ?? DEFAULT_PREVIEW_URL).origin;
  const apiOrigin = new URL(options.apiUrl).origin;
  const mcpAppToolMeta = buildMcpAppToolMeta();
  const mcpAppResourceMeta = buildMcpAppResourceMeta({
    previewOrigin,
    apiOrigin,
  });

  async function tryMintPreviewMeta(
    artifactId: string,
    version?: number | string,
  ): Promise<ToolResultMeta | undefined> {
    try {
      const minted = await client.mintPreviewToken(artifactId, version);
      return {
        artiPreview: {
          previewUrl: toOpaquePreviewUrl(minted.previewUrl, previewOrigin),
          expiresAt: minted.expiresAt,
          artifactId: minted.artifactId,
          versionNumber: minted.versionNumber,
          previewOrigin,
        },
      };
    } catch {
      return undefined;
    }
  }

  const server = new McpServer({
    name: "arti-mcp",
    version: "0.0.1",
  });

  // 1. create_artifact
  server.registerTool(
    "create_artifact",
    {
      title: "Create Artifact",
      description:
        "Create a new artifact and its initial immutable version in Arti. For images, and for code files already on disk, create the artifact first and then send them with create_artifact_asset_upload_ticket. Reference images by relative path, such as assets/hero.avif.",
      inputSchema: {
        title: z.string().min(1).max(200),
        description: z.string().max(2000).optional(),
        mimeType: artifactMimeTypeSchema,
        entrypoint: vfsPathSchema.optional(),
        visibility: visibilitySchema.optional(),
        tags: z.array(z.string().min(1).max(48)).max(20).optional(),
        folderId: folderIdSchema.nullable().optional(),
        changeSummary: z.string().max(500).optional(),
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
      },
      annotations: {
        title: "Create Artifact",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) => {
      try {
        const result = await client.createArtifact({
          title: args.title,
          mimeType: args.mimeType,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.entrypoint !== undefined ? { entrypoint: args.entrypoint } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.tags !== undefined ? { tags: args.tags } : {}),
          ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          ...(args.changeSummary !== undefined ? { changeSummary: args.changeSummary } : {}),
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.files !== undefined ? { files: args.files } : {}),
        });

        const submittedFiles: Record<string, string> =
          args.files !== undefined
            ? args.files
            : args.content !== undefined
              ? { [result.artifact.entrypoint]: args.content }
              : {};
        const layoutWarnings = detectLayoutWarnings(submittedFiles, result.artifact.mimeType);

        const versionNumber = result.latestVersion.versionNumber;
        const workbenchUrl = buildWorkbenchUrl(webUrl, result.artifact.id, versionNumber);
        const shareUrl = buildShareUrl(webUrl, result.artifact);
        const previewMeta = await tryMintPreviewMeta(result.artifact.id, versionNumber);

        return okResult(
          {
            artifactId: result.artifact.id,
            versionId: result.latestVersion.id,
            versionNumber,
            title: result.artifact.title,
            mimeType: result.artifact.mimeType,
            entrypoint: result.artifact.entrypoint,
            visibility: result.artifact.visibility,
            folderId: result.artifact.folderId,
            fileCount: result.latestVersion.fileCount,
            totalBytes: result.latestVersion.totalBytes,
            workbenchUrl,
            ...(shareUrl !== undefined ? { shareUrl } : {}),
            ...(result.files !== undefined ? { files: result.files } : {}),
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
          previewMeta,
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 2. update_artifact
  server.registerTool(
    "update_artifact",
    {
      title: "Update Artifact",
      description:
        "Update an artifact's metadata and/or commit a new immutable version (full snapshot or VFS file patch). When the changed files are already on disk, create_artifact_asset_upload_ticket is much faster than sending their content here. Uploaded images persist across content/files updates; remove them only with deleteFiles.",
      inputSchema: {
        artifactId: artifactIdSchema,
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).nullable().optional(),
        tags: z.array(z.string().min(1).max(48)).max(20).optional(),
        visibility: visibilitySchema.optional(),
        folderId: folderIdSchema.nullable().optional(),
        baseVersion: z.number().int().min(1).optional(),
        changeSummary: z.string().max(500).optional(),
        entrypoint: vfsPathSchema.optional(),
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
        upsertFiles: z.record(z.string(), z.string()).optional(),
        deleteFiles: z.array(z.string().min(1)).optional(),
      },
      annotations: {
        title: "Update Artifact",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) => {
      try {
        const hasMetadataUpdate =
          args.title !== undefined ||
          args.description !== undefined ||
          args.tags !== undefined ||
          args.visibility !== undefined ||
          args.folderId !== undefined;
        const hasVersionUpdate =
          args.content !== undefined ||
          args.files !== undefined ||
          args.upsertFiles !== undefined ||
          args.deleteFiles !== undefined;

        if (!hasMetadataUpdate && !hasVersionUpdate) {
          return errorResult({
            error: {
              code: "VALIDATION_ERROR",
              message:
                "Provide at least one metadata field (title, description, tags, visibility, folderId) or version payload (content, files, upsertFiles, deleteFiles).",
            },
          });
        }

        const updatedArtifact = hasMetadataUpdate
          ? await client.updateArtifactMetadata(args.artifactId, {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.tags !== undefined ? { tags: args.tags } : {}),
              ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
              ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
            })
          : undefined;

        const createdVersion = hasVersionUpdate
          ? await client.createVersion(args.artifactId, {
              ...(args.baseVersion !== undefined ? { baseVersion: args.baseVersion } : {}),
              ...(args.changeSummary !== undefined ? { changeSummary: args.changeSummary } : {}),
              ...(args.entrypoint !== undefined ? { entrypoint: args.entrypoint } : {}),
              ...(args.content !== undefined ? { content: args.content } : {}),
              ...(args.files !== undefined ? { files: args.files } : {}),
              ...(args.upsertFiles !== undefined ? { upsertFiles: args.upsertFiles } : {}),
              ...(args.deleteFiles !== undefined ? { deleteFiles: args.deleteFiles } : {}),
            })
          : undefined;

        const patchedFiles: Record<string, string> =
          args.files !== undefined
            ? args.files
            : args.upsertFiles !== undefined
              ? args.upsertFiles
              : args.content !== undefined
                ? { [args.entrypoint ?? "index.html"]: args.content }
                : {};
        const inferredMimeType: ArtifactMimeType =
          updatedArtifact?.mimeType ??
          (Object.keys(patchedFiles).some((p) => /\.(?:tsx|jsx)$/i.test(p))
            ? "application/vnd.arti.react"
            : Object.keys(patchedFiles).some((p) => /\.mdx$/i.test(p))
              ? "text/mdx"
              : "text/html");
        const layoutWarnings =
          Object.keys(patchedFiles).length > 0
            ? detectLayoutWarnings(patchedFiles, inferredMimeType)
            : [];

        const versionNumber =
          createdVersion?.version.versionNumber ?? updatedArtifact?.latestVersionNumber ?? 1;
        const workbenchUrl = buildWorkbenchUrl(webUrl, args.artifactId, versionNumber);
        const shareUrl = buildShareUrl(webUrl, updatedArtifact);
        const previewMeta = await tryMintPreviewMeta(args.artifactId, versionNumber);
        const title = updatedArtifact?.title ?? args.title;
        const mimeType =
          updatedArtifact?.mimeType ??
          (Object.keys(patchedFiles).length > 0 ? inferredMimeType : undefined);

        return okResult(
          {
            artifactId: args.artifactId,
            versionNumber,
            ...(title !== undefined ? { title } : {}),
            ...(mimeType !== undefined ? { mimeType } : {}),
            workbenchUrl,
            ...(shareUrl !== undefined ? { shareUrl } : {}),
            ...(createdVersion !== undefined
              ? {
                  versionId: createdVersion.version.id,
                  version: createdVersion.version,
                  files: createdVersion.files,
                }
              : {}),
            ...(updatedArtifact !== undefined ? { artifact: updatedArtifact } : {}),
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
          previewMeta,
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 3. get_artifact
  server.registerTool(
    "get_artifact",
    {
      title: "Get Artifact",
      description:
        "Fetch artifact metadata, version manifest, source files, and canonical preview/workbench URLs.",
      inputSchema: {
        artifactId: artifactIdSchema,
        version: versionRefSchema.optional(),
        includeContent: z.boolean().optional(),
        paths: z.array(vfsPathSchema).optional(),
      },
      annotations: {
        title: "Get Artifact",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: buildMcpAppToolMeta({ widgetAccessible: true }),
    },
    async (args) => {
      try {
        const detail = await client.getArtifact(args.artifactId, { includeFiles: true });
        const targetVersionDetail =
          args.version !== undefined
            ? await client.getVersion(args.artifactId, String(args.version))
            : { version: detail.latestVersion, files: detail.files ?? [] };

        const includeContent = args.includeContent !== false;
        const contents: Record<string, string> = {};
        if (includeContent) {
          const versionRef = String(targetVersionDetail.version.versionNumber);
          const pathFilter = args.paths !== undefined ? new Set(args.paths) : null;
          const filesToFetch = targetVersionDetail.files.filter(
            (file) =>
              !isArtifactAssetMimeType(file.mimeType) &&
              (pathFilter === null || pathFilter.has(file.path)),
          );
          for (const file of filesToFetch) {
            contents[file.path] = await client.getVersionFile(
              args.artifactId,
              versionRef,
              file.path,
            );
          }
        }

        const assets = listAssets(targetVersionDetail.files);
        const assetNotes = buildAssetNotes(assets, args.paths);
        const versionNumber = targetVersionDetail.version.versionNumber;
        const workbenchUrl = buildWorkbenchUrl(webUrl, detail.artifact.id, versionNumber);
        const shareUrl = buildShareUrl(webUrl, detail.artifact);
        const previewMeta = await tryMintPreviewMeta(detail.artifact.id, versionNumber);

        return okResult(
          {
            artifactId: detail.artifact.id,
            versionId: targetVersionDetail.version.id,
            versionNumber,
            title: detail.artifact.title,
            mimeType: detail.artifact.mimeType,
            entrypoint: detail.artifact.entrypoint,
            visibility: detail.artifact.visibility,
            workbenchUrl,
            ...(shareUrl !== undefined ? { shareUrl } : {}),
            artifact: detail.artifact,
            version: targetVersionDetail.version,
            files: targetVersionDetail.files,
            ...(assets.length > 0 ? { assets } : {}),
            ...(includeContent ? { contents } : {}),
            ...(assetNotes.length > 0 ? { notes: assetNotes } : {}),
          },
          previewMeta,
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 4. list_artifacts
  server.tool(
    "list_artifacts",
    "List and filter artifacts in the current workspace with cursor pagination.",
    {
      q: z.string().min(1).max(200).optional(),
      mimeType: artifactMimeTypeSchema.optional(),
      tag: z.string().min(1).max(48).optional(),
      visibility: visibilitySchema.optional(),
      folderId: z.union([folderIdSchema, z.literal("root")]).optional(),
      sort: artifactSortFieldSchema.optional(),
      order: sortOrderSchema.optional(),
      cursor: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    {
      title: "List Artifacts",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async (args) => {
      try {
        const page = await client.listArtifacts({
          ...(args.q !== undefined ? { q: args.q } : {}),
          ...(args.mimeType !== undefined ? { mimeType: args.mimeType } : {}),
          ...(args.tag !== undefined ? { tag: args.tag } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          ...(args.sort !== undefined ? { sort: args.sort } : {}),
          ...(args.order !== undefined ? { order: args.order } : {}),
          ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        });
        return okResult(page);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 5. revert_artifact
  server.registerTool(
    "revert_artifact",
    {
      title: "Revert Artifact",
      description: "Restore a prior immutable version of an artifact as a new head version.",
      inputSchema: {
        artifactId: artifactIdSchema,
        targetVersion: versionRefSchema,
        changeSummary: z.string().max(500).optional(),
      },
      annotations: {
        title: "Revert Artifact",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) => {
      try {
        const restored = await client.restoreVersion(args.artifactId, {
          targetVersion: args.targetVersion,
          ...(args.changeSummary !== undefined ? { changeSummary: args.changeSummary } : {}),
        });
        const versionNumber = restored.version.versionNumber;
        const workbenchUrl = buildWorkbenchUrl(webUrl, args.artifactId, versionNumber);
        const previewMeta = await tryMintPreviewMeta(args.artifactId, versionNumber);
        return okResult(
          {
            artifactId: args.artifactId,
            versionId: restored.version.id,
            versionNumber,
            workbenchUrl,
            version: restored.version,
            files: restored.files,
          },
          previewMeta,
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 6. publish_artifact
  server.registerTool(
    "publish_artifact",
    {
      title: "Publish Artifact",
      description:
        "Publish an artifact with public or unlisted visibility and return canonical share/embed URLs. siteName gives it a readable address, https://<siteName>-<workspace alias>.<domain>, unique within the workspace; null removes it.",
      inputSchema: {
        artifactId: artifactIdSchema,
        visibility: z.enum(["public", "unlisted"]).optional(),
        version: versionRefSchema.optional(),
        slug: customSlugSchema.optional(),
        siteName: siteNameSchema.nullable().optional(),
      },
      annotations: {
        title: "Publish Artifact",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) => {
      try {
        const published = await client.publishArtifact(args.artifactId, {
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.version !== undefined ? { version: args.version } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
          ...(args.siteName !== undefined ? { siteName: args.siteName } : {}),
        });
        const requestedVersion = args.version ?? published.artifact.latestVersionNumber;
        const previewMeta = await tryMintPreviewMeta(published.artifact.id, requestedVersion);
        const versionNumber =
          previewMeta?.artiPreview?.versionNumber ??
          (typeof args.version === "number"
            ? args.version
            : published.artifact.latestVersionNumber);
        const workbenchUrl = buildWorkbenchUrl(webUrl, published.artifact.id, versionNumber);
        return okResult(
          {
            ...published,
            artifactId: published.artifact.id,
            versionId: published.publishedVersionId,
            versionNumber,
            title: published.artifact.title,
            mimeType: published.artifact.mimeType,
            workbenchUrl,
            shareUrl: published.publicUrl,
          },
          previewMeta,
        );
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 7. delete_artifact
  server.tool(
    "delete_artifact",
    "Soft-delete an owned artifact from the workspace.",
    {
      artifactId: artifactIdSchema,
    },
    {
      title: "Delete Artifact",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    async (args) => {
      try {
        await client.deleteArtifact(args.artifactId);
        return okResult({
          deleted: true,
          artifactId: args.artifactId,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 8. validate_artifact
  server.tool(
    "validate_artifact",
    "Dry-run compile and validate artifact source code without persisting, returning structured diagnostics and resolved imports.",
    {
      mimeType: artifactMimeTypeSchema,
      entrypoint: vfsPathSchema.optional(),
      content: z.string().optional(),
      files: z.record(z.string(), z.string()).optional(),
      assetPaths: z
        .array(vfsPathSchema)
        .max(500)
        .optional()
        .describe("Paths of uploaded images that the source imports or references."),
    },
    {
      title: "Validate Artifact",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async (args) => {
      if (args.content === undefined && args.files === undefined) {
        return errorResult({
          error: {
            code: "VALIDATION_ERROR",
            message: "Provide either 'content' or 'files' when validating an artifact.",
          },
        });
      }
      if (args.content !== undefined && args.files !== undefined) {
        return errorResult({
          error: {
            code: "VALIDATION_ERROR",
            message: "Provide either 'content' or 'files', not both.",
          },
        });
      }
      try {
        const validation = await client.validateArtifact({
          mimeType: args.mimeType,
          ...(args.entrypoint !== undefined ? { entrypoint: args.entrypoint } : {}),
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.files !== undefined ? { files: args.files } : {}),
          ...(args.assetPaths !== undefined ? { assetPaths: args.assetPaths } : {}),
        });
        return validation.valid ? okResult(validation) : errorResult(validation);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 9. inspect_artifact
  server.tool(
    "inspect_artifact",
    "Run headless browser inspection on a rendered artifact (delegates to INSPECTOR_URL when configured).",
    {
      artifactId: artifactIdSchema,
      version: versionRefSchema.optional(),
      viewport: z
        .object({
          width: z.number().int().min(320).max(3840),
          height: z.number().int().min(240).max(2160),
        })
        .optional(),
    },
    {
      title: "Inspect Artifact",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async (args) => {
      if (options.inspectorUrl === undefined || options.inspectorUrl.trim().length === 0) {
        const versionNum = typeof args.version === "number" ? args.version : undefined;
        const workbenchUrl =
          versionNum !== undefined
            ? buildWorkbenchUrl(webUrl, args.artifactId, versionNum)
            : `${webUrl}/a/${encodeURIComponent(args.artifactId)}`;
        return okResult({
          status: "inspector_unavailable",
          artifactId: args.artifactId,
          version: args.version ?? "latest",
          workbenchUrl,
          message:
            "Headless browser inspector is not configured. Set INSPECTOR_URL (and run docker compose --profile inspector) to enable live Playwright inspection.",
          manualAlternative: `Manual verification: open ${workbenchUrl} in a browser to inspect rendering and console output, or call validate_artifact for static compile checks.`,
        });
      }

      try {
        const inspectorBase = options.inspectorUrl.replace(/\/+$/, "");
        const response = await fetchFn(`${inspectorBase}/inspect`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            artifactId: args.artifactId,
            ...(args.version !== undefined ? { version: args.version } : {}),
            ...(args.viewport !== undefined ? { viewport: args.viewport } : {}),
          }),
        });

        if (!response.ok) {
          const text = await response.text();
          return errorResult({
            error: {
              code: "INSPECTOR_ERROR",
              status: response.status,
              message: text.length > 0 ? text.slice(0, 300) : `Inspector HTTP ${response.status}`,
            },
          });
        }

        const data: unknown = await response.json();
        return okResult(data);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // create_artifact_asset_upload_ticket
  server.registerTool(
    "create_artifact_asset_upload_ticket",
    {
      title: MCP_TOOL_ANNOTATIONS.create_artifact_asset_upload_ticket.title,
      description:
        "Mint a short-lived, single-use URL for uploading files from disk into an existing artifact with curl, without passing their content through the model context. Takes code and any other UTF-8 text file (including the entrypoint and SVG) and PNG, JPEG, GIF, WebP, or AVIF images. Much faster than update_artifact when the files already exist on disk. Adds or replaces only the given paths, and creates one new version. Up to 10 MiB per file, 25 MiB per upload, any number of files.",
      inputSchema: {
        artifactId: artifactIdSchema,
        ...artifactAssetUploadTicketRequestSchema.shape,
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_artifact_asset_upload_ticket,
    },
    async (args) => {
      try {
        const { artifactId, ...request } = args;
        const pathErrors = request.paths
          .map(describeUnsupportedAssetPath)
          .filter((message) => message !== null);
        if (pathErrors.length > 0) {
          return errorResult({
            error: { code: "VALIDATION_ERROR", message: pathErrors.join("\n") },
          });
        }

        const ticket = await client.createArtifactAssetUploadTicket(artifactId, request);
        const uploadCommand = buildAssetUploadCommand(ticket.uploadUrl, ticket.paths);
        // Plain text rather than JSON, so the command can be pasted without unescaping.
        return {
          content: [
            { type: "text" as const, text: formatAssetUploadTicketText(ticket, uploadCommand) },
          ],
          structuredContent: { ...ticket, uploadCommand },
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 10. list_runtime_capabilities
  server.tool(
    "list_runtime_capabilities",
    "Return supported artifact MIME types, pinned libraries, compiler limits, and sandbox CSP rules.",
    {},
    {
      title: "List Runtime Capabilities",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async () => {
      return okResult(getRuntimeCapabilities());
    },
  );

  // 11. create_folder
  server.registerTool(
    "create_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.create_folder.title,
      description:
        "Create a new folder in the current workspace to organize artifacts and nested subfolders.",
      inputSchema: {
        name: z.string().min(1).max(120),
        parentId: folderIdSchema.nullable().optional(),
        visibility: visibilitySchema.optional(),
        slug: customSlugSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_folder,
    },
    async (args) => {
      try {
        const folder = await client.createFolder({
          name: args.name,
          ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });
        return okResult({ folder });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 12. list_folders
  server.registerTool(
    "list_folders",
    {
      title: MCP_TOOL_ANNOTATIONS.list_folders.title,
      description:
        "List all folders in the current workspace as both a flat list and a nested folder tree.",
      inputSchema: {},
      annotations: MCP_TOOL_ANNOTATIONS.list_folders,
    },
    async () => {
      try {
        const response = await client.listFolders();
        const tree = buildFolderTree(response.items);
        return okResult({ items: response.items, tree });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 13. update_folder
  server.registerTool(
    "update_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.update_folder.title,
      description: "Update a folder's name, parent folder, visibility, or custom slug.",
      inputSchema: {
        id: folderIdSchema,
        name: z.string().min(1).max(120).optional(),
        parentId: folderIdSchema.nullable().optional(),
        visibility: visibilitySchema.optional(),
        slug: customSlugSchema.nullable().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.update_folder,
    },
    async (args) => {
      try {
        const hasUpdate =
          args.name !== undefined ||
          args.parentId !== undefined ||
          args.visibility !== undefined ||
          args.slug !== undefined;
        if (!hasUpdate) {
          return errorResult({
            error: {
              code: "VALIDATION_ERROR",
              message: "Provide at least one field to update (name, parentId, visibility, slug).",
            },
          });
        }

        const folder = await client.updateFolder(args.id, {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });
        return okResult({ folder });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 14. delete_folder
  server.registerTool(
    "delete_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.delete_folder.title,
      description: "Delete a folder from the current workspace.",
      inputSchema: {
        id: folderIdSchema,
      },
      annotations: MCP_TOOL_ANNOTATIONS.delete_folder,
    },
    async (args) => {
      try {
        await client.deleteFolder(args.id);
        return okResult({
          deleted: true,
          folderId: args.id,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 15. publish_folder
  server.registerTool(
    "publish_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.publish_folder.title,
      description:
        "Publish a folder with public or unlisted visibility and return its canonical share URL.",
      inputSchema: {
        id: folderIdSchema,
        visibility: z.enum(["public", "unlisted"]).optional(),
        slug: customSlugSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.publish_folder,
    },
    async (args) => {
      try {
        const published = await client.publishFolder(args.id, {
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });
        return okResult({
          folder: published.folder,
          slug: published.slug,
          publicUrl: published.publicUrl,
          shareUrl: published.publicUrl,
          visibility: published.folder.visibility,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 16. list_boards
  server.registerTool(
    "list_boards",
    {
      title: MCP_TOOL_ANNOTATIONS.list_boards.title,
      description:
        "List Arti Boards in the current workspace with per-column card counts, needs-input counts, and Studio URLs.",
      inputSchema: {
        folderId: folderIdSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.list_boards,
    },
    async (args) => {
      try {
        const response = await client.listBoards(args.folderId);
        const items = response.items.map((board) => ({
          ...board,
          studioUrl: buildBoardUrl(webUrl, board.id),
        }));
        return okResult({ items });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 17. create_board
  server.registerTool(
    "create_board",
    {
      title: MCP_TOOL_ANNOTATIONS.create_board.title,
      description:
        "Create a new Arti Board (optionally linked to a folder, spec artifact, or workflow preset such as default, delivery_gated, or agent_autonomous).",
      inputSchema: {
        title: z.string().trim().min(1).max(200),
        description: z.string().max(4000).nullable().optional(),
        folderId: folderIdSchema.nullable().optional(),
        specArtifactId: artifactIdSchema.nullable().optional(),
        workflowPresetId: workflowPresetIdSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_board,
    },
    async (args) => {
      try {
        const board = await client.createBoard({
          title: args.title,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          ...(args.specArtifactId !== undefined ? { specArtifactId: args.specArtifactId } : {}),
          ...(args.workflowPresetId !== undefined
            ? { workflowPresetId: args.workflowPresetId }
            : {}),
        });
        return okResult({
          board,
          studioUrl: buildBoardUrl(webUrl, board.id),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 18. get_board
  server.registerTool(
    "get_board",
    {
      title: MCP_TOOL_ANNOTATIONS.get_board.title,
      description:
        "Fetch a board summary, its workflow configuration (lanes, transition policies, operational merge/deploy policy), and its ordered cards (including inputRequest answers for resuming blocked work), with optional column/agent filters. Pass includeDescriptions: false to omit card descriptions for compact output.",
      inputSchema: {
        boardId: boardIdSchema,
        column: boardColumnSchema.optional(),
        claimedBy: z.string().min(1).max(120).optional(),
        needsInputOnly: z.boolean().optional(),
        includeDescriptions: z.boolean().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_board,
    },
    async (args) => {
      try {
        const detail = await client.getBoard(args.boardId, {
          ...(args.column !== undefined ? { column: args.column } : {}),
          ...(args.claimedBy !== undefined ? { claimedBy: args.claimedBy } : {}),
          ...(args.needsInputOnly !== undefined ? { needsInputOnly: args.needsInputOnly } : {}),
        });
        const includeDescriptions = args.includeDescriptions !== false;
        const cards = detail.cards.map((card) => {
          const { attachmentCount, description, ...rest } = card;
          return {
            ...rest,
            ...(includeDescriptions ? { description } : {}),
            ...(typeof attachmentCount === "number" && attachmentCount > 0
              ? { attachmentCount }
              : {}),
          };
        });
        return okResult({
          board: detail.board,
          ...(detail.board.workflow !== undefined ? { workflow: detail.board.workflow } : {}),
          cards,
          studioUrl: buildBoardUrl(webUrl, detail.board.id),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 19. get_card
  server.registerTool(
    "get_card",
    {
      title: MCP_TOOL_ANNOTATIONS.get_card.title,
      description:
        "Fetch full details for a single board card including its description, revision, workflow evidence, active/stale approvals, available workflow transitions, attachment metadata, and event history.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_card,
    },
    async (args) => {
      try {
        const [detail, attachmentPage] = await Promise.all([
          client.getCard(args.boardId, args.cardId),
          client.listCardAttachments(args.boardId, args.cardId, {
            limit: MAX_BOARD_ATTACHMENTS_PER_CARD,
            offset: 0,
          }),
        ]);
        return okResult({
          card: detail.card,
          attachments: attachmentPage.attachments,
          events: detail.events,
          approvals: detail.approvals ?? [],
          availableTransitions: detail.availableTransitions ?? [],
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 19. create_card
  server.registerTool(
    "create_card",
    {
      title: MCP_TOOL_ANNOTATIONS.create_card.title,
      description: "Create a new work card on an Arti Board.",
      inputSchema: {
        boardId: boardIdSchema,
        title: z.string().trim().min(1).max(240),
        description: z.string().max(16000).nullable().optional(),
        column: boardColumnSchema.optional(),
        priority: cardPrioritySchema.optional(),
        tags: z.array(z.string().trim().min(1).max(48)).max(32).optional(),
        linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
        externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
        blocked: z.boolean().optional(),
        blockedReason: z.string().max(500).nullable().optional(),
        blockedByCardIds: z.array(boardCardIdSchema).max(20).optional(),
        workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_card,
    },
    async (args) => {
      try {
        const card = await client.createCard(args.boardId, {
          title: args.title,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.column !== undefined ? { column: args.column } : {}),
          ...(args.priority !== undefined ? { priority: args.priority } : {}),
          ...(args.tags !== undefined ? { tags: args.tags } : {}),
          ...(args.linkedArtifactIds !== undefined
            ? { linkedArtifactIds: args.linkedArtifactIds }
            : {}),
          ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
          ...(args.blocked !== undefined ? { blocked: args.blocked } : {}),
          ...(args.blockedReason !== undefined ? { blockedReason: args.blockedReason } : {}),
          ...(args.blockedByCardIds !== undefined
            ? { blockedByCardIds: args.blockedByCardIds }
            : {}),
          ...(args.workflowEvidence !== undefined
            ? { workflowEvidence: args.workflowEvidence }
            : {}),
          actorType: "agent",
        });
        return okResult({
          card,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 20. update_card
  server.registerTool(
    "update_card",
    {
      title: MCP_TOOL_ANNOTATIONS.update_card.title,
      description:
        "Update a board card's fields, move it across columns, extend its lease via heartbeat, or release its claim.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        title: z.string().trim().min(1).max(240).optional(),
        description: z.string().max(16000).nullable().optional(),
        column: boardColumnSchema.optional(),
        position: z.number().int().nonnegative().optional(),
        priority: cardPrioritySchema.optional(),
        tags: z.array(z.string().trim().min(1).max(48)).max(32).optional(),
        linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
        externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
        progressNote: z.string().max(2000).nullable().optional(),
        agentStatus: cardAgentStatusSchema.optional(),
        blocked: z.boolean().optional(),
        blockedReason: z.string().max(500).nullable().optional(),
        blockedByCardIds: z.array(boardCardIdSchema).max(20).optional(),
        workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
        heartbeat: z.boolean().optional(),
        release: z.boolean().optional(),
        agentName: z.string().trim().min(1).max(120).optional(),
        leaseSeconds: z.number().int().min(30).max(86400).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.update_card,
    },
    async (args) => {
      try {
        if (args.heartbeat === true && args.release === true) {
          return errorResult({
            error: {
              code: "VALIDATION_ERROR",
              message:
                "Cannot set both 'heartbeat' and 'release' to true in the same update_card call.",
            },
          });
        }

        const hasFieldPatch =
          args.title !== undefined ||
          args.description !== undefined ||
          args.column !== undefined ||
          args.position !== undefined ||
          args.priority !== undefined ||
          args.tags !== undefined ||
          args.linkedArtifactIds !== undefined ||
          args.externalLinks !== undefined ||
          args.blocked !== undefined ||
          args.blockedReason !== undefined ||
          args.blockedByCardIds !== undefined ||
          args.workflowEvidence !== undefined;
        const hasStatusPatch = args.progressNote !== undefined || args.agentStatus !== undefined;

        let card: BoardCard;

        if (args.heartbeat === true) {
          if (args.agentName === undefined) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message: "Provide 'agentName' when 'heartbeat' is true.",
              },
            });
          }
          if (hasFieldPatch) {
            await client.updateCard(args.boardId, args.cardId, {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.column !== undefined ? { column: args.column } : {}),
              ...(args.position !== undefined ? { position: args.position } : {}),
              ...(args.priority !== undefined ? { priority: args.priority } : {}),
              ...(args.tags !== undefined ? { tags: args.tags } : {}),
              ...(args.linkedArtifactIds !== undefined
                ? { linkedArtifactIds: args.linkedArtifactIds }
                : {}),
              ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
              ...(args.blocked !== undefined ? { blocked: args.blocked } : {}),
              ...(args.blockedReason !== undefined ? { blockedReason: args.blockedReason } : {}),
              ...(args.blockedByCardIds !== undefined
                ? { blockedByCardIds: args.blockedByCardIds }
                : {}),
              ...(args.workflowEvidence !== undefined
                ? { workflowEvidence: args.workflowEvidence }
                : {}),
              actorType: "agent",
              actorName: args.agentName,
            });
          }
          card = await client.heartbeatCard(args.boardId, args.cardId, {
            agentName: args.agentName,
            ...(args.leaseSeconds !== undefined ? { leaseSeconds: args.leaseSeconds } : {}),
            ...(args.progressNote !== undefined ? { progressNote: args.progressNote } : {}),
            ...(args.agentStatus !== undefined ? { agentStatus: args.agentStatus } : {}),
          });
        } else if (args.release === true) {
          if (hasFieldPatch || hasStatusPatch) {
            await client.updateCard(args.boardId, args.cardId, {
              ...(args.title !== undefined ? { title: args.title } : {}),
              ...(args.description !== undefined ? { description: args.description } : {}),
              ...(args.column !== undefined ? { column: args.column } : {}),
              ...(args.position !== undefined ? { position: args.position } : {}),
              ...(args.priority !== undefined ? { priority: args.priority } : {}),
              ...(args.tags !== undefined ? { tags: args.tags } : {}),
              ...(args.linkedArtifactIds !== undefined
                ? { linkedArtifactIds: args.linkedArtifactIds }
                : {}),
              ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
              ...(args.progressNote !== undefined ? { progressNote: args.progressNote } : {}),
              ...(args.agentStatus !== undefined ? { agentStatus: args.agentStatus } : {}),
              ...(args.blocked !== undefined ? { blocked: args.blocked } : {}),
              ...(args.blockedReason !== undefined ? { blockedReason: args.blockedReason } : {}),
              ...(args.blockedByCardIds !== undefined
                ? { blockedByCardIds: args.blockedByCardIds }
                : {}),
              ...(args.workflowEvidence !== undefined
                ? { workflowEvidence: args.workflowEvidence }
                : {}),
              actorType: "agent",
              ...(args.agentName !== undefined ? { actorName: args.agentName } : {}),
            });
          }
          card = await client.releaseCard(args.boardId, args.cardId, {
            ...(args.agentName !== undefined ? { agentName: args.agentName } : {}),
            ...(args.progressNote !== undefined && args.progressNote !== null
              ? { reason: args.progressNote }
              : {}),
          });
        } else {
          if (!hasFieldPatch && !hasStatusPatch) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message:
                  "Provide at least one card field to update, or set 'heartbeat: true' or 'release: true'.",
              },
            });
          }
          card = await client.updateCard(args.boardId, args.cardId, {
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.description !== undefined ? { description: args.description } : {}),
            ...(args.column !== undefined ? { column: args.column } : {}),
            ...(args.position !== undefined ? { position: args.position } : {}),
            ...(args.priority !== undefined ? { priority: args.priority } : {}),
            ...(args.tags !== undefined ? { tags: args.tags } : {}),
            ...(args.linkedArtifactIds !== undefined
              ? { linkedArtifactIds: args.linkedArtifactIds }
              : {}),
            ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
            ...(args.progressNote !== undefined ? { progressNote: args.progressNote } : {}),
            ...(args.agentStatus !== undefined ? { agentStatus: args.agentStatus } : {}),
            ...(args.blocked !== undefined ? { blocked: args.blocked } : {}),
            ...(args.blockedReason !== undefined ? { blockedReason: args.blockedReason } : {}),
            ...(args.blockedByCardIds !== undefined
              ? { blockedByCardIds: args.blockedByCardIds }
              : {}),
            ...(args.workflowEvidence !== undefined
              ? { workflowEvidence: args.workflowEvidence }
              : {}),
            actorType: "agent",
            ...(args.agentName !== undefined ? { actorName: args.agentName } : {}),
          });
        }

        return okResult({
          card,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 21. claim_card
  server.registerTool(
    "claim_card",
    {
      title: MCP_TOOL_ANNOTATIONS.claim_card.title,
      description:
        "Atomically claim a specific ready card or omit cardId to claim the highest-priority ready card on the board.",
      inputSchema: {
        boardId: boardIdSchema,
        agentName: z.string().trim().min(1).max(120),
        cardId: boardCardIdSchema.optional(),
        leaseSeconds: z.number().int().min(30).max(86400).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.claim_card,
    },
    async (args) => {
      try {
        const claimPayload = {
          agentName: args.agentName,
          ...(args.leaseSeconds !== undefined ? { leaseSeconds: args.leaseSeconds } : {}),
        };
        const card =
          args.cardId !== undefined
            ? await client.claimCard(args.boardId, args.cardId, claimPayload)
            : (await client.claimNextCard(args.boardId, claimPayload)).card;
        return okResult({
          claimed: card !== null,
          card,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 22. request_input
  server.registerTool(
    "request_input",
    {
      title: MCP_TOOL_ANNOTATIONS.request_input.title,
      description:
        "Move a card to needs_input and ask a structured question (text, choice, or approval) for human input.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        question: z.string().trim().min(1).max(2000),
        kind: cardInputKindSchema.optional(),
        options: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
        actorName: z.string().trim().min(1).max(120).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.request_input,
    },
    async (args) => {
      try {
        const card = await client.requestCardInput(args.boardId, args.cardId, {
          question: args.question,
          kind: args.kind ?? "text",
          ...(args.options !== undefined ? { options: args.options } : {}),
          ...(args.actorName !== undefined ? { agentName: args.actorName } : {}),
        });
        return okResult({
          card,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 23. submit_for_review
  server.registerTool(
    "submit_for_review",
    {
      title: MCP_TOOL_ANNOTATIONS.submit_for_review.title,
      description:
        "Move a card to in_review with a deliverable summary, linked Arti artifact IDs, and external links (e.g. PR URL).",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        summary: z.string().trim().min(1).max(8000).optional(),
        linkedArtifactIds: z.array(artifactIdSchema).max(64).optional(),
        externalLinks: z.array(cardExternalLinkSchema).max(64).optional(),
        workflowEvidence: cardWorkflowEvidenceSchema.nullable().optional(),
        actorName: z.string().trim().min(1).max(120).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.submit_for_review,
    },
    async (args) => {
      try {
        const card = await client.submitCardForReview(args.boardId, args.cardId, {
          summary: args.summary ?? "Submitted for review",
          ...(args.linkedArtifactIds !== undefined
            ? { linkedArtifactIds: args.linkedArtifactIds }
            : {}),
          ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
          ...(args.workflowEvidence !== undefined
            ? { workflowEvidence: args.workflowEvidence }
            : {}),
          ...(args.actorName !== undefined ? { agentName: args.actorName } : {}),
        });
        return okResult({
          card,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 24. sync_board_from_spec
  server.registerTool(
    "sync_board_from_spec",
    {
      title: MCP_TOOL_ANNOTATIONS.sync_board_from_spec.title,
      description:
        "Idempotently seed or update board cards from a linked arti:specs artifact's spec-meta.json phases.",
      inputSchema: {
        boardId: boardIdSchema,
        specArtifactId: artifactIdSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.sync_board_from_spec,
    },
    async (args) => {
      try {
        const result = await client.syncBoardFromSpec(args.boardId, {
          ...(args.specArtifactId !== undefined ? { specArtifactId: args.specArtifactId } : {}),
        });
        return okResult({
          ...result,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 25. list_card_attachments
  server.registerTool(
    "list_card_attachments",
    {
      title: MCP_TOOL_ANNOTATIONS.list_card_attachments.title,
      description:
        "List paginated attachment metadata for a board card without returning binary bytes or base64 payloads.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        limit: z.number().int().min(1).max(MAX_BOARD_ATTACHMENTS_PER_CARD).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.list_card_attachments,
    },
    async (args) => {
      try {
        const result = await client.listCardAttachments(args.boardId, args.cardId, {
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
        });
        return okResult({
          boardId: args.boardId,
          cardId: args.cardId,
          attachments: result.attachments,
          total: result.total,
          limit: result.limit,
          offset: result.offset,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 26. get_card_attachment
  server.registerTool(
    "get_card_attachment",
    {
      title: MCP_TOOL_ANNOTATIONS.get_card_attachment.title,
      description:
        "Fetch attachment metadata and (when mode is 'content') inline raster images as MCP image blocks, bounded UTF-8 text for text files, or safe download instructions for PDFs and oversized files.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        attachmentId: attachmentIdSchema,
        mode: z.enum(["metadata", "content"]).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_card_attachment,
    },
    async (args) => {
      try {
        const mode = args.mode ?? "content";
        let attachment: BoardCardAttachment | undefined;
        let offset = 0;
        const pageSize = 100;
        while (attachment === undefined) {
          const page = await client.listCardAttachments(args.boardId, args.cardId, {
            limit: pageSize,
            offset,
          });
          attachment = page.attachments.find((item) => item.id === args.attachmentId);
          offset += page.attachments.length;
          if (attachment !== undefined || offset >= page.total || page.attachments.length === 0) {
            break;
          }
        }

        if (attachment === undefined) {
          return errorResult({
            error: {
              code: "NOT_FOUND",
              status: 404,
              message: `Attachment "${args.attachmentId}" not found on card "${args.cardId}".`,
            },
          });
        }

        const downloadUrl = `${apiBaseUrl}/v1/boards/${encodeURIComponent(args.boardId)}/cards/${encodeURIComponent(args.cardId)}/attachments/${encodeURIComponent(args.attachmentId)}/download`;

        if (mode === "metadata") {
          return okResult({
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            downloadUrl,
          });
        }

        if (attachment.sizeBytes > MAX_MCP_INLINE_ATTACHMENT_BYTES) {
          return okResult({
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            inlineContentReturned: false,
            reason: `Attachment (${attachment.sizeBytes} bytes) exceeds the ${MAX_MCP_INLINE_ATTACHMENT_BYTES} byte (5 MiB) inline MCP limit. Download it directly via downloadUrl.`,
            downloadUrl,
          });
        }

        if (attachment.detectedMimeType === "application/pdf") {
          return okResult({
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            inlineContentReturned: false,
            reason:
              "PDF attachments are not returned inline over MCP. Download the file directly via downloadUrl.",
            downloadUrl,
          });
        }

        const downloaded = await client.downloadCardAttachment(
          args.boardId,
          args.cardId,
          args.attachmentId,
        );

        if (downloaded.bytes.byteLength > MAX_MCP_INLINE_ATTACHMENT_BYTES) {
          return okResult({
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            inlineContentReturned: false,
            reason: `Attachment (${downloaded.bytes.byteLength} bytes) exceeds the ${MAX_MCP_INLINE_ATTACHMENT_BYTES} byte (5 MiB) inline MCP limit. Download it directly via downloadUrl.`,
            downloadUrl,
          });
        }

        if (INLINE_IMAGE_MIME_TYPES.has(attachment.detectedMimeType)) {
          const base64 = Buffer.from(downloaded.bytes).toString("base64");
          const metadataPayload = {
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            inlineContentReturned: true,
            contentKind: "image" as const,
            downloadUrl,
          };
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(metadataPayload, null, 2),
              },
              {
                type: "image" as const,
                data: base64,
                mimeType: attachment.detectedMimeType,
              },
            ],
            structuredContent: metadataPayload,
          };
        }

        if (INLINE_TEXT_MIME_TYPES.has(attachment.detectedMimeType)) {
          const truncated = downloaded.bytes.byteLength > MAX_MCP_INLINE_TEXT_BYTES;
          const slice = truncated
            ? downloaded.bytes.subarray(0, MAX_MCP_INLINE_TEXT_BYTES)
            : downloaded.bytes;
          const text = new TextDecoder("utf-8", { fatal: false }).decode(slice);
          return okResult({
            boardId: args.boardId,
            cardId: args.cardId,
            mode,
            attachment,
            inlineContentReturned: true,
            contentKind: "text" as const,
            truncated,
            text,
            downloadUrl,
          });
        }

        return okResult({
          boardId: args.boardId,
          cardId: args.cardId,
          mode,
          attachment,
          inlineContentReturned: false,
          reason: `Attachments with MIME type "${attachment.detectedMimeType}" are not returned inline. Download directly via downloadUrl.`,
          downloadUrl,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 27. add_card_attachment
  server.registerTool(
    "add_card_attachment",
    {
      title: MCP_TOOL_ANNOTATIONS.add_card_attachment.title,
      description:
        "Upload a private attachment to a board card from either base64 content (up to 5 MiB) or an explicit local filesystem filePath (up to 20 MiB).",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        filename: z.string().trim().min(1).max(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH).optional(),
        mimeType: z.string().trim().min(1).max(120).optional(),
        contentBase64: z.string().min(1).optional(),
        filePath: z.string().trim().min(1).optional(),
        idempotencyKey: z.string().trim().min(1).max(200).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.add_card_attachment,
    },
    async (args) => {
      try {
        const hasBase64 = args.contentBase64 !== undefined;
        const hasFilePath = args.filePath !== undefined;

        if (hasBase64 === hasFilePath) {
          return errorResult({
            error: {
              code: "VALIDATION_ERROR",
              message: "Provide exactly one of 'contentBase64' or 'filePath'.",
            },
          });
        }

        let filename: string;
        let bytes: Uint8Array;

        if (args.contentBase64 !== undefined) {
          if (args.filename === undefined) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message: "Provide 'filename' when uploading via 'contentBase64'.",
              },
            });
          }
          const decoded = decodeBoundedBase64(args.contentBase64, MAX_MCP_INLINE_ATTACHMENT_BYTES);
          if (!decoded.ok) {
            return errorResult({
              error: {
                code: decoded.code,
                message: decoded.message,
              },
            });
          }
          filename = args.filename;
          bytes = decoded.bytes;
        } else {
          const rawFilePath = args.filePath ?? "";
          if (isUrlLikePath(rawFilePath)) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message: "'filePath' must be a local filesystem path, not a URL.",
              },
            });
          }

          const resolvedPath = path.resolve(rawFilePath);
          const fileStat = await stat(resolvedPath);
          if (!fileStat.isFile()) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message: "'filePath' must point to a regular file.",
              },
            });
          }
          if (fileStat.size === 0) {
            return errorResult({
              error: {
                code: "VALIDATION_ERROR",
                message: "Attachment file cannot be empty.",
              },
            });
          }
          if (fileStat.size > MAX_BOARD_ATTACHMENT_BYTES) {
            return errorResult({
              error: {
                code: "PAYLOAD_TOO_LARGE",
                message: `File size (${fileStat.size} bytes) exceeds the maximum attachment size of ${MAX_BOARD_ATTACHMENT_BYTES} bytes (20 MiB).`,
              },
            });
          }

          bytes = new Uint8Array(await readFile(resolvedPath));
          if (bytes.byteLength > MAX_BOARD_ATTACHMENT_BYTES) {
            return errorResult({
              error: {
                code: "PAYLOAD_TOO_LARGE",
                message: `File size (${bytes.byteLength} bytes) exceeds the maximum attachment size of ${MAX_BOARD_ATTACHMENT_BYTES} bytes (20 MiB).`,
              },
            });
          }
          filename = args.filename ?? path.basename(resolvedPath);
        }

        const mimeType = args.mimeType ?? inferAttachmentMimeType(filename);
        const attachment = await client.uploadCardAttachment(args.boardId, args.cardId, {
          filename,
          mimeType,
          bytes,
          ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
        });

        return okResult({
          boardId: args.boardId,
          cardId: args.cardId,
          attachment,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 28. create_card_attachment_upload_ticket
  server.registerTool(
    "create_card_attachment_upload_ticket",
    {
      title: MCP_TOOL_ANNOTATIONS.create_card_attachment_upload_ticket.title,
      description:
        "Mint a short-lived, single-card multipart upload ticket URL so a client or agent can upload a file directly via HTTP POST without embedding base64 in MCP tool arguments.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        maxBytes: z.number().int().positive().max(MAX_BOARD_ATTACHMENT_BYTES).optional(),
        ttlSeconds: z
          .number()
          .int()
          .min(30)
          .max(MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS)
          .optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_card_attachment_upload_ticket,
    },
    async (args) => {
      try {
        const ticket = await client.createCardAttachmentUploadTicket(args.boardId, args.cardId, {
          ...(args.maxBytes !== undefined ? { maxBytes: args.maxBytes } : {}),
          ...(args.ttlSeconds !== undefined ? { ttlSeconds: args.ttlSeconds } : {}),
        });
        return okResult({
          ...ticket,
          studioUrl: buildBoardUrl(webUrl, args.boardId),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 29. remove_card_attachment
  server.registerTool(
    "remove_card_attachment",
    {
      title: MCP_TOOL_ANNOTATIONS.remove_card_attachment.title,
      description: "Soft-delete an attachment from a board card.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        attachmentId: attachmentIdSchema,
      },
      annotations: MCP_TOOL_ANNOTATIONS.remove_card_attachment,
    },
    async (args) => {
      try {
        await client.deleteCardAttachment(args.boardId, args.cardId, args.attachmentId);
        return okResult({
          deleted: true,
          boardId: args.boardId,
          cardId: args.cardId,
          attachmentId: args.attachmentId,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 25. export_workspace_backup
  server.registerTool(
    "export_workspace_backup",
    {
      title: MCP_TOOL_ANNOTATIONS.export_workspace_backup.title,
      description:
        "Export a full portable .zip backup of the active workspace (folders, artifacts, versions, files, boards, cards, and events). Optionally saves directly to a local file path.",
      inputSchema: {
        outputPath: z.string().min(1).optional(),
        versions: backupVersionModeSchema.optional(),
        includeDeleted: z.boolean().optional(),
        includeBase64: z.boolean().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.export_workspace_backup,
    },
    async (args) => {
      try {
        const versions = args.versions ?? "latest";
        const exported = await client.exportWorkspaceBackup({
          versions,
          ...(args.includeDeleted !== undefined ? { includeDeleted: args.includeDeleted } : {}),
        });
        const sizeBytes = exported.zipBytes.byteLength;

        if (args.outputPath !== undefined) {
          const resolvedPath = path.resolve(args.outputPath);
          await mkdir(path.dirname(resolvedPath), { recursive: true });
          await writeFile(resolvedPath, exported.zipBytes);
          const shouldIncludeBase64 = args.includeBase64 === true;
          return okResult({
            savedPath: resolvedPath,
            filename: exported.filename,
            sizeBytes,
            versions,
            downloadUrl: exported.downloadUrl,
            ...(shouldIncludeBase64
              ? { archiveBase64: Buffer.from(exported.zipBytes).toString("base64") }
              : {}),
          });
        }

        const shouldIncludeBase64 = args.includeBase64 !== false;
        return okResult({
          filename: exported.filename,
          sizeBytes,
          versions,
          downloadUrl: exported.downloadUrl,
          ...(shouldIncludeBase64
            ? { archiveBase64: Buffer.from(exported.zipBytes).toString("base64") }
            : {}),
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 26. import_workspace_backup
  server.registerTool(
    "import_workspace_backup",
    {
      title: MCP_TOOL_ANNOTATIONS.import_workspace_backup.title,
      description:
        "Import a portable .zip workspace backup from a local file path or base64 archive into the active workspace or a remote target Arti API.",
      inputSchema: {
        filePath: z.string().min(1).optional(),
        archiveBase64: z.string().min(1).optional(),
        conflictPolicy: backupConflictPolicySchema.optional(),
        targetApiUrl: z.string().url().optional(),
        targetApiKey: z.string().min(1).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.import_workspace_backup,
    },
    async (args) => {
      try {
        const hasFilePath = args.filePath !== undefined;
        const hasArchiveBase64 = args.archiveBase64 !== undefined;
        if (hasFilePath === hasArchiveBase64) {
          return errorResult({
            error: {
              code: "VALIDATION_ERROR",
              message: "Provide exactly one of 'filePath' or 'archiveBase64'.",
            },
          });
        }

        const zipBytes =
          args.filePath !== undefined
            ? new Uint8Array(await readFile(path.resolve(args.filePath)))
            : new Uint8Array(Buffer.from(args.archiveBase64 ?? "", "base64"));

        const imported = await client.importWorkspaceBackup({
          zipBytes,
          ...(args.conflictPolicy !== undefined ? { conflictPolicy: args.conflictPolicy } : {}),
          ...(args.targetApiUrl !== undefined ? { targetApiUrl: args.targetApiUrl } : {}),
          ...(args.targetApiKey !== undefined ? { targetApiKey: args.targetApiKey } : {}),
        });

        return okResult(imported);
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // 27. mint_preview_token (app-visible only, UI capability refresh)
  server.registerTool(
    "mint_preview_token",
    {
      title: "Mint Preview Token",
      description:
        "Mint or refresh a short-lived scoped preview capability URL for an artifact version (UI-only).",
      inputSchema: {
        artifactId: artifactIdSchema,
        version: versionRefSchema.optional(),
      },
      annotations: {
        title: "Mint Preview Token",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: buildMcpAppOnlyToolMeta(),
    },
    async (args) => {
      try {
        const minted = await client.mintPreviewToken(args.artifactId, args.version);
        const workbenchUrl = buildWorkbenchUrl(webUrl, minted.artifactId, minted.versionNumber);
        return {
          content: [
            {
              type: "text",
              text: `Minted preview token for ${minted.artifactId} v${minted.versionNumber} (expires ${minted.expiresAt}).`,
            },
          ],
          structuredContent: {
            artifactId: minted.artifactId,
            versionNumber: minted.versionNumber,
            expiresAt: minted.expiresAt,
            workbenchUrl,
          },
          _meta: {
            artiPreview: {
              previewUrl: toOpaquePreviewUrl(minted.previewUrl, previewOrigin),
              expiresAt: minted.expiresAt,
              artifactId: minted.artifactId,
              versionNumber: minted.versionNumber,
              previewOrigin,
            },
          },
        };
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  // Resource: arti://runtime/capabilities
  server.registerResource(
    "runtime-capabilities",
    RUNTIME_CAPABILITIES_URI,
    {
      description:
        "Supported Arti artifact MIME types, pinned library versions, compiler limits, and sandbox CSP summary.",
      mimeType: "application/json",
    },
    async (uri) => {
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(getRuntimeCapabilities(), null, 2),
          },
        ],
      };
    },
  );

  // MCP App Resource: ui://arti/viewer/v2 (canonical) + ui://arti/viewer (legacy alias)
  const readViewerResource = async (uri: URL) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: MCP_APP_MIME_TYPE,
        text: buildStdioMcpAppViewerHtml({
          previewOrigin,
          apiOrigin,
        }),
        _meta: mcpAppResourceMeta,
      },
    ],
  });

  server.registerResource(
    "arti-viewer",
    MCP_APP_RESOURCE_URI,
    {
      title: "Arti Inline Artifact Viewer",
      description:
        "Self-contained MCP Apps inline viewer for rendering Arti artifacts inside MCP Apps-capable hosts.",
      mimeType: MCP_APP_MIME_TYPE,
      _meta: mcpAppResourceMeta,
    },
    readViewerResource,
  );

  for (const legacyUri of MCP_APP_LEGACY_RESOURCE_URIS) {
    const suffix = legacyUri.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
    server.registerResource(
      `arti-viewer-legacy-${suffix}`,
      legacyUri,
      {
        title: "Arti Inline Artifact Viewer (Legacy URI Alias)",
        description: "Legacy URI alias serving the latest self-contained MCP Apps inline viewer.",
        mimeType: MCP_APP_MIME_TYPE,
        _meta: mcpAppResourceMeta,
      },
      readViewerResource,
    );
  }

  return server;
}
