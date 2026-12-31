import { z } from "zod";
import { artifactMimeTypeSchema, rendererFamilySchema } from "./mime.js";

export const MCP_TOOL_NAMES = [
  "create_artifact",
  "update_artifact",
  "get_artifact",
  "list_artifacts",
  "revert_artifact",
  "publish_artifact",
  "delete_artifact",
  "validate_artifact",
  "inspect_artifact",
  "create_artifact_asset_upload_ticket",
  "list_runtime_capabilities",
  "create_folder",
  "list_folders",
  "update_folder",
  "delete_folder",
  "publish_folder",
  "list_boards",
  "create_board",
  "get_board",
  "get_card",
  "create_card",
  "update_card",
  "claim_card",
  "request_input",
  "submit_for_review",
  "sync_board_from_spec",
  "list_card_attachments",
  "get_card_attachment",
  "add_card_attachment",
  "create_card_attachment_upload_ticket",
  "remove_card_attachment",
  "export_workspace_backup",
  "import_workspace_backup",
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const mcpToolNameSchema = z.enum(MCP_TOOL_NAMES);

export interface McpToolAnnotation {
  readonly title: string;
  readonly readOnlyHint: boolean;
  readonly destructiveHint: boolean;
  readonly idempotentHint: boolean;
  readonly openWorldHint: boolean;
}

export const MCP_TOOL_ANNOTATIONS: Readonly<Record<McpToolName, McpToolAnnotation>> = {
  create_artifact: {
    title: "Create Artifact",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  update_artifact: {
    title: "Update Artifact",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  get_artifact: {
    title: "Get Artifact",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  list_artifacts: {
    title: "List Artifacts",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  revert_artifact: {
    title: "Revert Artifact",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  publish_artifact: {
    title: "Publish Artifact",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  delete_artifact: {
    title: "Delete Artifact",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  validate_artifact: {
    title: "Validate Artifact",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inspect_artifact: {
    title: "Inspect Artifact",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  create_artifact_asset_upload_ticket: {
    title: "Create Artifact Asset Upload Ticket",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  list_runtime_capabilities: {
    title: "List Runtime Capabilities",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  create_folder: {
    title: "Create Folder",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  list_folders: {
    title: "List Folders",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  update_folder: {
    title: "Update Folder",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  delete_folder: {
    title: "Delete Folder",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  publish_folder: {
    title: "Publish Folder",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  list_boards: {
    title: "List Boards",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  create_board: {
    title: "Create Board",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  get_board: {
    title: "Get Board",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  get_card: {
    title: "Get Card",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  create_card: {
    title: "Create Card",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  update_card: {
    title: "Update Card",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  claim_card: {
    title: "Claim Card",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  request_input: {
    title: "Request Input",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  submit_for_review: {
    title: "Submit for Review",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  sync_board_from_spec: {
    title: "Sync Board from Spec",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  list_card_attachments: {
    title: "List Card Attachments",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  get_card_attachment: {
    title: "Get Card Attachment",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  add_card_attachment: {
    title: "Add Card Attachment",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  create_card_attachment_upload_ticket: {
    title: "Create Card Attachment Upload Ticket",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  remove_card_attachment: {
    title: "Remove Card Attachment",
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  export_workspace_backup: {
    title: "Export Workspace Backup",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  import_workspace_backup: {
    title: "Import Workspace Backup",
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
};

export const validateArtifactRequestSchema = z
  .object({
    mimeType: artifactMimeTypeSchema,
    entrypoint: z.string().min(1).optional(),
    content: z.string().optional(),
    files: z.record(z.string(), z.string()).optional(),
    /** Uploaded asset paths the source may import; only their paths are needed to validate. */
    assetPaths: z.array(z.string().min(1).max(255)).max(500).optional(),
  })
  .superRefine((data, ctx) => {
    const hasContent = data.content !== undefined;
    const hasFiles = data.files !== undefined;

    if (hasContent && hasFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either 'content' or 'files', not both",
        path: ["content"],
      });
      return;
    }

    if (!hasContent && !hasFiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Either 'content' or 'files' must be provided",
        path: ["content"],
      });
      return;
    }

    if (data.files !== undefined && Object.keys(data.files).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "'files' must contain at least one file",
        path: ["files"],
      });
    }
  });

export type ValidateArtifactRequest = z.infer<typeof validateArtifactRequestSchema>;

export const validationDiagnosticSchema = z.object({
  file: z.string(),
  line: z.number().int().min(0),
  column: z.number().int().min(0),
  message: z.string(),
  severity: z.enum(["error", "warning"]),
  snippet: z.string().optional(),
});

export type ValidationDiagnostic = z.infer<typeof validationDiagnosticSchema>;

export const validateArtifactResponseSchema = z.object({
  ok: z.boolean(),
  diagnostics: z.array(validationDiagnosticSchema),
  durationMs: z.number().nonnegative(),
  resolvedImports: z.array(z.string()).optional(),
});

export type ValidateArtifactResponse = z.infer<typeof validateArtifactResponseSchema>;

export const runtimeMimeCapabilitySchema = z.object({
  mimeType: artifactMimeTypeSchema,
  label: z.string(),
  defaultEntrypoint: z.string(),
  rendererFamily: rendererFamilySchema,
  allowedExtensions: z.array(z.string()),
  maxPayloadBytes: z.number().int().positive(),
});

export type RuntimeMimeCapability = z.infer<typeof runtimeMimeCapabilitySchema>;

export const runtimeCapabilitiesSchema = z.object({
  version: z.string(),
  mimeTypes: z.array(runtimeMimeCapabilitySchema),
  pinnedPackages: z.record(z.string(), z.string()),
  limits: z.object({
    maxArtifactBytes: z.number().int().positive(),
    maxFilesPerVersion: z.number().int().positive(),
  }),
  sandbox: z.object({
    isolatedPreviewOrigin: z.boolean(),
    networkEgressBlocked: z.boolean(),
  }),
});

export type RuntimeCapabilities = z.infer<typeof runtimeCapabilitiesSchema>;
