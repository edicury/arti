import {
  type Artifact,
  type ArtifactDetailResponse,
  type ArtifactVersion,
  artifactMimeTypeSchema,
  artifactSortFieldSchema,
  buildFolderTree,
  buildMcpAppResourceMeta,
  buildMcpAppToolMeta,
  customSlugSchema,
  detectLayoutWarnings,
  type FolderTreeNode,
  folderIdSchema,
  type LayoutWarning,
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

export const ARTI_TOOL_NAMES = MCP_TOOL_NAMES;

export type ArtiToolName = (typeof ARTI_TOOL_NAMES)[number];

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
  isError?: boolean;
}

function buildWorkbenchUrl(config: McpConfig, artifactId: string, versionNumber?: number): string {
  const base = `${config.webOrigin}/a/${encodeURIComponent(artifactId)}`;
  return versionNumber !== undefined ? `${base}?v=${versionNumber}` : base;
}

function buildPreviewUrl(config: McpConfig, artifactId: string, versionNumber: number): string {
  return `${config.previewOrigin}/p/${encodeURIComponent(artifactId)}/v/${versionNumber}`;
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
      return `${prefix}${diag.message}${hint}`;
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
        const previewUrl = buildPreviewUrl(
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
          `Preview: ${previewUrl}`,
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
            artifact: created.artifact,
            version: created.latestVersion,
            files: created.files ?? [],
            workbenchUrl,
            studioUrl: workbenchUrl,
            previewUrl,
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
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
        const workbenchUrl = buildWorkbenchUrl(config, args.artifactId, versionNumber);
        const previewUrl =
          versionNumber !== undefined
            ? buildPreviewUrl(config, args.artifactId, versionNumber)
            : undefined;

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
        if (previewUrl !== undefined) {
          summaryLines.push(`Preview: ${previewUrl}`);
        }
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
            ...(updatedArtifact !== undefined ? { artifact: updatedArtifact } : {}),
            ...(versionResult !== undefined
              ? {
                  version: versionResult.version,
                  files: versionResult.files,
                }
              : {}),
            workbenchUrl,
            studioUrl: workbenchUrl,
            ...(previewUrl !== undefined ? { previewUrl } : {}),
            ...(layoutWarnings.length > 0 ? { warnings: layoutWarnings } : {}),
          },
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
      _meta: mcpAppToolMeta,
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
        const previewUrl = buildPreviewUrl(
          config,
          detail.artifact.id,
          resolvedVersion.versionNumber,
        );

        const lines = [
          `Artifact "${detail.artifact.title}" (${detail.artifact.id})`,
          `MIME type: ${detail.artifact.mimeType} | Visibility: ${detail.artifact.visibility}`,
          `Version: v${resolvedVersion.versionNumber} (${resolvedVersion.id}) | Files: ${files.length}`,
          `Workbench: ${workbenchUrl}`,
          `Preview: ${previewUrl}`,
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
            artifact: detail.artifact,
            version: resolvedVersion,
            files,
            ...(contents !== undefined ? { contents } : {}),
            workbenchUrl,
            studioUrl: workbenchUrl,
            previewUrl,
          },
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
        const previewUrl = buildPreviewUrl(config, args.artifactId, restored.version.versionNumber);

        const text = [
          `Reverted artifact ${args.artifactId} to target version ${String(args.targetVersion)}`,
          `New head version: v${restored.version.versionNumber} (${restored.version.id})`,
          `Workbench: ${workbenchUrl}`,
          `Preview: ${previewUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifactId: args.artifactId,
            revertedFromVersion: args.targetVersion,
            version: restored.version,
            files: restored.files,
            workbenchUrl,
            studioUrl: workbenchUrl,
            previewUrl,
          },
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

        const text = [
          `Published artifact "${published.artifact.title}" (${published.artifact.id})`,
          `Visibility: ${published.artifact.visibility} | Slug: ${published.slug}`,
          `Share URL: ${published.publicUrl}`,
          `Embed URL: ${published.embedUrl}`,
        ].join("\n");

        return {
          content: [{ type: "text", text }],
          structuredContent: {
            artifact: published.artifact,
            publishedVersionId: published.publishedVersionId,
            slug: published.slug,
            shareUrl: published.publicUrl,
            publicUrl: published.publicUrl,
            embedUrl: published.embedUrl,
            visibility: published.artifact.visibility,
          },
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
          : `Validation failed with ${validation.diagnostics.length} diagnostic(s):`;
        const body =
          validation.diagnostics.length > 0
            ? `${header}\n${formatDiagnostics(validation.diagnostics)}`
            : header;

        return {
          ...(validation.valid ? {} : { isError: true }),
          content: [{ type: "text", text: body }],
          structuredContent: {
            valid: validation.valid,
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
          const message =
            result.message ??
            "Headless browser inspector is not configured (set INSPECTOR_URL to enable).";
          return {
            content: [{ type: "text", text: `Inspector unavailable: ${message}` }],
            structuredContent: {
              status: "inspector_unavailable",
              artifactId: args.artifactId,
              ...(args.version !== undefined ? { version: args.version } : {}),
              message,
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

  // MCP App Resource: ui://arti/viewer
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
    async (uri) => {
      return {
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
      };
    },
  );
}
