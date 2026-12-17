import {
  addCardCommentSchema,
  answerInputSchema,
  apiErrorSchema,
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
  claimCardRequestSchema,
  claimNextCardResponseSchema,
  createBoardCardRequestSchema,
  createBoardRequestSchema,
  folderIdSchema,
  heartbeatCardRequestSchema,
  listBoardsResponseSchema,
  listDeletedLanesResponseSchema,
  releaseCardRequestSchema,
  requestInputSchema,
  restoreBoardLaneRequestSchema,
  restoreBoardLaneResponseSchema,
  reviewDecisionSchema,
  softDeleteBoardLaneRequestSchema,
  softDeleteBoardLaneResponseSchema,
  submitReviewSchema,
  syncBoardFromSpecRequestSchema,
  syncBoardFromSpecResponseSchema,
  updateBoardCardRequestSchema,
  updateBoardRequestSchema,
} from "@arti/shared";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { type ApiEnv, requireScope } from "../middleware/auth.js";
import type { BoardService } from "../services/board-service.js";

export interface BoardRouteDeps {
  readonly boardService: BoardService;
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

export function registerBoardRoutes(app: OpenAPIHono<ApiEnv>, deps: BoardRouteDeps): void {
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
    });
    return c.json(board, 201);
  });

  // Register static /v1/boards/inbox BEFORE /v1/boards/:boardId
  app.on("GET", "/v1/boards/inbox", requireScope("artifacts:read"));
  app.openapi(getBoardInboxRoute, async (c) => {
    const inbox = await deps.boardService.getInbox(c.get("workspaceId"));
    return c.json(inbox, 200);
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
      actorType: body.actorType,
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
      actorType: body.actorType,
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
    const card = await deps.boardService.answerInput({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      answer: body.answer,
      answeredBy: body.answeredBy ?? c.get("user")?.name,
      requeueColumn: body.requeueColumn,
      releaseClaim: body.releaseClaim,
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
    const card = await deps.boardService.reviewDecision({
      workspaceId: c.get("workspaceId"),
      boardId,
      cardId,
      decision: body.decision,
      feedback: body.feedback,
      reviewerName: body.reviewerName ?? c.get("user")?.name,
    });
    return c.json(card, 200);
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
}
