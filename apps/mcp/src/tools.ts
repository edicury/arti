import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Artifact,
  type ArtifactDetailResponse,
  type ArtifactVersion,
  artifactIdSchema,
  artifactMimeTypeSchema,
  artifactSortFieldSchema,
  attachmentIdSchema,
  BOARD_ATTACHMENT_IMAGE_MIME_TYPES,
  type BoardCard,
  type BoardCardAttachment,
  type BoardCardEvent,
  backupConflictPolicySchema,
  backupVersionModeSchema,
  boardCardAttachmentMimeTypeSchema,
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
  customSlugSchema,
  detectLayoutWarnings,
  type FolderTreeNode,
  folderIdSchema,
  type LayoutWarning,
  MAX_ATTACHMENT_UPLOAD_TICKET_TTL_SECONDS,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  MCP_APP_LEGACY_RESOURCE_URIS,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCE_URI,
  MCP_TOOL_ANNOTATIONS,
  MCP_TOOL_NAMES,
  sortOrderSchema,
  type VersionDetailResponse,
  versionRefSchema,
  vfsPathSchema,
  viewportPresetSchema,
  visibilitySchema,
} from "@arti/shared";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type McpApiClient, McpApiError, type ValidateDiagnostic } from "./api-client.js";
import type { McpConfig } from "./config.js";
import { buildMcpAppViewerHtml } from "./ui/viewer-html.js";

export const RUNTIME_CAPABILITIES_URI = "arti://runtime/capabilities" as const;

export const ARTI_TOOL_NAMES = [...MCP_TOOL_NAMES, "mint_preview_token"] as const;

export type ArtiToolName = (typeof ARTI_TOOL_NAMES)[number];

export interface ArtiPreviewMeta {
  readonly previewUrl: string;
  readonly expiresAt: string;
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly previewOrigin: string;
}

export interface RegisterArtiToolsDeps {
  readonly apiClient: McpApiClient;
  readonly config: McpConfig;
}

type ToolTextBlock = {
  readonly type: "text";
  readonly text: string;
};

type ToolImageBlock = {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
};

type ToolContentBlock = ToolTextBlock | ToolImageBlock;

interface ToolResult {
  [key: string]: unknown;
  content: ToolContentBlock[];
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

function buildWorkbenchUrl(config: McpConfig, artifactId: string, versionNumber?: number): string {
  const base = `${config.webOrigin}/a/${encodeURIComponent(artifactId)}`;
  return versionNumber !== undefined ? `${base}?v=${versionNumber}` : base;
}

function resolvePreviewOrigin(config: McpConfig): string {
  return new URL(config.previewOrigin).origin;
}

async function tryBuildPreviewMeta(
  apiClient: McpApiClient,
  config: McpConfig,
  artifactId: string,
  version?: number | string,
): Promise<{ readonly artiPreview: ArtiPreviewMeta } | undefined> {
  try {
    const minted = await apiClient.mintPreviewToken(artifactId, version);
    if (typeof minted.previewUrl !== "string" || minted.previewUrl.length === 0) {
      return undefined;
    }
    const resolvedVersionNumber =
      typeof minted.versionNumber === "number"
        ? minted.versionNumber
        : typeof version === "number"
          ? version
          : undefined;
    if (resolvedVersionNumber === undefined) {
      return undefined;
    }
    return {
      artiPreview: {
        previewUrl: minted.previewUrl,
        expiresAt: minted.expiresAt,
        artifactId: minted.artifactId || artifactId,
        versionNumber: resolvedVersionNumber,
        previewOrigin: resolvePreviewOrigin(config),
      },
    };
  } catch {
    // Graceful degradation: never fail the tool call or leak credentials if preview token minting fails.
    return undefined;
  }
}

function buildBoardUrl(config: McpConfig, boardId: string): string {
  return `${config.webOrigin}/b/${encodeURIComponent(boardId)}`;
}

const REMOTE_MCP_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const REMOTE_MCP_MAX_INLINE_TEXT_BYTES = 512 * 1024;
const REMOTE_MCP_MAX_BASE64_CHARS = Math.ceil(REMOTE_MCP_MAX_ATTACHMENT_BYTES / 3) * 4;
const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const INLINE_IMAGE_MIME_SET = new Set<string>(BOARD_ATTACHMENT_IMAGE_MIME_TYPES);
const INLINE_TEXT_MIME_SET = new Set<string>([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

function formatAttachmentBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KiB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function buildCardAttachmentDownloadUrl(
  config: McpConfig,
  boardId: string,
  cardId: string,
  attachmentId: string,
): string {
  return `${config.apiOrigin}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/${encodeURIComponent(attachmentId)}/download`;
}

function formatAttachmentLine(attachment: BoardCardAttachment): string {
  return `- ${attachment.filename} (${attachment.id}) [${attachment.detectedMimeType}, ${formatAttachmentBytes(attachment.sizeBytes)} (${attachment.sizeBytes} bytes), sha256: ${attachment.sha256}, by ${attachment.createdBy} at ${attachment.createdAt}]`;
}

function formatAttachmentMetadataSummary(
  attachment: BoardCardAttachment,
  studioUrl: string,
): string {
  return [
    `Attachment "${attachment.filename}" (${attachment.id})`,
    `MIME type: ${attachment.detectedMimeType} | Size: ${formatAttachmentBytes(attachment.sizeBytes)} (${attachment.sizeBytes} bytes)`,
    `SHA-256: ${attachment.sha256}`,
    `Uploaded by: ${attachment.createdBy} at ${attachment.createdAt}`,
    `Board: ${studioUrl}`,
  ].join("\n");
}

function validateRemoteAttachmentFilename(filename: string): string | null {
  if (filename.length === 0 || filename.length > MAX_BOARD_ATTACHMENT_FILENAME_LENGTH) {
    return `Filename must be between 1 and ${MAX_BOARD_ATTACHMENT_FILENAME_LENGTH} characters.`;
  }
  if (
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("..") ||
    filename.includes("://") ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: reject ASCII control characters in filenames
    /[\u0000-\u001f\u007f]/.test(filename)
  ) {
    return "Filename must be a plain filename without directory separators, '..' segments, URL schemes, or control characters. Local file paths and URLs are not accepted over remote MCP.";
  }
  return null;
}

function decodeBoundedAttachmentBase64(
  rawBase64: string,
):
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly message: string } {
  const maxMiB = Math.round(REMOTE_MCP_MAX_ATTACHMENT_BYTES / (1024 * 1024));
  if (rawBase64.length > REMOTE_MCP_MAX_BASE64_CHARS * 2) {
    return {
      ok: false,
      message: `Attachment exceeds the remote MCP inline upload limit of ${maxMiB} MiB. Use Arti Studio or direct HTTP multipart upload (POST /v1/boards/:boardId/cards/:cardId/attachments) for files up to 20 MiB.`,
    };
  }

  const normalized = rawBase64.replace(/\s+/g, "");
  if (normalized.length === 0) {
    return {
      ok: false,
      message: "'contentBase64' must not be empty.",
    };
  }
  if (normalized.length > REMOTE_MCP_MAX_BASE64_CHARS) {
    return {
      ok: false,
      message: `Attachment exceeds the remote MCP inline upload limit of ${maxMiB} MiB (${REMOTE_MCP_MAX_ATTACHMENT_BYTES} bytes). Use Arti Studio or direct HTTP multipart upload (POST /v1/boards/:boardId/cards/:cardId/attachments) for files up to 20 MiB.`,
    };
  }
  if (!STRICT_BASE64_RE.test(normalized)) {
    return {
      ok: false,
      message:
        "Invalid base64 encoding in 'contentBase64'. Provide standard base64-encoded file bytes.",
    };
  }

  const decoded = new Uint8Array(Buffer.from(normalized, "base64"));
  if (decoded.byteLength === 0) {
    return {
      ok: false,
      message: "Decoded attachment payload must not be empty.",
    };
  }
  if (decoded.byteLength > REMOTE_MCP_MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      message: `Decoded attachment (${formatAttachmentBytes(decoded.byteLength)}) exceeds the remote MCP inline upload limit of ${maxMiB} MiB. Use Arti Studio or direct HTTP multipart upload for files up to 20 MiB.`,
    };
  }

  return { ok: true, bytes: decoded };
}

function formatBoardCardDetailLines(
  card: BoardCard,
  indent = "",
  options?: { readonly includeDescription?: boolean | undefined },
): string[] {
  const lines: string[] = [];
  if (card.blocked && typeof card.blockedReason === "string" && card.blockedReason.length > 0) {
    lines.push(`${indent}Blocked reason: ${card.blockedReason}`);
  }
  if (Array.isArray(card.blockedByCardIds) && card.blockedByCardIds.length > 0) {
    lines.push(`${indent}Blocked by: ${card.blockedByCardIds.join(", ")}`);
  }
  if (Array.isArray(card.tags) && card.tags.length > 0) {
    lines.push(`${indent}Tags: ${card.tags.join(", ")}`);
  }
  if (Array.isArray(card.linkedArtifactIds) && card.linkedArtifactIds.length > 0) {
    lines.push(`${indent}Linked artifacts: ${card.linkedArtifactIds.join(", ")}`);
  }
  if (Array.isArray(card.externalLinks) && card.externalLinks.length > 0) {
    const formattedLinks = card.externalLinks.map((link) => `${link.label} (${link.url})`);
    lines.push(`${indent}External links: ${formattedLinks.join(", ")}`);
  }
  if ((card.attachmentCount ?? 0) > 0) {
    lines.push(
      `${indent}Attachments: ${card.attachmentCount} (use list_card_attachments to inspect)`,
    );
  }
  if (card.inputRequest !== null && card.inputRequest !== undefined) {
    lines.push(`${indent}Input request (${card.inputRequest.kind}): ${card.inputRequest.question}`);
    if (Array.isArray(card.inputRequest.options) && card.inputRequest.options.length > 0) {
      lines.push(`${indent}Input options: ${card.inputRequest.options.join(" | ")}`);
    }
    if (card.inputRequest.answer !== undefined) {
      lines.push(`${indent}Input answer: ${card.inputRequest.answer}`);
    }
  }
  if (
    options?.includeDescription !== false &&
    typeof card.description === "string" &&
    card.description.trim().length > 0
  ) {
    lines.push(`${indent}Description:`);
    for (const descLine of card.description.split(/\r?\n/)) {
      lines.push(`${indent}  ${descLine}`);
    }
  }
  return lines;
}

function formatBoardCardEventLine(event: BoardCardEvent): string {
  const summary =
    typeof event.body === "string" && event.body.trim().length > 0
      ? `: ${event.body.trim().replace(/\s+/g, " ")}`
      : "";
  return `- [${event.createdAt}] ${event.actorName} (${event.actorType}) [${event.kind}]${summary}`;
}

function formatBoardCardLine(
  card: BoardCard,
  options?: { readonly includeDescription?: boolean | undefined },
): string {
  const blockedPart = card.blocked
    ? ` [BLOCKED${card.blockedReason !== null && card.blockedReason.length > 0 ? `: ${card.blockedReason}` : ""}]`
    : "";
  const claimPart = card.claimedBy !== null ? `, claimed by ${card.claimedBy}` : "";
  const inputPart =
    card.inputRequest !== null
      ? card.inputRequest.answer !== undefined
        ? ` | Answer: "${card.inputRequest.answer}"`
        : ` | Needs input (${card.inputRequest.kind}): "${card.inputRequest.question}"`
      : "";
  const progressPart = card.progressNote !== null ? ` | Progress: ${card.progressNote}` : "";
  const attachmentPart =
    (card.attachmentCount ?? 0) > 0 ? ` | ${card.attachmentCount} attachment(s)` : "";
  const header = `- [${card.column}] [${card.priority}]${blockedPart} ${card.title} (${card.id}) [status: ${card.agentStatus}${claimPart}]${progressPart}${attachmentPart}${inputPart}`;
  const detailLines = formatBoardCardDetailLines(card, "  ", options);
  return detailLines.length > 0 ? [header, ...detailLines].join("\n") : header;
}

function formatFolderTreeLines(nodes: readonly FolderTreeNode[], depth = 0): string[] {
  const lines: string[] = [];
  const indent = "  ".repeat(depth);
  for (const node of nodes) {
    const slugPart = node.slug !== null ? `, slug: ${node.slug}` : "";
    lines.push(
      `${indent}- ${node.name} (${node.id}) [${node.visibility}${slugPart}, ${node.artifactCount} artifact(s)]`,
    );
    if (node.children.length > 0) {
      lines.push(...formatFolderTreeLines(node.children, depth + 1));
    }
  }
  return lines;
}

function formatDiagnostics(diagnostics: readonly ValidateDiagnostic[]): string {
  if (diagnostics.length === 0) {
    return "No diagnostics.";
  }

  return diagnostics
    .map((diag) => {
      const location =
        diag.file !== undefined
          ? diag.line !== undefined
            ? `${diag.file}:${diag.line}${diag.column !== undefined ? `:${diag.column}` : ""}`
            : diag.file
          : "";
      const prefix =
        location.length > 0
          ? `[${diag.severity.toUpperCase()}] ${location}: `
          : `[${diag.severity.toUpperCase()}] `;
      const hint = diag.hint !== undefined ? ` (Hint: ${diag.hint})` : "";
      const snippet =
        diag.snippet !== undefined && diag.snippet.trim().length > 0
          ? `\n  > ${diag.snippet.trim()}`
          : "";
      return `${prefix}${diag.message}${hint}${snippet}`;
    })
    .join("\n");
}

function formatToolError(error: unknown): ToolResult {
  if (error instanceof McpApiError) {
    const lines: string[] = [`Error (${error.status} ${error.code}): ${error.message}`];

    if (error.status === 401) {
      lines.push("Action: Provide a valid Bearer token or re-authenticate via OAuth 2.1.");
    } else if (error.status === 403) {
      lines.push("Action: Verify your token has the required scope and ownership permissions.");
    } else if (error.status === 404) {
      lines.push("Action: Check that the artifactId and version exist in the active workspace.");
    } else if (error.status === 409) {
      lines.push(
        "Action: Fetch the latest artifact version and retry with the current baseVersion.",
      );
    } else if (error.status === 429 && error.retryAfterSeconds !== undefined) {
      lines.push(`Action: Retry after ${error.retryAfterSeconds} seconds.`);
    } else if (error.code === "TRANSPORT_ERROR") {
      lines.push(
        "Action: Check API server connectivity and try again. This is a transport/network failure, not an artifact validation error.",
      );
    } else if (error.code === "INVALID_UPSTREAM_RESPONSE") {
      lines.push(
        "Action: Upstream API returned an unexpected response schema. Verify API/MCP versions and proxy routing.",
      );
    } else if (error.status === 504) {
      lines.push("Action: Simplify the artifact render or increase waitMs and retry.");
    }

    if (error.details !== undefined) {
      lines.push(`Details: ${JSON.stringify(error.details)}`);
    }

    return {
      isError: true,
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        error: {
          status: error.status,
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
          ...(error.requestId !== undefined ? { requestId: error.requestId } : {}),
          ...(error.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : {}),
        },
      },
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text", text: `Error: ${message}` }],
    structuredContent: {
      error: {
        code: "INTERNAL_ERROR",
        message,
      },
    },
  };
}

function validationErrorResult(message: string): ToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: `Validation error: ${message}` }],
    structuredContent: {
      error: {
        status: 400,
        code: "VALIDATION_ERROR",
        message,
      },
    },
  };
}

async function runTool(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (error) {
    return formatToolError(error);
  }
}

export function registerArtiToolsAndResources(
  server: McpServer,
  deps: RegisterArtiToolsDeps,
): void {
  const { apiClient, config } = deps;
  const mcpAppToolMeta = buildMcpAppToolMeta();
  const mcpAppResourceMeta = buildMcpAppResourceMeta({
    previewOrigin: config.previewOrigin,
    apiOrigin: config.apiOrigin,
  });

  // 1. create_artifact
  server.registerTool(
    "create_artifact",
    {
      title: "Create Artifact",
      description:
        "Create a new versioned artifact (v1) from single-file content or a multi-file VFS map and return workbench and preview URLs.",
      inputSchema: {
        title: z.string().min(1).max(200),
        mimeType: artifactMimeTypeSchema,
        description: z.string().max(2000).optional(),
        entrypoint: z.string().min(1).optional(),
        visibility: visibilitySchema.optional(),
        tags: z.array(z.string().min(1).max(48)).max(20).optional(),
        folderId: folderIdSchema.nullable().optional(),
        changeSummary: z.string().max(500).optional(),
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) =>
      runTool(async () => {
        if (args.content === undefined && args.files === undefined) {
          return validationErrorResult(
            "Provide either 'content' or 'files' when creating an artifact.",
          );
        }
        if (args.content !== undefined && args.files !== undefined) {
          return validationErrorResult("Provide either 'content' or 'files', not both.");
        }

        const created: ArtifactDetailResponse = await apiClient.createArtifact({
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

        const workbenchUrl = buildWorkbenchUrl(
          config,
          created.artifact.id,
          created.latestVersion.versionNumber,
        );
        const previewMeta = await tryBuildPreviewMeta(
          apiClient,
          config,
          created.artifact.id,
          created.latestVersion.versionNumber,
        );

        const submittedFiles: Record<string, string> =
          args.files !== undefined
            ? args.files
            : args.content !== undefined
              ? { [created.artifact.entrypoint]: args.content }
              : {};
        const layoutWarnings: readonly LayoutWarning[] = detectLayoutWarnings(
          submittedFiles,
          created.artifact.mimeType,
        );

        const textLines = [
          `Created artifact "${created.artifact.title}" (${created.artifact.id})`,
          `MIME type: ${created.artifact.mimeType}`,
          `Version: v${created.latestVersion.versionNumber} (${created.latestVersion.id})`,
          `Workbench: ${workbenchUrl}`,
        ];
        if (layoutWarnings.length > 0) {
          textLines.push(
            "",
            "Layout warnings:",
            ...layoutWarnings.map(
              (w) => `- [${w.code}] ${w.file}:${w.line}:${w.column} — ${w.message}`,
            ),
          );
        }
        const text = textLines.join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifactId: created.artifact.id,
            versionId: created.latestVersion.id,
            versionNumber: created.latestVersion.versionNumber,
            title: created.artifact.title,
            mimeType: created.artifact.mimeType,
            artifact: created.artifact,
            version: created.latestVersion,
            files: created.files ?? [],
            workbenchUrl,
            studioUrl: workbenchUrl,
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
          ...(previewMeta !== undefined ? { _meta: previewMeta } : {}),
        };
      }),
  );

  // 2. update_artifact
  server.registerTool(
    "update_artifact",
    {
      title: "Update Artifact",
      description:
        "Update artifact metadata and/or commit a new immutable version via full snapshot (content/files) or VFS patch (upsertFiles/deleteFiles).",
      inputSchema: {
        artifactId: z.string().min(1),
        title: z.string().min(1).max(200).optional(),
        description: z.string().max(2000).nullable().optional(),
        tags: z.array(z.string().min(1).max(48)).max(20).optional(),
        visibility: visibilitySchema.optional(),
        folderId: folderIdSchema.nullable().optional(),
        baseVersion: z.number().int().min(1).optional(),
        changeSummary: z.string().max(500).optional(),
        entrypoint: z.string().min(1).optional(),
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
        upsertFiles: z.record(z.string(), z.string()).optional(),
        deleteFiles: z.array(z.string().min(1)).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) =>
      runTool(async () => {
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
          return validationErrorResult(
            "Provide at least one metadata field (title, description, tags, visibility, folderId) or version mutation (content, files, upsertFiles, deleteFiles).",
          );
        }

        let updatedArtifact: Artifact | undefined;
        if (hasMetadataUpdate) {
          updatedArtifact = await apiClient.updateArtifactMetadata(args.artifactId, {
            ...(args.title !== undefined ? { title: args.title } : {}),
            ...(args.description !== undefined ? { description: args.description } : {}),
            ...(args.tags !== undefined ? { tags: args.tags } : {}),
            ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
            ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          });
        }

        let versionResult: VersionDetailResponse | undefined;
        if (hasVersionUpdate) {
          versionResult = await apiClient.createVersion(args.artifactId, {
            ...(args.baseVersion !== undefined ? { baseVersion: args.baseVersion } : {}),
            ...(args.changeSummary !== undefined ? { changeSummary: args.changeSummary } : {}),
            ...(args.entrypoint !== undefined ? { entrypoint: args.entrypoint } : {}),
            ...(args.content !== undefined ? { content: args.content } : {}),
            ...(args.files !== undefined ? { files: args.files } : {}),
            ...(args.upsertFiles !== undefined ? { upsertFiles: args.upsertFiles } : {}),
            ...(args.deleteFiles !== undefined ? { deleteFiles: args.deleteFiles } : {}),
          });
        }

        const versionNumber =
          versionResult?.version.versionNumber ?? updatedArtifact?.latestVersionNumber;
        const previewMeta = await tryBuildPreviewMeta(
          apiClient,
          config,
          args.artifactId,
          versionNumber,
        );
        const resolvedVersionNumber = versionNumber ?? previewMeta?.artiPreview.versionNumber;
        const versionId = versionResult?.version.id ?? updatedArtifact?.latestVersionId;
        const workbenchUrl = buildWorkbenchUrl(config, args.artifactId, resolvedVersionNumber);

        const patchedFiles: Record<string, string> =
          args.files !== undefined
            ? args.files
            : args.upsertFiles !== undefined
              ? args.upsertFiles
              : args.content !== undefined
                ? { [args.entrypoint ?? "index.html"]: args.content }
                : {};
        const inferredMimeType =
          updatedArtifact?.mimeType ??
          (Object.keys(patchedFiles).some((p) => /\.(?:tsx|jsx)$/i.test(p))
            ? "application/vnd.arti.react"
            : Object.keys(patchedFiles).some((p) => /\.mdx$/i.test(p))
              ? "text/mdx"
              : "text/html");
        const layoutWarnings: readonly LayoutWarning[] =
          Object.keys(patchedFiles).length > 0
            ? detectLayoutWarnings(patchedFiles, inferredMimeType)
            : [];

        const summaryLines = [`Updated artifact ${args.artifactId}`];
        if (updatedArtifact !== undefined) {
          summaryLines.push(`Title: ${updatedArtifact.title}`);
        }
        if (versionResult !== undefined) {
          summaryLines.push(
            `New version: v${versionResult.version.versionNumber} (${versionResult.version.id})`,
          );
        }
        summaryLines.push(`Workbench: ${workbenchUrl}`);
        if (layoutWarnings.length > 0) {
          summaryLines.push(
            "",
            "Layout warnings:",
            ...layoutWarnings.map(
              (w) => `- [${w.code}] ${w.file}:${w.line}:${w.column} — ${w.message}`,
            ),
          );
        }

        return {
          content: [{ type: "text", text: summaryLines.join("\n") }],
          structuredContent: {
            artifactId: args.artifactId,
            ...(versionId !== undefined ? { versionId } : {}),
            ...(resolvedVersionNumber !== undefined
              ? { versionNumber: resolvedVersionNumber }
              : {}),
            ...(updatedArtifact !== undefined
              ? {
                  title: updatedArtifact.title,
                  mimeType: updatedArtifact.mimeType,
                  artifact: updatedArtifact,
                }
              : {}),
            ...(versionResult !== undefined
              ? {
                  version: versionResult.version,
                  files: versionResult.files,
                }
              : {}),
            workbenchUrl,
            studioUrl: workbenchUrl,
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
          ...(previewMeta !== undefined ? { _meta: previewMeta } : {}),
        };
      }),
  );

  // 3. get_artifact
  server.registerTool(
    "get_artifact",
    {
      title: "Get Artifact",
      description:
        "Fetch artifact metadata, version manifest, file list, and clickable workbench/preview URLs for the latest or a specific version.",
      inputSchema: {
        artifactId: z.string().min(1),
        version: versionRefSchema.optional(),
        includeContent: z.boolean().optional(),
        paths: z.array(vfsPathSchema).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: buildMcpAppToolMeta({ widgetAccessible: true }),
    },
    async (args) =>
      runTool(async () => {
        const includeFiles = args.includeContent !== false;
        const includeContent = args.includeContent === true;
        const detail = await apiClient.getArtifact(args.artifactId, { includeFiles });

        let resolvedVersion: ArtifactVersion = detail.latestVersion;
        let files = detail.files ?? [];

        if (args.version !== undefined) {
          const versionDetail = await apiClient.getVersion(args.artifactId, args.version);
          resolvedVersion = versionDetail.version;
          files = versionDetail.files;
        }

        let contents: Record<string, string> | undefined;
        const fileErrors: string[] = [];

        if (includeContent) {
          contents = {};
          const versionRef = resolvedVersion.versionNumber;
          const pathFilter = args.paths !== undefined ? new Set(args.paths) : null;
          const filesToFetch =
            pathFilter !== null ? files.filter((file) => pathFilter.has(file.path)) : files;
          const concurrency = 8;
          const fetchedEntries: Array<{
            readonly path: string;
            readonly content?: string;
            readonly error?: string;
          }> = new Array(filesToFetch.length);

          let nextIndex = 0;
          const workerCount = Math.min(concurrency, filesToFetch.length);
          const workers = Array.from({ length: workerCount }, async () => {
            while (nextIndex < filesToFetch.length) {
              const currentIndex = nextIndex;
              nextIndex += 1;
              const file = filesToFetch[currentIndex];
              if (file === undefined) continue;
              try {
                const content = await apiClient.getArtifactFile(
                  args.artifactId,
                  versionRef,
                  file.path,
                );
                fetchedEntries[currentIndex] = { path: file.path, content };
              } catch (error) {
                if (
                  error instanceof McpApiError &&
                  (error.status === 401 || error.status === 403)
                ) {
                  throw error;
                }
                const message = error instanceof Error ? error.message : String(error);
                fetchedEntries[currentIndex] = {
                  path: file.path,
                  error: `Warning: failed to fetch ${file.path}: ${message}`,
                };
              }
            }
          });

          await Promise.all(workers);

          for (const entry of fetchedEntries) {
            if (entry === undefined) continue;
            if (entry.content !== undefined) {
              contents[entry.path] = entry.content;
            } else if (entry.error !== undefined) {
              fileErrors.push(entry.error);
            }
          }
        }

        const workbenchUrl = buildWorkbenchUrl(
          config,
          detail.artifact.id,
          resolvedVersion.versionNumber,
        );
        const shareUrl =
          detail.artifact.visibility !== "private" && detail.artifact.slug !== null
            ? `${config.webOrigin}/s/${encodeURIComponent(detail.artifact.slug)}`
            : undefined;
        const previewMeta = await tryBuildPreviewMeta(
          apiClient,
          config,
          detail.artifact.id,
          resolvedVersion.versionNumber,
        );

        const lines = [
          `Artifact "${detail.artifact.title}" (${detail.artifact.id})`,
          `MIME type: ${detail.artifact.mimeType} | Visibility: ${detail.artifact.visibility}`,
          `Version: v${resolvedVersion.versionNumber} (${resolvedVersion.id}) | Files: ${files.length}`,
          `Workbench: ${workbenchUrl}`,
          ...(shareUrl !== undefined ? [`Share URL: ${shareUrl}`] : []),
        ];

        if (contents !== undefined) {
          for (const file of files) {
            const fileContent = contents[file.path];
            if (fileContent !== undefined) {
              lines.push("", `--- ${file.path} ---`, fileContent);
            }
          }
          if (fileErrors.length > 0) {
            lines.push("", ...fileErrors);
          }
        }

        const text = lines.join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifactId: detail.artifact.id,
            versionId: resolvedVersion.id,
            versionNumber: resolvedVersion.versionNumber,
            title: detail.artifact.title,
            mimeType: detail.artifact.mimeType,
            artifact: detail.artifact,
            version: resolvedVersion,
            files,
            ...(contents !== undefined ? { contents } : {}),
            workbenchUrl,
            studioUrl: workbenchUrl,
            ...(shareUrl !== undefined ? { shareUrl } : {}),
          },
          ...(previewMeta !== undefined ? { _meta: previewMeta } : {}),
        };
      }),
  );

  // 4. list_artifacts
  server.registerTool(
    "list_artifacts",
    {
      title: "List Artifacts",
      description:
        "List artifacts in the active workspace with optional search, MIME type, tag, visibility filters, and cursor pagination.",
      inputSchema: {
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
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool(async () => {
        const page = await apiClient.listArtifacts({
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

        const lines =
          page.items.length === 0
            ? ["No artifacts found."]
            : [
                `Found ${page.items.length} artifact(s):`,
                ...page.items.map(
                  (item) =>
                    `- ${item.title} (${item.id}) [${item.mimeType}, ${item.visibility}, v${item.latestVersionNumber}] — ${buildWorkbenchUrl(config, item.id)}`,
                ),
              ];

        if (page.nextCursor !== null) {
          lines.push(`Next cursor: ${page.nextCursor}`);
        }

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            items: page.items,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
        };
      }),
  );

  // 5. revert_artifact
  server.registerTool(
    "revert_artifact",
    {
      title: "Revert Artifact",
      description:
        "Restore a prior immutable version of an artifact by appending it as the new head version.",
      inputSchema: {
        artifactId: z.string().min(1),
        targetVersion: versionRefSchema,
        changeSummary: z.string().max(500).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) =>
      runTool(async () => {
        const restored = await apiClient.restoreVersion(args.artifactId, {
          targetVersion: args.targetVersion,
          ...(args.changeSummary !== undefined ? { changeSummary: args.changeSummary } : {}),
        });

        const workbenchUrl = buildWorkbenchUrl(
          config,
          args.artifactId,
          restored.version.versionNumber,
        );
        const previewMeta = await tryBuildPreviewMeta(
          apiClient,
          config,
          args.artifactId,
          restored.version.versionNumber,
        );

        const text = [
          `Reverted artifact ${args.artifactId} to target version ${String(args.targetVersion)}`,
          `New head version: v${restored.version.versionNumber} (${restored.version.id})`,
          `Workbench: ${workbenchUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifactId: args.artifactId,
            versionId: restored.version.id,
            versionNumber: restored.version.versionNumber,
            revertedFromVersion: args.targetVersion,
            version: restored.version,
            files: restored.files,
            workbenchUrl,
            studioUrl: workbenchUrl,
          },
          ...(previewMeta !== undefined ? { _meta: previewMeta } : {}),
        };
      }),
  );

  // 6. publish_artifact
  server.registerTool(
    "publish_artifact",
    {
      title: "Publish Artifact",
      description:
        "Publish an artifact with public or unlisted visibility and return canonical share and embed URLs.",
      inputSchema: {
        artifactId: z.string().min(1),
        visibility: z.enum(["public", "unlisted"]).optional(),
        version: versionRefSchema.optional(),
        slug: customSlugSchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      _meta: mcpAppToolMeta,
    },
    async (args) =>
      runTool(async () => {
        const published = await apiClient.publishArtifact(args.artifactId, {
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.version !== undefined ? { version: args.version } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });

        const versionNumber = published.artifact.latestVersionNumber;
        const workbenchUrl = buildWorkbenchUrl(config, published.artifact.id, versionNumber);
        const previewMeta = await tryBuildPreviewMeta(
          apiClient,
          config,
          published.artifact.id,
          versionNumber,
        );

        const text = [
          `Published artifact "${published.artifact.title}" (${published.artifact.id})`,
          `Visibility: ${published.artifact.visibility} | Slug: ${published.slug}`,
          `Workbench: ${workbenchUrl}`,
          `Share URL: ${published.publicUrl}`,
          `Embed URL: ${published.embedUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifactId: published.artifact.id,
            versionId: published.publishedVersionId,
            versionNumber,
            title: published.artifact.title,
            mimeType: published.artifact.mimeType,
            artifact: published.artifact,
            publishedVersionId: published.publishedVersionId,
            slug: published.slug,
            workbenchUrl,
            studioUrl: workbenchUrl,
            shareUrl: published.publicUrl,
            publicUrl: published.publicUrl,
            embedUrl: published.embedUrl,
            visibility: published.artifact.visibility,
          },
          ...(previewMeta !== undefined ? { _meta: previewMeta } : {}),
        };
      }),
  );

  // 7. delete_artifact
  server.registerTool(
    "delete_artifact",
    {
      title: "Delete Artifact",
      description: "Soft-delete an owned artifact from the workspace.",
      inputSchema: {
        artifactId: z.string().min(1),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool(async () => {
        await apiClient.deleteArtifact(args.artifactId);
        const deletedAt = new Date().toISOString();

        return {
          content: [
            {
              type: "text",
              text: `Deleted artifact ${args.artifactId} at ${deletedAt}.`,
            },
          ],
          structuredContent: {
            artifactId: args.artifactId,
            deleted: true,
            deletedAt,
          },
        };
      }),
  );

  // 8. validate_artifact
  server.registerTool(
    "validate_artifact",
    {
      title: "Validate Artifact",
      description:
        "Dry-run compile and validate artifact source code without persisting, returning structured diagnostics and resolved imports.",
      inputSchema: {
        mimeType: artifactMimeTypeSchema,
        content: z.string().optional(),
        files: z.record(z.string(), z.string()).optional(),
        entrypoint: z.string().min(1).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool(async () => {
        if (args.content === undefined && args.files === undefined) {
          return validationErrorResult(
            "Provide either 'content' or 'files' when validating an artifact.",
          );
        }
        if (args.content !== undefined && args.files !== undefined) {
          return validationErrorResult("Provide either 'content' or 'files', not both.");
        }

        const validation = await apiClient.validateArtifact({
          mimeType: args.mimeType,
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.files !== undefined ? { files: args.files } : {}),
          ...(args.entrypoint !== undefined ? { entrypoint: args.entrypoint } : {}),
        });

        const header = validation.valid
          ? `Validation passed${validation.compileMs !== undefined ? ` in ${validation.compileMs}ms` : ""}.`
          : validation.diagnostics.length > 0
            ? `Validation failed with ${validation.diagnostics.length} diagnostic(s):`
            : "Validation failed without diagnostics from upstream validator.";
        const textLines: string[] = [header];
        if (
          validation.valid &&
          validation.resolvedImports !== undefined &&
          validation.resolvedImports.length > 0
        ) {
          textLines.push(`Resolved imports: ${validation.resolvedImports.join(", ")}`);
        }
        if (validation.diagnostics.length > 0) {
          textLines.push(formatDiagnostics(validation.diagnostics));
        }

        return {
          ...(validation.valid ? {} : { isError: true }),
          content: [{ type: "text", text: textLines.join("\n") }],
          structuredContent: {
            valid: validation.valid,
            ok: validation.valid,
            ...(validation.compileMs !== undefined ? { compileMs: validation.compileMs } : {}),
            diagnostics: validation.diagnostics,
            ...(validation.resolvedImports !== undefined
              ? { resolvedImports: validation.resolvedImports }
              : {}),
          },
        };
      }),
  );

  // 9. inspect_artifact
  server.registerTool(
    "inspect_artifact",
    {
      title: "Inspect Artifact",
      description:
        "Inspect a rendered artifact in headless Chromium for console errors, uncaught exceptions, network failures, DOM bounds, and an optional PNG screenshot.",
      inputSchema: {
        artifactId: z.string().min(1),
        version: versionRefSchema.optional(),
        viewport: z
          .union([
            viewportPresetSchema,
            z.object({
              width: z.number().int().min(320).max(3840),
              height: z.number().int().min(240).max(2160),
            }),
          ])
          .optional(),
        waitMs: z.number().int().min(0).max(30_000).optional(),
        includeScreenshot: z.boolean().optional(),
        fullPage: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) =>
      runTool(async () => {
        const result = await apiClient.inspectArtifact({
          artifactId: args.artifactId,
          ...(args.version !== undefined ? { version: args.version } : {}),
          ...(args.viewport !== undefined ? { viewport: args.viewport } : {}),
          ...(args.waitMs !== undefined ? { waitMs: args.waitMs } : {}),
          ...(args.includeScreenshot !== undefined
            ? { includeScreenshot: args.includeScreenshot }
            : {}),
          ...(args.fullPage !== undefined ? { fullPage: args.fullPage } : {}),
        });

        if (result.status === "inspector_unavailable") {
          const versionNumber = typeof args.version === "number" ? args.version : undefined;
          const workbenchUrl = buildWorkbenchUrl(config, args.artifactId, versionNumber);
          const message =
            result.message ??
            "Headless browser inspector is not configured (set INSPECTOR_URL to enable).";
          const manualAlternative = `Manual verification: open ${workbenchUrl} in a browser to inspect rendering and console output, or call validate_artifact for static compile checks.`;
          return {
            content: [
              {
                type: "text",
                text: `Inspector unavailable: ${message}\n${manualAlternative}`,
              },
            ],
            structuredContent: {
              status: "inspector_unavailable",
              artifactId: args.artifactId,
              ...(args.version !== undefined ? { version: args.version } : {}),
              workbenchUrl,
              message,
              manualAlternative,
            },
          };
        }

        const consoleErrors = result.consoleErrors ?? [];
        const uncaughtExceptions = result.uncaughtExceptions ?? [];
        const networkErrors = result.networkErrors ?? [];

        const summaryLines = [
          `Inspection complete for ${args.artifactId} [${result.status}]${result.durationMs !== undefined ? ` (${result.durationMs}ms)` : ""}.`,
          `Console errors: ${consoleErrors.length} | Uncaught exceptions: ${uncaughtExceptions.length} | Network errors: ${networkErrors.length}`,
        ];
        if (result.report?.layout.blankRender === true) {
          summaryLines.push("Warning: Blank render detected (root element has zero visible area).");
        }
        if (consoleErrors.length > 0) {
          summaryLines.push(
            "Console errors (top 5):",
            ...consoleErrors.slice(0, 5).map((entry) => `  - ${entry}`),
          );
        }
        if (uncaughtExceptions.length > 0) {
          summaryLines.push(
            "Uncaught exceptions (top 5):",
            ...uncaughtExceptions.slice(0, 5).map((entry) => `  - ${entry}`),
          );
        }
        if (networkErrors.length > 0) {
          summaryLines.push(
            "Network errors (top 5):",
            ...networkErrors.slice(0, 5).map((entry) => `  - ${entry}`),
          );
        }
        if (result.screenshotUrl !== undefined && result.screenshotUrl !== null) {
          summaryLines.push(`Screenshot URL: ${result.screenshotUrl}`);
        }

        const shouldAttachScreenshot = args.includeScreenshot !== false;
        const hasScreenshot =
          shouldAttachScreenshot &&
          result.screenshotBase64 !== undefined &&
          result.screenshotBase64.length > 0;

        const content: ToolContentBlock[] = [{ type: "text", text: summaryLines.join("\n") }];
        if (hasScreenshot && result.screenshotBase64 !== undefined) {
          content.push({
            type: "image",
            data: result.screenshotBase64,
            mimeType: "image/png",
          });
        }

        const { screenshotBase64: _omittedScreenshot, ...structuredWithoutScreenshot } = result;
        return {
          content,
          structuredContent: {
            ...structuredWithoutScreenshot,
            hasScreenshot,
          },
        };
      }),
  );

  // 10. list_runtime_capabilities
  server.registerTool(
    "list_runtime_capabilities",
    {
      title: "List Runtime Capabilities",
      description:
        "Return supported artifact MIME types, prebundled libraries, compiler limits, and sandbox CSP rules.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () =>
      runTool(async () => {
        const capabilities = await apiClient.getRuntimeCapabilities();
        const mimeList = capabilities.supportedMimeTypes.map((m) => m.mimeType).join(", ");

        return {
          content: [
            {
              type: "text",
              text: [
                `Arti runtime supports ${capabilities.supportedMimeTypes.length} artifact MIME types: ${mimeList}`,
                `Max artifact size: ${capabilities.limits.maxArtifactBytes} bytes | Max files per version: ${capabilities.limits.maxFilesPerVersion}`,
              ].join("\n"),
            },
          ],
          structuredContent: {
            supportedMimeTypes: capabilities.supportedMimeTypes,
            prebundledLibraries: capabilities.prebundledLibraries,
            limits: capabilities.limits,
            sandboxCsp: capabilities.sandboxCsp,
          },
        };
      }),
  );

  // 11. create_folder
  server.registerTool(
    "create_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.create_folder.title,
      description:
        "Create a new folder in the active workspace to organize artifacts and nested subfolders.",
      inputSchema: {
        name: z.string().min(1).max(120),
        parentId: folderIdSchema.nullable().optional(),
        visibility: visibilitySchema.optional(),
        slug: customSlugSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_folder,
    },
    async (args) =>
      runTool(async () => {
        const folder = await apiClient.createFolder({
          name: args.name,
          ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });

        const lines = [
          `Created folder "${folder.name}" (${folder.id})`,
          `Visibility: ${folder.visibility}${folder.parentId !== null ? ` | Parent: ${folder.parentId}` : " | Parent: root"}`,
        ];
        if (folder.slug !== null) {
          lines.push(`Slug: ${folder.slug}`);
        }

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            folder,
          },
        };
      }),
  );

  // 12. list_folders
  server.registerTool(
    "list_folders",
    {
      title: MCP_TOOL_ANNOTATIONS.list_folders.title,
      description:
        "List all folders in the active workspace as both a flat list and a nested folder tree.",
      inputSchema: {},
      annotations: MCP_TOOL_ANNOTATIONS.list_folders,
    },
    async () =>
      runTool(async () => {
        const response = await apiClient.listFolders();
        const tree = buildFolderTree(response.items);

        const lines =
          response.items.length === 0
            ? ["No folders found."]
            : [`Found ${response.items.length} folder(s):`, ...formatFolderTreeLines(tree)];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            items: response.items,
            tree,
          },
        };
      }),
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
    async (args) =>
      runTool(async () => {
        const hasUpdate =
          args.name !== undefined ||
          args.parentId !== undefined ||
          args.visibility !== undefined ||
          args.slug !== undefined;
        if (!hasUpdate) {
          return validationErrorResult(
            "Provide at least one field to update (name, parentId, visibility, slug).",
          );
        }

        const folder = await apiClient.updateFolder(args.id, {
          ...(args.name !== undefined ? { name: args.name } : {}),
          ...(args.parentId !== undefined ? { parentId: args.parentId } : {}),
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });

        const lines = [
          `Updated folder "${folder.name}" (${folder.id})`,
          `Visibility: ${folder.visibility}${folder.parentId !== null ? ` | Parent: ${folder.parentId}` : " | Parent: root"}`,
        ];
        if (folder.slug !== null) {
          lines.push(`Slug: ${folder.slug}`);
        }

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            folder,
          },
        };
      }),
  );

  // 14. delete_folder
  server.registerTool(
    "delete_folder",
    {
      title: MCP_TOOL_ANNOTATIONS.delete_folder.title,
      description: "Delete a folder from the active workspace.",
      inputSchema: {
        id: folderIdSchema,
      },
      annotations: MCP_TOOL_ANNOTATIONS.delete_folder,
    },
    async (args) =>
      runTool(async () => {
        await apiClient.deleteFolder(args.id);
        const deletedAt = new Date().toISOString();

        return {
          content: [
            {
              type: "text",
              text: `Deleted folder ${args.id} at ${deletedAt}.`,
            },
          ],
          structuredContent: {
            folderId: args.id,
            deleted: true,
            deletedAt,
          },
        };
      }),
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
    async (args) =>
      runTool(async () => {
        const published = await apiClient.publishFolder(args.id, {
          ...(args.visibility !== undefined ? { visibility: args.visibility } : {}),
          ...(args.slug !== undefined ? { slug: args.slug } : {}),
        });

        const text = [
          `Published folder "${published.folder.name}" (${published.folder.id})`,
          `Visibility: ${published.folder.visibility} | Slug: ${published.slug}`,
          `Share URL: ${published.publicUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            folder: published.folder,
            slug: published.slug,
            publicUrl: published.publicUrl,
            shareUrl: published.publicUrl,
            visibility: published.folder.visibility,
          },
        };
      }),
  );

  // 16. list_boards
  server.registerTool(
    "list_boards",
    {
      title: MCP_TOOL_ANNOTATIONS.list_boards.title,
      description:
        "List Arti Boards in the active workspace with per-column card counts, needs-input counts, and Studio URLs.",
      inputSchema: {
        folderId: folderIdSchema.optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.list_boards,
    },
    async (args) =>
      runTool(async () => {
        const response = await apiClient.listBoards(args.folderId);
        const items = response.items.map((board) => ({
          ...board,
          studioUrl: buildBoardUrl(config, board.id),
        }));

        const lines =
          items.length === 0
            ? ["No boards found."]
            : [
                `Found ${items.length} board(s):`,
                ...items.map((board) => {
                  const counts = board.cardCounts;
                  return `- ${board.title} (${board.id}) [ready: ${counts.ready}, in_progress: ${counts.in_progress}, needs_input: ${board.needsInputCount}, in_review: ${counts.in_review}, done: ${counts.done}] — ${board.studioUrl}`;
                }),
              ];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            items,
          },
        };
      }),
  );

  // 17. create_board
  server.registerTool(
    "create_board",
    {
      title: MCP_TOOL_ANNOTATIONS.create_board.title,
      description:
        "Create a new Arti Board (optionally linked to a folder and/or spec artifact to auto-seed phase cards).",
      inputSchema: {
        title: z.string().trim().min(1).max(200),
        description: z.string().max(4000).nullable().optional(),
        folderId: folderIdSchema.nullable().optional(),
        specArtifactId: artifactIdSchema.nullable().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_board,
    },
    async (args) =>
      runTool(async () => {
        const board = await apiClient.createBoard({
          title: args.title,
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.folderId !== undefined ? { folderId: args.folderId } : {}),
          ...(args.specArtifactId !== undefined ? { specArtifactId: args.specArtifactId } : {}),
        });
        const studioUrl = buildBoardUrl(config, board.id);

        const lines = [`Created board "${board.title}" (${board.id})`, `Studio URL: ${studioUrl}`];
        if (board.specArtifactId !== null) {
          lines.push(`Linked spec artifact: ${board.specArtifactId}`);
        }

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            board,
            studioUrl,
          },
        };
      }),
  );

  // 18. get_board
  server.registerTool(
    "get_board",
    {
      title: MCP_TOOL_ANNOTATIONS.get_board.title,
      description:
        "Fetch a board summary and its ordered cards (including inputRequest answers for resuming blocked work), with optional column/agent filters. Pass includeDescriptions: false for compact board scanning.",
      inputSchema: {
        boardId: boardIdSchema,
        column: boardColumnSchema.optional(),
        claimedBy: z.string().min(1).max(120).optional(),
        needsInputOnly: z.boolean().optional(),
        includeDescriptions: z.boolean().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_board,
    },
    async (args) =>
      runTool(async () => {
        const detail = await apiClient.getBoard(args.boardId, {
          ...(args.column !== undefined ? { column: args.column } : {}),
          ...(args.claimedBy !== undefined ? { claimedBy: args.claimedBy } : {}),
          ...(args.needsInputOnly !== undefined ? { needsInputOnly: args.needsInputOnly } : {}),
        });
        const studioUrl = buildBoardUrl(config, detail.board.id);
        const counts = detail.board.cardCounts;
        const includeDescription = args.includeDescriptions !== false;

        const lines = [
          `Board "${detail.board.title}" (${detail.board.id})`,
          `Studio URL: ${studioUrl}`,
          `Counts: backlog=${counts.backlog}, ready=${counts.ready}, in_progress=${counts.in_progress}, needs_input=${detail.board.needsInputCount}, in_review=${counts.in_review}, done=${counts.done}`,
          ...(detail.cards.length === 0
            ? ["No matching cards."]
            : [
                `Cards (${detail.cards.length}):`,
                ...detail.cards.map((card) => formatBoardCardLine(card, { includeDescription })),
              ]),
        ];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            board: detail.board,
            cards: detail.cards,
            studioUrl,
          },
        };
      }),
  );

  // 19. get_card
  server.registerTool(
    "get_card",
    {
      title: MCP_TOOL_ANNOTATIONS.get_card.title,
      description:
        "Fetch full details for a single board card including its complete description, metadata, active attachments with full SHA-256 checksums, and recent activity events.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_card,
    },
    async (args) =>
      runTool(async () => {
        const [{ card, events }, attachmentsRes] = await Promise.all([
          apiClient.getCard(args.boardId, args.cardId),
          apiClient.listCardAttachments(args.boardId, args.cardId, {
            limit: MAX_BOARD_ATTACHMENTS_PER_CARD,
            offset: 0,
          }),
        ]);
        const studioUrl = buildBoardUrl(config, args.boardId);
        const blockedTag = card.blocked ? " [BLOCKED]" : "";
        const recentEvents = events.slice(-15);

        const lines = [
          `Card "${card.title}" (${card.id})${blockedTag}`,
          `Column: ${card.column} | Priority: ${card.priority} | Status: ${card.agentStatus}${card.claimedBy !== null ? ` | Claimed by: ${card.claimedBy}` : ""}${card.leaseExpiresAt !== null ? ` | Lease expires: ${card.leaseExpiresAt}` : ""}`,
          ...(card.progressNote !== null ? [`Progress: ${card.progressNote}`] : []),
          ...formatBoardCardDetailLines(card),
          ...(attachmentsRes.attachments.length === 0
            ? ["Attachments (0): none"]
            : [
                `Attachments (${attachmentsRes.attachments.length} of ${attachmentsRes.total}):`,
                ...attachmentsRes.attachments.map(formatAttachmentLine),
              ]),
          ...(recentEvents.length === 0
            ? ["Recent events (0): none"]
            : [
                `Recent events (${recentEvents.length}${events.length > recentEvents.length ? ` of ${events.length}` : ""}):`,
                ...recentEvents.map(formatBoardCardEventLine),
              ]),
          `Board: ${studioUrl}`,
        ];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            card,
            attachments: attachmentsRes.attachments,
            events,
            studioUrl,
          },
        };
      }),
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
      },
      annotations: MCP_TOOL_ANNOTATIONS.create_card,
    },
    async (args) =>
      runTool(async () => {
        const card = await apiClient.createCard(args.boardId, {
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
          actorType: "agent",
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Created card "${card.title}" (${card.id}) on board ${args.boardId}`,
          `Column: ${card.column} | Priority: ${card.priority}`,
          ...formatBoardCardDetailLines(card),
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            card,
            studioUrl,
          },
        };
      }),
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
        heartbeat: z.boolean().optional(),
        release: z.boolean().optional(),
        agentName: z.string().trim().min(1).max(120).optional(),
        leaseSeconds: z.number().int().min(30).max(86400).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.update_card,
    },
    async (args) =>
      runTool(async () => {
        if (args.heartbeat === true && args.release === true) {
          return validationErrorResult(
            "Cannot set both 'heartbeat' and 'release' to true in the same update_card call.",
          );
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
          args.blockedByCardIds !== undefined;
        const hasStatusPatch = args.progressNote !== undefined || args.agentStatus !== undefined;

        let card: BoardCard;

        if (args.heartbeat === true) {
          if (args.agentName === undefined) {
            return validationErrorResult("Provide 'agentName' when 'heartbeat' is true.");
          }
          if (hasFieldPatch) {
            await apiClient.updateCard(args.boardId, args.cardId, {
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
              actorType: "agent",
              actorName: args.agentName,
            });
          }
          card = await apiClient.heartbeatCard(args.boardId, args.cardId, {
            agentName: args.agentName,
            ...(args.leaseSeconds !== undefined ? { leaseSeconds: args.leaseSeconds } : {}),
            ...(args.progressNote !== undefined ? { progressNote: args.progressNote } : {}),
            ...(args.agentStatus !== undefined ? { agentStatus: args.agentStatus } : {}),
          });
        } else if (args.release === true) {
          if (hasFieldPatch || hasStatusPatch) {
            await apiClient.updateCard(args.boardId, args.cardId, {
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
              actorType: "agent",
              ...(args.agentName !== undefined ? { actorName: args.agentName } : {}),
            });
          }
          card = await apiClient.releaseCard(args.boardId, args.cardId, {
            ...(args.agentName !== undefined ? { agentName: args.agentName } : {}),
            ...(args.progressNote !== undefined && args.progressNote !== null
              ? { reason: args.progressNote }
              : {}),
          });
        } else {
          if (!hasFieldPatch && !hasStatusPatch) {
            return validationErrorResult(
              "Provide at least one card field to update, or set 'heartbeat: true' or 'release: true'.",
            );
          }
          card = await apiClient.updateCard(args.boardId, args.cardId, {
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
            actorType: "agent",
            ...(args.agentName !== undefined ? { actorName: args.agentName } : {}),
          });
        }

        const studioUrl = buildBoardUrl(config, args.boardId);
        const actionLabel =
          args.heartbeat === true
            ? "Renewed lease on"
            : args.release === true
              ? "Released claim on"
              : "Updated";

        const text = [
          `${actionLabel} card "${card.title}" (${card.id})`,
          `Column: ${card.column} | Priority: ${card.priority} | Status: ${card.agentStatus}${card.claimedBy !== null ? ` | Claimed by: ${card.claimedBy}` : ""}`,
          ...(card.leaseExpiresAt !== null ? [`Lease expires: ${card.leaseExpiresAt}`] : []),
          ...(card.progressNote !== null ? [`Progress: ${card.progressNote}`] : []),
          ...formatBoardCardDetailLines(card),
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            card,
            studioUrl,
          },
        };
      }),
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
    async (args) =>
      runTool(async () => {
        const studioUrl = buildBoardUrl(config, args.boardId);
        const claimPayload = {
          agentName: args.agentName,
          ...(args.leaseSeconds !== undefined ? { leaseSeconds: args.leaseSeconds } : {}),
        };

        let card: BoardCard | null;
        if (args.cardId !== undefined) {
          card = await apiClient.claimCard(args.boardId, args.cardId, claimPayload);
        } else {
          const next = await apiClient.claimNextCard(args.boardId, claimPayload);
          card = next.card;
        }

        if (card === null) {
          return {
            content: [
              {
                type: "text",
                text: `No ready cards available to claim on board ${args.boardId}.\nBoard: ${studioUrl}`,
              },
            ],
            structuredContent: {
              claimed: false,
              card: null,
              studioUrl,
            },
          };
        }

        const blockedTag = card.blocked ? " [BLOCKED]" : "";
        const textLines = [
          `Claimed card "${card.title}" (${card.id})${blockedTag} as ${args.agentName}`,
          `Column: ${card.column} | Priority: ${card.priority} | Status: ${card.agentStatus}${card.leaseExpiresAt !== null ? ` | Lease expires: ${card.leaseExpiresAt}` : ""}`,
          ...(card.progressNote !== null ? [`Progress: ${card.progressNote}`] : []),
          ...formatBoardCardDetailLines(card),
          `Board: ${studioUrl}`,
        ];
        if (card.inputRequest?.answer !== undefined) {
          textLines.push(`Human answer to previous input request: ${card.inputRequest.answer}`);
        }

        return {
          content: [{ type: "text", text: textLines.join("\n") }],
          structuredContent: {
            claimed: true,
            card,
            studioUrl,
          },
        };
      }),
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
    async (args) =>
      runTool(async () => {
        const card = await apiClient.requestCardInput(args.boardId, args.cardId, {
          question: args.question,
          kind: args.kind ?? "text",
          ...(args.options !== undefined ? { options: args.options } : {}),
          ...(args.actorName !== undefined ? { agentName: args.actorName } : {}),
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Requested human input on card "${card.title}" (${card.id})`,
          `Kind: ${card.inputRequest?.kind ?? args.kind ?? "text"} | Question: ${args.question}`,
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            card,
            studioUrl,
          },
        };
      }),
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
        actorName: z.string().trim().min(1).max(120).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.submit_for_review,
    },
    async (args) =>
      runTool(async () => {
        const summary = args.summary ?? "Submitted for review";
        const card = await apiClient.submitCardForReview(args.boardId, args.cardId, {
          summary,
          ...(args.linkedArtifactIds !== undefined
            ? { linkedArtifactIds: args.linkedArtifactIds }
            : {}),
          ...(args.externalLinks !== undefined ? { externalLinks: args.externalLinks } : {}),
          ...(args.actorName !== undefined ? { agentName: args.actorName } : {}),
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Submitted card "${card.title}" (${card.id}) for review`,
          `Summary: ${summary}`,
          `Linked artifacts: ${card.linkedArtifactIds.length} | External links: ${card.externalLinks.length}`,
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            card,
            studioUrl,
          },
        };
      }),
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
    async (args) =>
      runTool(async () => {
        const result = await apiClient.syncBoardFromSpec(args.boardId, {
          ...(args.specArtifactId !== undefined ? { specArtifactId: args.specArtifactId } : {}),
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Synced board ${args.boardId} from spec`,
          `Synced: ${result.syncedCount} (created: ${result.createdCount}, updated: ${result.updatedCount})`,
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            ...result,
            studioUrl,
          },
        };
      }),
  );

  // 25. list_card_attachments
  server.registerTool(
    "list_card_attachments",
    {
      title: MCP_TOOL_ANNOTATIONS.list_card_attachments.title,
      description:
        "List metadata for active attachments on a board card (filename, MIME type, size, SHA-256, uploader, timestamp). Never returns raw bytes or base64.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        limit: z.number().int().min(1).max(MAX_BOARD_ATTACHMENTS_PER_CARD).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.list_card_attachments,
    },
    async (args) =>
      runTool(async () => {
        const result = await apiClient.listCardAttachments(args.boardId, args.cardId, {
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const lines =
          result.attachments.length === 0
            ? [`No attachments found on card ${args.cardId}.`, `Board: ${studioUrl}`]
            : [
                `Found ${result.attachments.length} of ${result.total} attachment(s) on card ${args.cardId}:`,
                ...result.attachments.map(formatAttachmentLine),
                `Board: ${studioUrl}`,
              ];

        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: {
            boardId: args.boardId,
            cardId: args.cardId,
            attachments: result.attachments,
            total: result.total,
            limit: result.limit,
            offset: result.offset,
            studioUrl,
          },
        };
      }),
  );

  // 26. get_card_attachment
  server.registerTool(
    "get_card_attachment",
    {
      title: MCP_TOOL_ANNOTATIONS.get_card_attachment.title,
      description:
        "Fetch metadata or bounded inline content for a board card attachment. Images (PNG/JPEG/WebP/GIF up to 5 MiB) are returned as native MCP image blocks; text files (up to 512 KiB) as bounded UTF-8 text; PDFs and larger files return metadata with download guidance.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        attachmentId: attachmentIdSchema,
        mode: z.enum(["metadata", "content"]).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.get_card_attachment,
    },
    async (args) =>
      runTool(async () => {
        let attachment: BoardCardAttachment | undefined;
        let offset = 0;
        const pageSize = MAX_BOARD_ATTACHMENTS_PER_CARD;
        while (attachment === undefined) {
          const listed = await apiClient.listCardAttachments(args.boardId, args.cardId, {
            limit: pageSize,
            offset,
          });
          attachment = listed.attachments.find((item) => item.id === args.attachmentId);
          offset += listed.attachments.length;
          if (
            attachment !== undefined ||
            offset >= listed.total ||
            listed.attachments.length === 0
          ) {
            break;
          }
        }
        if (attachment === undefined) {
          throw new McpApiError({
            status: 404,
            code: "NOT_FOUND",
            message: `Attachment ${args.attachmentId} was not found on card ${args.cardId} in board ${args.boardId}.`,
          });
        }

        const mode = args.mode ?? "content";
        const studioUrl = buildBoardUrl(config, args.boardId);
        const downloadUrl = buildCardAttachmentDownloadUrl(
          config,
          args.boardId,
          args.cardId,
          args.attachmentId,
        );
        const summaryText = formatAttachmentMetadataSummary(attachment, studioUrl);

        if (mode === "metadata") {
          return {
            content: [{ type: "text", text: summaryText }],
            structuredContent: {
              mode: "metadata",
              boardId: args.boardId,
              cardId: args.cardId,
              attachment,
              studioUrl,
              downloadUrl,
            },
          };
        }

        if (INLINE_IMAGE_MIME_SET.has(attachment.detectedMimeType)) {
          if (attachment.sizeBytes > REMOTE_MCP_MAX_ATTACHMENT_BYTES) {
            const text = [
              summaryText,
              `Content omitted: image (${formatAttachmentBytes(attachment.sizeBytes)}) exceeds the ${Math.round(REMOTE_MCP_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MiB inline MCP limit.`,
              `Download via Arti Studio (${studioUrl}) or authenticated HTTP GET ${downloadUrl}.`,
            ].join("\n");
            return {
              content: [{ type: "text", text }],
              structuredContent: {
                mode: "content",
                contentOmitted: true,
                reason: "exceeds_inline_limit",
                maxInlineBytes: REMOTE_MCP_MAX_ATTACHMENT_BYTES,
                boardId: args.boardId,
                cardId: args.cardId,
                attachment,
                studioUrl,
                downloadUrl,
              },
            };
          }

          const downloaded = await apiClient.downloadCardAttachment(
            args.boardId,
            args.cardId,
            args.attachmentId,
          );
          if (downloaded.bytes.byteLength > REMOTE_MCP_MAX_ATTACHMENT_BYTES) {
            const text = [
              summaryText,
              `Content omitted: downloaded image (${formatAttachmentBytes(downloaded.bytes.byteLength)}) exceeds the ${Math.round(REMOTE_MCP_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MiB inline MCP limit.`,
              `Download via Arti Studio (${studioUrl}) or authenticated HTTP GET ${downloadUrl}.`,
            ].join("\n");
            return {
              content: [{ type: "text", text }],
              structuredContent: {
                mode: "content",
                contentOmitted: true,
                reason: "exceeds_inline_limit",
                maxInlineBytes: REMOTE_MCP_MAX_ATTACHMENT_BYTES,
                boardId: args.boardId,
                cardId: args.cardId,
                attachment,
                studioUrl,
                downloadUrl,
              },
            };
          }

          return {
            content: [
              {
                type: "image",
                data: Buffer.from(downloaded.bytes).toString("base64"),
                mimeType: attachment.detectedMimeType,
              },
              { type: "text", text: summaryText },
            ],
            structuredContent: {
              mode: "content",
              contentIncluded: true,
              contentKind: "image",
              boardId: args.boardId,
              cardId: args.cardId,
              attachment,
              studioUrl,
            },
          };
        }

        if (INLINE_TEXT_MIME_SET.has(attachment.detectedMimeType)) {
          if (attachment.sizeBytes > REMOTE_MCP_MAX_INLINE_TEXT_BYTES) {
            const text = [
              summaryText,
              `Content omitted: text attachment (${formatAttachmentBytes(attachment.sizeBytes)}) exceeds the ${Math.round(REMOTE_MCP_MAX_INLINE_TEXT_BYTES / 1024)} KiB inline MCP text limit.`,
              `Download via Arti Studio (${studioUrl}) or authenticated HTTP GET ${downloadUrl}.`,
            ].join("\n");
            return {
              content: [{ type: "text", text }],
              structuredContent: {
                mode: "content",
                contentOmitted: true,
                reason: "exceeds_inline_text_limit",
                maxInlineBytes: REMOTE_MCP_MAX_INLINE_TEXT_BYTES,
                boardId: args.boardId,
                cardId: args.cardId,
                attachment,
                studioUrl,
                downloadUrl,
              },
            };
          }

          const downloaded = await apiClient.downloadCardAttachment(
            args.boardId,
            args.cardId,
            args.attachmentId,
          );
          if (downloaded.bytes.byteLength > REMOTE_MCP_MAX_INLINE_TEXT_BYTES) {
            const text = [
              summaryText,
              `Content omitted: downloaded text (${formatAttachmentBytes(downloaded.bytes.byteLength)}) exceeds the ${Math.round(REMOTE_MCP_MAX_INLINE_TEXT_BYTES / 1024)} KiB inline MCP text limit.`,
              `Download via Arti Studio (${studioUrl}) or authenticated HTTP GET ${downloadUrl}.`,
            ].join("\n");
            return {
              content: [{ type: "text", text }],
              structuredContent: {
                mode: "content",
                contentOmitted: true,
                reason: "exceeds_inline_text_limit",
                maxInlineBytes: REMOTE_MCP_MAX_INLINE_TEXT_BYTES,
                boardId: args.boardId,
                cardId: args.cardId,
                attachment,
                studioUrl,
                downloadUrl,
              },
            };
          }

          const decodedText = new TextDecoder("utf-8", { fatal: false }).decode(downloaded.bytes);
          return {
            content: [
              { type: "text", text: summaryText },
              { type: "text", text: decodedText },
            ],
            structuredContent: {
              mode: "content",
              contentIncluded: true,
              contentKind: "text",
              text: decodedText,
              boardId: args.boardId,
              cardId: args.cardId,
              attachment,
              studioUrl,
            },
          };
        }

        const text = [
          summaryText,
          `Inline preview is not supported for ${attachment.detectedMimeType} over remote MCP.`,
          `Download via Arti Studio (${studioUrl}) or authenticated HTTP GET ${downloadUrl}.`,
        ].join("\n");
        return {
          content: [{ type: "text", text }],
          structuredContent: {
            mode: "content",
            contentOmitted: true,
            reason: "unsupported_inline_mime_type",
            boardId: args.boardId,
            cardId: args.cardId,
            attachment,
            studioUrl,
            downloadUrl,
          },
        };
      }),
  );

  // 27. add_card_attachment
  server.registerTool(
    "add_card_attachment",
    {
      title: MCP_TOOL_ANNOTATIONS.add_card_attachment.title,
      description:
        "Upload a private attachment to a board card from base64-encoded bytes (max 5 MiB via remote MCP; use Arti Studio or direct HTTP multipart upload for files up to 20 MiB). Local file paths and URLs are not accepted.",
      inputSchema: {
        boardId: boardIdSchema,
        cardId: boardCardIdSchema,
        filename: z.string().trim().min(1).max(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH),
        mimeType: boardCardAttachmentMimeTypeSchema,
        contentBase64: z.string().min(1),
        idempotencyKey: z.string().trim().min(1).max(200).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.add_card_attachment,
    },
    async (args) =>
      runTool(async () => {
        const filenameError = validateRemoteAttachmentFilename(args.filename);
        if (filenameError !== null) {
          return validationErrorResult(filenameError);
        }

        const decoded = decodeBoundedAttachmentBase64(args.contentBase64);
        if (!decoded.ok) {
          return validationErrorResult(decoded.message);
        }

        const attachment = await apiClient.uploadCardAttachment(args.boardId, args.cardId, {
          filename: args.filename,
          mimeType: args.mimeType,
          bytes: decoded.bytes,
          ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
        });
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Uploaded attachment "${attachment.filename}" (${attachment.id}) to card ${args.cardId}`,
          `MIME type: ${attachment.detectedMimeType} | Size: ${formatAttachmentBytes(attachment.sizeBytes)}`,
          `SHA-256: ${attachment.sha256}`,
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            boardId: args.boardId,
            cardId: args.cardId,
            attachment,
            studioUrl,
          },
        };
      }),
  );

  // 29. create_card_attachment_upload_ticket
  server.registerTool(
    "create_card_attachment_upload_ticket",
    {
      title: MCP_TOOL_ANNOTATIONS.create_card_attachment_upload_ticket.title,
      description:
        "Mint a short-lived, single-use multipart upload ticket URL for uploading binary attachments (up to 20 MiB) directly to a board card via HTTP/curl without passing raw base64 through LLM context.",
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
    async (args) =>
      runTool(async () => {
        const res = await apiClient.createCardAttachmentUploadTicket(args.boardId, args.cardId, {
          ...(args.maxBytes !== undefined ? { maxBytes: args.maxBytes } : {}),
          ...(args.ttlSeconds !== undefined ? { ttlSeconds: args.ttlSeconds } : {}),
        });

        const text = [
          `Upload URL: ${res.uploadUrl}`,
          `Expires at: ${res.expiresAt} (single-use)`,
          `Max bytes: ${res.maxBytes}`,
          `Allowed MIME types: ${res.allowedMimeTypes.join(", ")}`,
          `Upload example: curl -sf -X POST "${res.uploadUrl}" -F "file=@/path/to/file.png"`,
          "Note: Do NOT pass raw base64 through LLM context when shell access is available; use this single-use multipart upload URL directly.",
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            ...res,
          },
        };
      }),
  );

  // 30. remove_card_attachment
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
    async (args) =>
      runTool(async () => {
        await apiClient.deleteCardAttachment(args.boardId, args.cardId, args.attachmentId);
        const studioUrl = buildBoardUrl(config, args.boardId);

        const text = [
          `Removed attachment ${args.attachmentId} from card ${args.cardId} on board ${args.boardId}.`,
          `Board: ${studioUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            removed: true,
            boardId: args.boardId,
            cardId: args.cardId,
            attachmentId: args.attachmentId,
            studioUrl,
          },
        };
      }),
  );

  // 29. export_workspace_backup
  server.registerTool(
    "export_workspace_backup",
    {
      title: MCP_TOOL_ANNOTATIONS.export_workspace_backup.title,
      description:
        "Export a full portable .zip backup of the active workspace (folders, artifacts, versions, files, boards, cards, and events). Optionally saves directly to a local file path in local mode.",
      inputSchema: {
        outputPath: z.string().min(1).optional(),
        versions: backupVersionModeSchema.optional(),
        includeDeleted: z.boolean().optional(),
        includeBase64: z.boolean().optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.export_workspace_backup,
    },
    async (args) =>
      runTool(async () => {
        if (args.outputPath !== undefined && config.authMode !== "local") {
          return validationErrorResult(
            "The 'outputPath' option is only supported in local mode. Omit 'outputPath' to receive downloadUrl and archiveBase64.",
          );
        }

        const versions = args.versions ?? "latest";
        const exported = await apiClient.exportWorkspaceBackup({
          versions,
          ...(args.includeDeleted !== undefined ? { includeDeleted: args.includeDeleted } : {}),
        });
        const sizeBytes = exported.zipBytes.byteLength;

        if (args.outputPath !== undefined) {
          const resolvedPath = path.resolve(args.outputPath);
          await mkdir(path.dirname(resolvedPath), { recursive: true });
          await writeFile(resolvedPath, exported.zipBytes);
          const shouldIncludeBase64 = args.includeBase64 === true;
          const archiveBase64 = shouldIncludeBase64
            ? Buffer.from(exported.zipBytes).toString("base64")
            : undefined;

          const text = [
            `Exported workspace backup (${exported.filename}, ${sizeBytes} bytes, versions=${versions})`,
            `Saved to: ${resolvedPath}`,
            `Download URL: ${exported.downloadUrl}`,
          ].join("\n");

          return {
            content: [{ type: "text", text }],
            structuredContent: {
              savedPath: resolvedPath,
              filename: exported.filename,
              sizeBytes,
              versions,
              downloadUrl: exported.downloadUrl,
              ...(archiveBase64 !== undefined ? { archiveBase64 } : {}),
            },
          };
        }

        const shouldIncludeBase64 = args.includeBase64 !== false;
        const archiveBase64 = shouldIncludeBase64
          ? Buffer.from(exported.zipBytes).toString("base64")
          : undefined;

        const text = [
          `Exported workspace backup (${exported.filename}, ${sizeBytes} bytes, versions=${versions})`,
          `Download URL: ${exported.downloadUrl}`,
          ...(archiveBase64 !== undefined
            ? ["Archive included as base64 in structuredContent."]
            : []),
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            filename: exported.filename,
            sizeBytes,
            versions,
            downloadUrl: exported.downloadUrl,
            ...(archiveBase64 !== undefined ? { archiveBase64 } : {}),
          },
        };
      }),
  );

  // 26. import_workspace_backup
  server.registerTool(
    "import_workspace_backup",
    {
      title: MCP_TOOL_ANNOTATIONS.import_workspace_backup.title,
      description:
        "Import a portable .zip workspace backup from a local file path (local mode only) or base64 archive into the active workspace or a remote target Arti API.",
      inputSchema: {
        filePath: z.string().min(1).optional(),
        archiveBase64: z.string().min(1).optional(),
        conflictPolicy: backupConflictPolicySchema.optional(),
        targetApiUrl: z.string().url().optional(),
        targetApiKey: z.string().min(1).optional(),
      },
      annotations: MCP_TOOL_ANNOTATIONS.import_workspace_backup,
    },
    async (args) =>
      runTool(async () => {
        const hasFilePath = args.filePath !== undefined;
        const hasArchiveBase64 = args.archiveBase64 !== undefined;
        if (hasFilePath === hasArchiveBase64) {
          return validationErrorResult("Provide exactly one of 'filePath' or 'archiveBase64'.");
        }

        if (args.filePath !== undefined && config.authMode !== "local") {
          return validationErrorResult(
            "Reading a local 'filePath' is only supported in local mode. Pass 'archiveBase64' instead.",
          );
        }

        const zipBytes =
          args.filePath !== undefined
            ? new Uint8Array(await readFile(path.resolve(args.filePath)))
            : new Uint8Array(Buffer.from(args.archiveBase64 ?? "", "base64"));

        const imported = await apiClient.importWorkspaceBackup({
          zipBytes,
          ...(args.conflictPolicy !== undefined ? { conflictPolicy: args.conflictPolicy } : {}),
          ...(args.targetApiUrl !== undefined ? { targetApiUrl: args.targetApiUrl } : {}),
          ...(args.targetApiKey !== undefined ? { targetApiKey: args.targetApiKey } : {}),
        });

        const s = imported.summary;
        const textLines = [
          `Imported workspace backup from "${imported.sourceWorkspace.name}" (${imported.sourceWorkspace.id}) with conflictPolicy=${imported.conflictPolicy}`,
          `Folders: +${s.foldersCreated} created, ${s.foldersMerged} merged, ${s.foldersSkipped} skipped`,
          `Artifacts: +${s.artifactsCreated} created, ${s.artifactsMerged} merged, ${s.artifactsSkipped} skipped (${s.versionsCreated} versions, ${s.filesRestored} files)`,
          `Boards: +${s.boardsCreated} created, ${s.boardsMerged} merged, ${s.boardsSkipped} skipped (${s.cardsCreated} cards created, ${s.cardsMerged} cards merged, ${s.eventsCreated} events)`,
        ];
        if (imported.warnings.length > 0) {
          textLines.push(
            `Warnings (${imported.warnings.length}):`,
            ...imported.warnings.map((w) => `- ${w}`),
          );
        }

        return {
          content: [{ type: "text", text: textLines.join("\n") }],
          structuredContent: {
            ...imported,
          },
        };
      }),
  );

  // 27. mint_preview_token (app-visible-only)
  server.registerTool(
    "mint_preview_token",
    {
      title: "Mint Preview Token",
      description:
        "Mint a short-lived signed preview capability token for rendering an artifact version in the Arti inline viewer.",
      inputSchema: {
        artifactId: z.string().min(1),
        version: versionRefSchema.optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: buildMcpAppOnlyToolMeta(),
    },
    async (args) =>
      runTool(async () => {
        const minted = await apiClient.mintPreviewToken(args.artifactId, args.version);
        const artifactId = minted.artifactId || args.artifactId;
        const versionNumber = minted.versionNumber;
        const workbenchUrl = buildWorkbenchUrl(config, artifactId, versionNumber);
        const previewOrigin = resolvePreviewOrigin(config);

        return {
          content: [
            {
              type: "text",
              text: `Minted preview token for ${artifactId} v${versionNumber} (expires ${minted.expiresAt}).`,
            },
          ],
          structuredContent: {
            artifactId,
            versionNumber,
            expiresAt: minted.expiresAt,
            workbenchUrl,
          },
          _meta: {
            artiPreview: {
              previewUrl: minted.previewUrl,
              expiresAt: minted.expiresAt,
              artifactId,
              versionNumber,
              previewOrigin,
            },
          },
        };
      }),
  );

  // MCP Resource: arti://runtime/capabilities
  server.registerResource(
    "runtime_capabilities",
    RUNTIME_CAPABILITIES_URI,
    {
      title: "Arti Runtime Capabilities",
      description:
        "Supported artifact MIME types, prebundled libraries, compiler limits, and sandbox CSP rules.",
      mimeType: "application/json",
    },
    async (uri) => {
      const capabilities = await apiClient.getRuntimeCapabilities();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(capabilities, null, 2),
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
        text: buildMcpAppViewerHtml({
          previewOrigin: config.previewOrigin,
          apiOrigin: config.apiOrigin,
        }),
        _meta: mcpAppResourceMeta,
      },
    ],
  });

  server.registerResource(
    "arti_viewer",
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
    const suffix = legacyUri.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
    server.registerResource(
      `arti_viewer_legacy_${suffix}`,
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
}
