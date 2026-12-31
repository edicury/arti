import {
  addCardCommentSchema,
  answerInputSchema,
  apiErrorSchema,
  attachmentIdSchema,
  BOARD_ATTACHMENT_MIME_TYPES,
  boardCardApprovalIdSchema,
  boardCardApprovalSchema,
  boardCardAttachmentSchema,
  boardCardAttachmentUploadTicketRequestSchema,
  boardCardAttachmentUploadTicketResponseSchema,
  boardCardDetailResponseSchema,
  boardCardEventSchema,
  boardCardIdSchema,
  boardCardSchema,
  boardColumnSchema,
  boardDetailResponseSchema,
  boardIdSchema,
  boardInboxResponseSchema,
  boardLaneGroupBySchema,
  boardSummarySchema,
  boardWorkflowConfigSchema,
  boardWorkflowPresetSummarySchema,
  claimCardRequestSchema,
  claimNextCardResponseSchema,
  createBoardCardRequestSchema,
  createBoardRequestSchema,
  folderIdSchema,
  grantCardApprovalRequestSchema,
  heartbeatCardRequestSchema,
  listBoardCardAttachmentsResponseSchema,
  listBoardsResponseSchema,
  listDeletedLanesResponseSchema,
  listWorkflowPresets,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
  releaseCardRequestSchema,
  requestInputSchema,
  restoreBoardLaneRequestSchema,
  restoreBoardLaneResponseSchema,
  reviewDecisionSchema,
  revokeCardApprovalRequestSchema,
  softDeleteBoardLaneRequestSchema,
  softDeleteBoardLaneResponseSchema,
  submitReviewSchema,
  syncBoardFromSpecRequestSchema,
  syncBoardFromSpecResponseSchema,
  updateBoardCardRequestSchema,
  updateBoardRequestSchema,
  updateBoardWorkflowRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  AttachmentUploadTicketReplayGuard,
  mintAttachmentUploadTicket,
  verifyAttachmentUploadTicket,
} from "../auth/attachment-upload-ticket.js";
import type { ApiConfig } from "../config.js";
import { forbidden, unauthorized, validationError } from "../errors.js";
import {
  type ApiEnv,
  assertCanManageHumanApprovals,
  assertCanMutateBoardWorkflow,
  requireScope,
  resolveBoardActorType,
} from "../middleware/auth.js";
import { IDEMPOTENCY_KEY_HEADER } from "../middleware/idempotency.js";
import type { BoardAttachmentService } from "../services/board-attachment-service.js";
import {
  buildContentDispositionHeader,
  readBoundedRequestBytes,
} from "../services/board-attachment-validation.js";
import type { BoardService } from "../services/board-service.js";

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
const UPLOAD_TICKET_HEADER = "X-Upload-Ticket";

export interface BoardRouteDeps {
  readonly boardService: BoardService;
  readonly boardAttachmentService: BoardAttachmentService;
  readonly config: ApiConfig;
  readonly uploadTicketReplayGuard?: AttachmentUploadTicketReplayGuard | undefined;
}

interface ParsedMultipartAttachmentUpload {
  readonly bytes: Uint8Array;
  readonly rawFilename: string;
  readonly declaredMimeType: string | null;
  readonly clientIdempotencyKey: string | null;
}

async function parseMultipartAttachmentUpload(
  c: Context<ApiEnv>,
  maxAttachmentBytes: number,
): Promise<ParsedMultipartAttachmentUpload> {
  const rawContentType = c.req.header("content-type") ?? "";
  if (!rawContentType.toLowerCase().includes("multipart/form-data")) {
    throw validationError(
      `Unsupported Content-Type "${rawContentType}". Expected multipart/form-data.`,
    );
  }

  const maxRequestBytes = maxAttachmentBytes + MULTIPART_OVERHEAD_BYTES;
  const rawBodyBytes = await readBoundedRequestBytes(c.req.raw, maxRequestBytes);

  let formData: FormData;
  try {
    const bodyCopy = new Uint8Array(rawBodyBytes.byteLength);
    bodyCopy.set(rawBodyBytes);
    formData = await new Response(bodyCopy, {
      headers: { "content-type": rawContentType },
    }).formData();
  } catch {
    throw validationError("Invalid multipart/form-data request body");
  }

  const fileEntry = formData.get("file");
  if (
    fileEntry === null ||
    typeof fileEntry === "string" ||
    typeof fileEntry.arrayBuffer !== "function"
  ) {
    throw validationError("Multipart upload must include a binary 'file' field");
  }

  const bytes = new Uint8Array(await fileEntry.arrayBuffer());
  const rawFilename =
    "name" in fileEntry && typeof fileEntry.name === "string" ? fileEntry.name : "";
  const declaredMimeType =
    "type" in fileEntry && typeof fileEntry.type === "string" ? fileEntry.type : null;

  const formIdempotencyEntry = formData.get("idempotencyKey");
  const formIdempotencyKey =
    typeof formIdempotencyEntry === "string" && formIdempotencyEntry.trim().length > 0
      ? formIdempotencyEntry.trim()
      : null;
  const headerIdempotencyKey = c.req.header(IDEMPOTENCY_KEY_HEADER)?.trim() || null;
  const clientIdempotencyKey = formIdempotencyKey ?? headerIdempotencyKey;

  return {
    bytes,
    rawFilename,
    declaredMimeType,
    clientIdempotencyKey,
  };
}

export function extractUploadTicket(c: Context<ApiEnv>): string | null {
  const queryTicket = c.req.query("ticket")?.trim();
  if (queryTicket !== undefined && queryTicket.length > 0) {
    return queryTicket;
  }
  const headerTicket = c.req.header(UPLOAD_TICKET_HEADER)?.trim();
  if (headerTicket !== undefined && headerTicket.length > 0) {
    return headerTicket;
  }
  return null;
}

const boardIdParamSchema = z.object({
  boardId: boardIdSchema.openapi({
    param: { name: "boardId", in: "path" },
    description: "Board identifier",
  }),
});

const boardCardParamSchema = z.object({
  boardId: boardIdSchema.openapi({
    param: { name: "boardId", in: "path" },
    description: "Board identifier",
  }),
  cardId: boardCardIdSchema.openapi({
    param: { name: "cardId", in: "path" },
    description: "Board card identifier",
  }),
});

const boardCardAttachmentParamSchema = z.object({
  boardId: boardIdSchema.openapi({
    param: { name: "boardId", in: "path" },
    description: "Board identifier",
  }),
  cardId: boardCardIdSchema.openapi({
    param: { name: "cardId", in: "path" },
    description: "Board card identifier",
  }),
  attachmentId: attachmentIdSchema.openapi({
    param: { name: "attachmentId", in: "path" },
    description: "Board card attachment identifier",
  }),
});

const boardCardApprovalParamSchema = z.object({
  boardId: boardIdSchema.openapi({
    param: { name: "boardId", in: "path" },
    description: "Board identifier",
  }),
  cardId: boardCardIdSchema.openapi({
    param: { name: "cardId", in: "path" },
    description: "Board card identifier",
  }),
  approvalId: boardCardApprovalIdSchema.openapi({
    param: { name: "approvalId", in: "path" },
    description: "Board card approval identifier",
  }),
});

const listWorkflowPresetsRoute = createRoute({
  method: "get",
  path: "/v1/boards/workflow-presets",
  tags: ["Boards"],
  summary: "List built-in board workflow presets",
  responses: {
    200: {
      description: "Available workflow presets",
      content: {
        "application/json": {
          schema: z.object({
            presets: z.array(boardWorkflowPresetSummarySchema),
          }),
        },
      },
    },
  },
});

const getBoardWorkflowRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}/workflow",
  tags: ["Boards"],
  summary: "Get a board's workflow configuration",
  request: {
    params: boardIdParamSchema,
  },
  responses: {
    200: {
      description: "Board workflow configuration",
      content: {
        "application/json": {
          schema: z.object({
            boardId: boardIdSchema,
            workflow: boardWorkflowConfigSchema,
          }),
        },
      },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateBoardWorkflowRoute = createRoute({
  method: "put",
  path: "/v1/boards/{boardId}/workflow",
  tags: ["Boards"],
  summary: "Update a board's workflow configuration (human board owner/admin only)",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateBoardWorkflowRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated board with new workflow configuration",
      content: { "application/json": { schema: boardSummarySchema } },
    },
    400: {
      description: "Invalid workflow or occupied removed lanes without remapping",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Forbidden (agent/API key or non-owner attempted workflow mutation)",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listCardApprovalsRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}/cards/{cardId}/approvals",
  tags: ["Boards"],
  summary: "List auditable approval records for a card",
  request: {
    params: boardCardParamSchema,
  },
  responses: {
    200: {
      description: "Card approval records",
      content: {
        "application/json": {
          schema: z.object({
            approvals: z.array(boardCardApprovalSchema),
          }),
        },
      },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const grantCardApprovalRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/approvals",
  tags: ["Boards"],
  summary: "Record an auditable human approval/rejection bound to the current card revision",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: grantCardApprovalRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Approval record created",
      content: { "application/json": { schema: boardCardApprovalSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Forbidden (only authenticated human reviewers can grant approvals)",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const revokeCardApprovalRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/approvals/{approvalId}/revoke",
  tags: ["Boards"],
  summary: "Revoke an existing human approval record on a card",
  request: {
    params: boardCardApprovalParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: revokeCardApprovalRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Revoked approval record",
      content: { "application/json": { schema: boardCardApprovalSchema } },
    },
    403: {
      description: "Forbidden (only authenticated human reviewers can revoke approvals)",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board, card, or approval not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listBoardAttachmentsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_BOARD_ATTACHMENTS_PER_CARD)
    .default(50)
    .openapi({
      param: { name: "limit", in: "query" },
      description: `Maximum number of attachments to return (1-${MAX_BOARD_ATTACHMENTS_PER_CARD}, default 50)`,
    }),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .openapi({
      param: { name: "offset", in: "query" },
      description: "Pagination offset (default 0)",
    }),
});

const listBoardsQuerySchema = z.object({
  folderId: folderIdSchema
    .optional()
    .openapi({ param: { name: "folderId", in: "query" }, description: "Filter boards by folder" }),
});

const getBoardQuerySchema = z.object({
  column: boardColumnSchema
    .optional()
    .openapi({ param: { name: "column", in: "query" }, description: "Filter cards by column" }),
  claimedBy: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .openapi({
      param: { name: "claimedBy", in: "query" },
      description: "Filter cards by claiming agent",
    }),
  needsInputOnly: z
    .enum(["true", "false"])
    .optional()
    .openapi({
      param: { name: "needsInputOnly", in: "query" },
      description: "When 'true', return only cards in needs_input",
    }),
});

const listBoardsRoute = createRoute({
  method: "get",
  path: "/v1/boards",
  tags: ["Boards"],
  summary: "List boards in the workspace",
  request: {
    query: listBoardsQuerySchema,
  },
  responses: {
    200: {
      description: "Board summaries with per-column card counts",
      content: { "application/json": { schema: listBoardsResponseSchema } },
    },
  },
});

const createBoardRoute = createRoute({
  method: "post",
  path: "/v1/boards",
  tags: ["Boards"],
  summary: "Create a board (auto-syncing phases when specArtifactId is provided)",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createBoardRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Board created",
      content: { "application/json": { schema: boardSummarySchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Folder or spec artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Board slug conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const getBoardInboxRoute = createRoute({
  method: "get",
  path: "/v1/boards/inbox",
  tags: ["Boards"],
  summary: "List all cards needing human input across workspace boards",
  responses: {
    200: {
      description: "Needs-input cards ordered by updatedAt descending",
      content: { "application/json": { schema: boardInboxResponseSchema } },
    },
  },
});

const getBoardRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}",
  tags: ["Boards"],
  summary: "Get a board with its ordered cards",
  request: {
    params: boardIdParamSchema,
    query: getBoardQuerySchema,
  },
  responses: {
    200: {
      description: "Board detail and cards",
      content: { "application/json": { schema: boardDetailResponseSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateBoardRoute = createRoute({
  method: "patch",
  path: "/v1/boards/{boardId}",
  tags: ["Boards"],
  summary: "Update board metadata",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateBoardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated board",
      content: { "application/json": { schema: boardSummarySchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board, folder, or spec artifact not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Board slug conflict",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const deleteBoardRoute = createRoute({
  method: "delete",
  path: "/v1/boards/{boardId}",
  tags: ["Boards"],
  summary: "Soft-delete a board",
  request: {
    params: boardIdParamSchema,
  },
  responses: {
    204: {
      description: "Board deleted",
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const syncBoardFromSpecRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/sync-spec",
  tags: ["Boards"],
  summary: "Idempotently sync cards from a linked spec artifact's spec-meta.json phases",
  request: {
    params: boardIdParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: syncBoardFromSpecRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Spec phases synced",
      content: { "application/json": { schema: syncBoardFromSpecResponseSchema } },
    },
    400: {
      description: "No linked spec artifact or invalid spec-meta.json",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board, artifact, or spec-meta.json not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listDeletedLanesQuerySchema = z.object({
  groupBy: boardLaneGroupBySchema.optional().openapi({
    param: { name: "groupBy", in: "query" },
    description: "Lane grouping dimension (default: topic)",
  }),
});

const listDeletedLanesRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}/lanes/deleted",
  tags: ["Boards"],
  summary: "List soft-deleted lanes grouped by topic, priority, or agent",
  request: {
    params: boardIdParamSchema,
    query: listDeletedLanesQuerySchema,
  },
  responses: {
    200: {
      description: "Soft-deleted lanes with card counts",
      content: { "application/json": { schema: listDeletedLanesResponseSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const softDeleteBoardLaneRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/lanes/delete",
  tags: ["Boards"],
  summary: "Soft-delete all active cards matching a board lane",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: softDeleteBoardLaneRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Lane soft-deleted",
      content: { "application/json": { schema: softDeleteBoardLaneResponseSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const restoreBoardLaneRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/lanes/restore",
  tags: ["Boards"],
  summary: "Restore all soft-deleted cards matching a board lane",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: restoreBoardLaneRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Lane restored",
      content: { "application/json": { schema: restoreBoardLaneResponseSchema } },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const claimNextCardRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/claim-next",
  tags: ["Boards"],
  summary: "Atomically claim the highest-priority ready card on the board",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: claimCardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Claimed card or null when none available",
      content: { "application/json": { schema: claimNextCardResponseSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const createCardRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards",
  tags: ["Boards"],
  summary: "Create a card on a board",
  request: {
    params: boardIdParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: createBoardCardRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Card created",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const getCardRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}/cards/{cardId}",
  tags: ["Boards"],
  summary: "Get a card and its ordered activity events",
  request: {
    params: boardCardParamSchema,
  },
  responses: {
    200: {
      description: "Card detail with events",
      content: { "application/json": { schema: boardCardDetailResponseSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const updateCardRoute = createRoute({
  method: "patch",
  path: "/v1/boards/{boardId}/cards/{cardId}",
  tags: ["Boards"],
  summary: "Update card fields or move it across columns",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: updateBoardCardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated card",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const deleteCardRoute = createRoute({
  method: "delete",
  path: "/v1/boards/{boardId}/cards/{cardId}",
  tags: ["Boards"],
  summary: "Delete a card",
  request: {
    params: boardCardParamSchema,
  },
  responses: {
    204: {
      description: "Card deleted",
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const claimCardRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/claim",
  tags: ["Boards"],
  summary: "Atomically claim a ready card with a lease",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: claimCardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Claimed card",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Card is not ready or already claimed by another active agent",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const heartbeatCardRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/heartbeat",
  tags: ["Boards"],
  summary: "Extend a card lease and optionally update progress note or agent status",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: heartbeatCardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated card with extended lease",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    409: {
      description: "Card is actively claimed by another agent",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const releaseCardRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/release",
  tags: ["Boards"],
  summary: "Release an agent's claim on a card",
  request: {
    params: boardCardParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: releaseCardRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Released card",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const requestInputRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/request-input",
  tags: ["Boards"],
  summary: "Move card to needs_input and ask a structured question for human input",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: requestInputSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Card moved to needs_input",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const answerInputRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/answer-input",
  tags: ["Boards"],
  summary: "Answer a card's input request and requeue it",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: answerInputSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Card input answered and requeued",
      content: { "application/json": { schema: boardCardSchema } },
    },
    400: {
      description: "Card has no active input request",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const submitReviewRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/submit-review",
  tags: ["Boards"],
  summary: "Move card to in_review with deliverables and summary",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: submitReviewSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Card moved to in_review",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const reviewDecisionRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/review-decision",
  tags: ["Boards"],
  summary: "Approve or request changes on a card in review",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: reviewDecisionSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Card updated with review decision",
      content: { "application/json": { schema: boardCardSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const addCardCommentRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/comments",
  tags: ["Boards"],
  summary: "Add a comment event to a card",
  request: {
    params: boardCardParamSchema,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: addCardCommentSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Comment created",
      content: { "application/json": { schema: boardCardEventSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const listCardAttachmentsRoute = createRoute({
  method: "get",
  path: "/v1/boards/{boardId}/cards/{cardId}/attachments",
  tags: ["Boards"],
  summary: "List active attachment metadata for a card",
  request: {
    params: boardCardParamSchema,
    query: listBoardAttachmentsQuerySchema,
  },
  responses: {
    200: {
      description: "Paginated attachment metadata ordered by creation time",
      content: { "application/json": { schema: listBoardCardAttachmentsResponseSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const mintAttachmentUploadTicketRoute = createRoute({
  method: "post",
  path: "/v1/boards/{boardId}/cards/{cardId}/attachments/upload-ticket",
  tags: ["Boards"],
  summary: "Mint a short-lived, single-use signed upload ticket for a board card attachment",
  request: {
    params: boardCardParamSchema,
    body: {
      required: false,
      content: {
        "application/json": {
          schema: boardCardAttachmentUploadTicketRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Signed single-use upload ticket",
      content: {
        "application/json": {
          schema: boardCardAttachmentUploadTicketResponseSchema,
        },
      },
    },
    400: {
      description: "Validation error",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    403: {
      description: "Forbidden",
      content: { "application/json": { schema: apiErrorSchema } },
    },
    404: {
      description: "Board or card not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

const deleteCardAttachmentRoute = createRoute({
  method: "delete",
  path: "/v1/boards/{boardId}/cards/{cardId}/attachments/{attachmentId}",
  tags: ["Boards"],
  summary: "Soft-delete an attachment from a card",
  request: {
    params: boardCardAttachmentParamSchema,
  },
  responses: {
    204: {
      description: "Attachment soft-deleted",
    },
    404: {
      description: "Board, card, or attachment not found",
      content: { "application/json": { schema: apiErrorSchema } },
    },
  },
});

export function registerBoardRoutes(app: OpenAPIHono<ApiEnv>, deps: BoardRouteDeps): void {
  const uploadTicketReplayGuard =
    deps.uploadTicketReplayGuard ?? new AttachmentUploadTicketReplayGuard();
  app.on("GET", "/v1/boards", requireScope("artifacts:read"));
  app.openapi(listBoardsRoute, async (c) => {
    const query = c.req.valid("query");
    const items = await deps.boardService.listBoards(c.get("workspaceId"), query.folderId);
    return c.json({ items }, 200);
  });

  app.on("POST", "/v1/boards", requireScope("artifacts:write"));
  app.openapi(createBoardRoute, async (c) => {
    const body = c.req.valid("json");
    const board = await deps.boardService.createBoard({
      workspaceId: c.get("workspaceId"),
      actorId: c.get("actorId"),
      title: body.title,
      description: body.description,
      folderId: body.folderId,
      specArtifactId: body.specArtifactId,
      visibility: body.visibility,
      slug: body.slug,
      workflowPresetId: body.workflowPresetId,
      workflow: body.workflow,
    });
    return c.json(board, 201);
  });

  // Register static /v1/boards/workflow-presets and /v1/boards/inbox BEFORE /v1/boards/:boardId
  app.on("GET", "/v1/boards/workflow-presets", requireScope("artifacts:read"));
  app.openapi(listWorkflowPresetsRoute, (c) => {
    return c.json({ presets: listWorkflowPresets() }, 200);
  });

  app.on("GET", "/v1/boards/inbox", requireScope("artifacts:read"));
  app.openapi(getBoardInboxRoute, async (c) => {
    const inbox = await deps.boardService.getInbox(c.get("workspaceId"));
    return c.json(inbox, 200);
  });

  app.on("GET", "/v1/boards/:boardId/workflow", requireScope("artifacts:read"));
  app.openapi(getBoardWorkflowRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const result = await deps.boardService.getBoardWorkflow(c.get("workspaceId"), boardId);
    return c.json(result, 200);
  });

  app.on("PUT", "/v1/boards/:boardId/workflow", requireScope("artifacts:write"));
  app.openapi(updateBoardWorkflowRoute, async (c) => {
    assertCanMutateBoardWorkflow(c);
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const user = c.get("user");
    const board = await deps.boardService.updateBoardWorkflow({
      workspaceId: c.get("workspaceId"),
      boardId,
      actorId: c.get("actorId"),
      actorName: user?.name ?? user?.email ?? "owner",
      enforceOwnerMatch: c.get("authMode") === "multi-user",
      workflow: body.workflow,
      laneRemapping: body.laneRemapping,
    });
    return c.json(board, 200);
  });

  app.on("GET", "/v1/boards/:boardId", requireScope("artifacts:read"));
  app.openapi(getBoardRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const query = c.req.valid("query");
    const detail = await deps.boardService.getBoardDetail({
      workspaceId: c.get("workspaceId"),
      boardId,
      column: query.column,
      claimedBy: query.claimedBy,
      needsInputOnly: query.needsInputOnly === "true",
    });
    return c.json(detail, 200);
  });

  app.on("PATCH", "/v1/boards/:boardId", requireScope("artifacts:write"));
  app.openapi(updateBoardRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const board = await deps.boardService.updateBoard({
      workspaceId: c.get("workspaceId"),
      boardId,
      title: body.title,
      description: body.description,
      folderId: body.folderId,
      specArtifactId: body.specArtifactId,
      visibility: body.visibility,
      slug: body.slug,
    });
    return c.json(board, 200);
  });

  app.on("DELETE", "/v1/boards/:boardId", requireScope("artifacts:write"));
  app.openapi(deleteBoardRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    await deps.boardService.deleteBoard(c.get("workspaceId"), boardId);
    return c.body(null, 204);
  });

  app.on("POST", "/v1/boards/:boardId/sync-spec", requireScope("artifacts:write"));
  app.openapi(syncBoardFromSpecRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await deps.boardService.syncBoardFromSpec({
      workspaceId: c.get("workspaceId"),
      boardId,
      specArtifactId: body?.specArtifactId,
    });
    return c.json(result, 200);
  });

  app.on("GET", "/v1/boards/:boardId/lanes/deleted", requireScope("artifacts:read"));
  app.openapi(listDeletedLanesRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const query = c.req.valid("query");
    const result = await deps.boardService.listDeletedLanes({
      workspaceId: c.get("workspaceId"),
      boardId,
      groupBy: query.groupBy,
    });
    return c.json(result, 200);
  });

  app.on("POST", "/v1/boards/:boardId/lanes/delete", requireScope("artifacts:write"));
  app.openapi(softDeleteBoardLaneRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await deps.boardService.softDeleteLane({
      workspaceId: c.get("workspaceId"),
      boardId,
      groupBy: body.groupBy,
      laneId: body.laneId,
    });
    return c.json(result, 200);
  });

  app.on("POST", "/v1/boards/:boardId/lanes/restore", requireScope("artifacts:write"));
  app.openapi(restoreBoardLaneRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await deps.boardService.restoreLane({
      workspaceId: c.get("workspaceId"),
      boardId,
      groupBy: body.groupBy,
      laneId: body.laneId,
    });
    return c.json(result, 200);
  });

  // Register static /claim-next BEFORE /:cardId routes
  app.on("POST", "/v1/boards/:boardId/cards/claim-next", requireScope("artifacts:write"));
  app.openapi(claimNextCardRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const result = await deps.boardService.claimNextCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      agentName: body.agentName,
      leaseSeconds: body.leaseSeconds,
    });
    return c.json(result, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards", requireScope("artifacts:write"));
  app.openapi(createCardRoute, async (c) => {
    const { boardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const actorType = resolveBoardActorType(c, body.actorType);
    const card = await deps.boardService.createCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      title: body.title,
      description: body.description,
      column: body.column,
      priority: body.priority,
      tags: body.tags,
      linkedArtifactIds: body.linkedArtifactIds,
      externalLinks: body.externalLinks,
      specPhaseId: body.specPhaseId,
      blocked: body.blocked,
      blockedReason: body.blockedReason,
      blockedByCardIds: body.blockedByCardIds,
      actorType,
      actorName: body.actorName ?? c.get("user")?.name,
    });
    return c.json(card, 201);
  });

  app.on("GET", "/v1/boards/:boardId/cards/:cardId", requireScope("artifacts:read"));
  app.openapi(getCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const detail = await deps.boardService.getCardDetail(c.get("workspaceId"), boardId, cardId);
    return c.json(detail, 200);
  });

  app.on("PATCH", "/v1/boards/:boardId/cards/:cardId", requireScope("artifacts:write"));
  app.openapi(updateCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const actorType = resolveBoardActorType(c, body.actorType);
    const card = await deps.boardService.updateCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      title: body.title,
      description: body.description,
      column: body.column,
      position: body.position,
      priority: body.priority,
      tags: body.tags,
      linkedArtifactIds: body.linkedArtifactIds,
      externalLinks: body.externalLinks,
      progressNote: body.progressNote,
      agentStatus: body.agentStatus,
      blocked: body.blocked,
      blockedReason: body.blockedReason,
      blockedByCardIds: body.blockedByCardIds,
      workflowEvidence: body.workflowEvidence,
      actorType,
      actorName: body.actorName ?? c.get("user")?.name,
    });
    return c.json(card, 200);
  });

  app.on("DELETE", "/v1/boards/:boardId/cards/:cardId", requireScope("artifacts:write"));
  app.openapi(deleteCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    await deps.boardService.deleteCard(c.get("workspaceId"), boardId, cardId);
    return c.body(null, 204);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/claim", requireScope("artifacts:write"));
  app.openapi(claimCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const card = await deps.boardService.claimCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      agentName: body.agentName,
      leaseSeconds: body.leaseSeconds,
    });
    return c.json(card, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/heartbeat", requireScope("artifacts:write"));
  app.openapi(heartbeatCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const card = await deps.boardService.heartbeatCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      agentName: body.agentName,
      leaseSeconds: body.leaseSeconds,
      progressNote: body.progressNote,
      agentStatus: body.agentStatus,
    });
    return c.json(card, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/release", requireScope("artifacts:write"));
  app.openapi(releaseCardRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const card = await deps.boardService.releaseCard({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      agentName: body?.agentName,
      requeue: body?.requeue,
      reason: body?.reason,
    });
    return c.json(card, 200);
  });

  app.on(
    "POST",
    "/v1/boards/:boardId/cards/:cardId/request-input",
    requireScope("artifacts:write"),
  );
  app.openapi(requestInputRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const card = await deps.boardService.requestInput({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      agentName: body.agentName,
      question: body.question,
      kind: body.kind,
      options: body.options,
    });
    return c.json(card, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/answer-input", requireScope("artifacts:write"));
  app.openapi(answerInputRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const actorType = resolveBoardActorType(c, "human");
    const card = await deps.boardService.answerInput({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      answer: body.answer,
      answeredBy: body.answeredBy ?? c.get("user")?.name,
      requeueColumn: body.requeueColumn,
      releaseClaim: body.releaseClaim,
      actorType,
    });
    return c.json(card, 200);
  });

  app.on(
    "POST",
    "/v1/boards/:boardId/cards/:cardId/submit-review",
    requireScope("artifacts:write"),
  );
  app.openapi(submitReviewRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const card = await deps.boardService.submitReview({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      agentName: body.agentName,
      summary: body.summary,
      linkedArtifactIds: body.linkedArtifactIds,
      externalLinks: body.externalLinks,
      workflowEvidence: body.workflowEvidence,
    });
    return c.json(card, 200);
  });

  app.on(
    "POST",
    "/v1/boards/:boardId/cards/:cardId/review-decision",
    requireScope("artifacts:write"),
  );
  app.openapi(reviewDecisionRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const actorType = resolveBoardActorType(c, "human");
    const card = await deps.boardService.reviewDecision({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      decision: body.decision,
      feedback: body.feedback,
      reviewerName: body.reviewerName ?? c.get("user")?.name,
      reviewerId: c.get("user")?.id ?? c.get("actorId"),
      actorType,
    });
    return c.json(card, 200);
  });

  app.on("GET", "/v1/boards/:boardId/cards/:cardId/approvals", requireScope("artifacts:read"));
  app.openapi(listCardApprovalsRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const approvals = await deps.boardService.listCardApprovals(
      c.get("workspaceId"),
      boardId,
      cardId,
    );
    return c.json({ approvals }, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/approvals", requireScope("artifacts:write"));
  app.openapi(grantCardApprovalRoute, async (c) => {
    assertCanManageHumanApprovals(c);
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const user = c.get("user");
    const approval = await deps.boardService.grantCardApproval({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      toLaneId: body.toLaneId,
      scope: body.scope,
      decision: body.decision,
      approverId: user?.id ?? c.get("actorId"),
      approverName: body.approverName ?? user?.name ?? user?.email ?? "human",
      commitSha: body.commitSha,
      evidence: body.evidence,
      note: body.note,
    });
    return c.json(approval, 201);
  });

  app.on(
    "POST",
    "/v1/boards/:boardId/cards/:cardId/approvals/:approvalId/revoke",
    requireScope("artifacts:write"),
  );
  app.openapi(revokeCardApprovalRoute, async (c) => {
    assertCanManageHumanApprovals(c);
    const { boardId, cardId, approvalId } = c.req.valid("param");
    const body = c.req.valid("json");
    const user = c.get("user");
    const approval = await deps.boardService.revokeCardApproval({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      approvalId,
      actorName: user?.name ?? user?.email ?? "human",
      reason: body?.reason,
    });
    return c.json(approval, 200);
  });

  app.on("POST", "/v1/boards/:boardId/cards/:cardId/comments", requireScope("artifacts:write"));
  app.openapi(addCardCommentRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const event = await deps.boardService.addComment({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      actorType: body.actorType,
      actorName: body.actorName,
      body: body.body,
    });
    return c.json(event, 201);
  });

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/boards/{boardId}/cards/{cardId}/attachments",
    tags: ["Boards"],
    summary: "Upload a private attachment to a board card",
    request: {
      params: boardCardParamSchema,
      body: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                file: { type: "string", format: "binary" },
                idempotencyKey: { type: "string", maxLength: 200 },
              },
              required: ["file"],
            },
          },
        },
      },
    },
    responses: {
      200: {
        description: "Idempotent attachment replay",
        content: { "application/json": { schema: boardCardAttachmentSchema } },
      },
      201: {
        description: "Attachment uploaded",
        content: { "application/json": { schema: boardCardAttachmentSchema } },
      },
      400: {
        description: "Validation error",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Board or card not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      409: {
        description: "Idempotency key conflict with different payload",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      413: {
        description: "Attachment size or card quota exceeded",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      415: {
        description: "Unsupported or spoofed attachment media type",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.post(
    "/v1/boards/:boardId/cards/:cardId/attachments",
    requireScope("artifacts:write"),
    async (c) => {
      const parsedParams = boardCardParamSchema.safeParse({
        boardId: c.req.param("boardId"),
        cardId: c.req.param("cardId"),
      });
      if (!parsedParams.success) {
        throw validationError("Invalid board or card identifier", {
          issues: parsedParams.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
            code: issue.code,
          })),
        });
      }

      const parsedUpload = await parseMultipartAttachmentUpload(
        c,
        deps.boardAttachmentService.getMaxAttachmentBytes(),
      );

      const user = c.get("user");
      const actorId = c.get("actorId");
      const createdBy = user?.name ?? actorId ?? "human";
      const actorType = user !== undefined || c.get("authMode") === "local" ? "human" : "agent";

      const result = await deps.boardAttachmentService.uploadAttachment({
        workspaceId: c.get("workspaceId"),
        boardId: parsedParams.data.boardId,
        cardId: parsedParams.data.cardId,
        createdBy,
        actorType,
        rawFilename: parsedUpload.rawFilename,
        declaredMimeType: parsedUpload.declaredMimeType,
        bytes: parsedUpload.bytes,
        clientIdempotencyKey: parsedUpload.clientIdempotencyKey,
      });

      if (result.replayed) {
        c.header("Idempotency-Replayed", "true");
        return c.json(result.attachment, 200);
      }

      return c.json(result.attachment, 201);
    },
  );

  app.on(
    "POST",
    "/v1/boards/:boardId/cards/:cardId/attachments/upload-ticket",
    requireScope("artifacts:write"),
  );
  app.openapi(mintAttachmentUploadTicketRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const body = c.req.valid("json");
    const workspaceId = c.get("workspaceId");

    await deps.boardAttachmentService.assertCardAccess(workspaceId, boardId, cardId);

    const maxAllowedBytes = deps.boardAttachmentService.getMaxAttachmentBytes();
    const effectiveMaxBytes = Math.min(body?.maxBytes ?? maxAllowedBytes, maxAllowedBytes);

    const user = c.get("user");
    const actorId = c.get("actorId") ?? user?.name ?? "human";

    const { ticket, expiresAt } = await mintAttachmentUploadTicket(
      {
        workspaceId,
        boardId,
        cardId,
        actorId,
        maxBytes: effectiveMaxBytes,
      },
      deps.config.jwtSecret,
      body?.ttlSeconds,
    );

    const apiOrigin = deps.config.apiOrigin.replace(/\/+$/, "");
    const uploadUrl = `${apiOrigin}/v1/boards/${encodeURIComponent(boardId)}/cards/${encodeURIComponent(cardId)}/attachments/upload?ticket=${encodeURIComponent(ticket)}`;

    c.header("Cache-Control", "no-store");
    return c.json(
      {
        ticket,
        uploadUrl,
        expiresAt,
        boardId,
        cardId,
        maxBytes: effectiveMaxBytes,
        allowedMimeTypes: [...BOARD_ATTACHMENT_MIME_TYPES],
      },
      201,
    );
  });

  app.openAPIRegistry.registerPath({
    method: "post",
    path: "/v1/boards/{boardId}/cards/{cardId}/attachments/upload",
    tags: ["Boards"],
    summary: "Upload a private board card attachment using a signed single-use upload ticket",
    request: {
      params: boardCardParamSchema,
      query: z.object({
        ticket: z.string().min(1).optional().openapi({
          description: "Signed single-use upload ticket (alternative to X-Upload-Ticket header)",
        }),
      }),
      body: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              properties: {
                file: { type: "string", format: "binary" },
                idempotencyKey: { type: "string", maxLength: 200 },
              },
              required: ["file"],
            },
          },
        },
      },
    },
    responses: {
      200: {
        description: "Idempotent attachment replay",
        content: {
          "application/json": {
            schema: z.object({ attachment: boardCardAttachmentSchema }),
          },
        },
      },
      201: {
        description: "Attachment uploaded",
        content: {
          "application/json": {
            schema: z.object({ attachment: boardCardAttachmentSchema }),
          },
        },
      },
      400: {
        description: "Validation error",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      401: {
        description: "Missing, invalid, expired, or already-used upload ticket",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      403: {
        description: "Upload ticket is not authorized for this board card",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Board or card not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      409: {
        description: "Idempotency key conflict with different payload",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      413: {
        description: "Attachment size or card quota exceeded",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      415: {
        description: "Unsupported or spoofed attachment media type",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.post("/v1/boards/:boardId/cards/:cardId/attachments/upload", async (c) => {
    const parsedParams = boardCardParamSchema.safeParse({
      boardId: c.req.param("boardId"),
      cardId: c.req.param("cardId"),
    });
    if (!parsedParams.success) {
      throw validationError("Invalid board or card identifier", {
        issues: parsedParams.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
          code: issue.code,
        })),
      });
    }

    const rawTicket = extractUploadTicket(c);
    if (rawTicket === null) {
      throw unauthorized("Upload ticket is required");
    }

    const payload = await verifyAttachmentUploadTicket(rawTicket, deps.config.jwtSecret);

    if (
      payload.boardId !== parsedParams.data.boardId ||
      payload.cardId !== parsedParams.data.cardId
    ) {
      throw forbidden("Upload ticket is not authorized for this board card");
    }

    if (uploadTicketReplayGuard.isConsumed(payload.jti)) {
      throw unauthorized("Upload ticket has already been used");
    }

    const effectiveMaxBytes = Math.min(
      payload.maxBytes,
      deps.boardAttachmentService.getMaxAttachmentBytes(),
    );
    const parsedUpload = await parseMultipartAttachmentUpload(c, effectiveMaxBytes);

    const result = await deps.boardAttachmentService.uploadAttachment({
      workspaceId: payload.workspaceId,
      boardId: parsedParams.data.boardId,
      cardId: parsedParams.data.cardId,
      createdBy: payload.actorId,
      actorType: "agent",
      rawFilename: parsedUpload.rawFilename,
      declaredMimeType: parsedUpload.declaredMimeType,
      bytes: parsedUpload.bytes,
      clientIdempotencyKey: parsedUpload.clientIdempotencyKey,
      maxBytes: effectiveMaxBytes,
    });

    const consumed = uploadTicketReplayGuard.consume(payload.jti, payload.exp);
    if (!consumed) {
      throw unauthorized("Upload ticket has already been used");
    }

    c.header("Cache-Control", "no-store");
    if (result.replayed) {
      c.header("Idempotency-Replayed", "true");
      return c.json({ attachment: result.attachment }, 200);
    }

    return c.json({ attachment: result.attachment }, 201);
  });

  app.on("GET", "/v1/boards/:boardId/cards/:cardId/attachments", requireScope("artifacts:read"));
  app.openapi(listCardAttachmentsRoute, async (c) => {
    const { boardId, cardId } = c.req.valid("param");
    const query = c.req.valid("query");
    const result = await deps.boardAttachmentService.listAttachments({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      limit: query.limit,
      offset: query.offset,
    });
    return c.json(result, 200);
  });

  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/v1/boards/{boardId}/cards/{cardId}/attachments/{attachmentId}/download",
    tags: ["Boards"],
    summary: "Download a private board card attachment with integrity verification",
    request: {
      params: boardCardAttachmentParamSchema,
    },
    responses: {
      200: {
        description: "Attachment binary bytes",
        content: {
          "application/octet-stream": {
            schema: { type: "string", format: "binary" },
          },
        },
      },
      404: {
        description: "Board, card, or attachment not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.get(
    "/v1/boards/:boardId/cards/:cardId/attachments/:attachmentId/download",
    requireScope("artifacts:read"),
    async (c) => {
      const parsedParams = boardCardAttachmentParamSchema.safeParse({
        boardId: c.req.param("boardId"),
        cardId: c.req.param("cardId"),
        attachmentId: c.req.param("attachmentId"),
      });
      if (!parsedParams.success) {
        throw validationError("Invalid board, card, or attachment identifier", {
          issues: parsedParams.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
            code: issue.code,
          })),
        });
      }

      const result = await deps.boardAttachmentService.downloadAttachment({
        workspaceId: c.get("workspaceId"),
        boardId: parsedParams.data.boardId,
        cardId: parsedParams.data.cardId,
        attachmentId: parsedParams.data.attachmentId,
      });

      const bodyBytes = new Uint8Array(result.bytes.byteLength);
      bodyBytes.set(result.bytes);

      return c.body(bodyBytes, 200, {
        "Content-Type": result.attachment.detectedMimeType,
        "Content-Disposition": buildContentDispositionHeader(result.attachment.filename),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      });
    },
  );

  app.on(
    "DELETE",
    "/v1/boards/:boardId/cards/:cardId/attachments/:attachmentId",
    requireScope("artifacts:write"),
  );
  app.openapi(deleteCardAttachmentRoute, async (c) => {
    const { boardId, cardId, attachmentId } = c.req.valid("param");
    const user = c.get("user");
    const actorId = c.get("actorId");
    const deletedBy = user?.name ?? actorId ?? "human";
    const actorType = user !== undefined || c.get("authMode") === "local" ? "human" : "agent";

    await deps.boardAttachmentService.deleteAttachment({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      attachmentId,
      deletedBy,
      actorType,
    });
    return c.body(null, 204);
  });
}
