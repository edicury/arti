import {
  type ArtiDb,
  artifacts,
  type BoardCardApprovalRow,
  type BoardCardEventRow,
  type BoardCardRow,
  type BoardRow,
  boardCardApprovals,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
  folders,
} from "@arti/db";
import {
  type ApprovalDecision,
  type ApprovalScope,
  type Board,
  type BoardCard,
  type BoardCardApproval,
  type BoardCardDetailResponse,
  type BoardCardEvent,
  type BoardColumn,
  type BoardColumnCounts,
  type BoardDetailResponse,
  type BoardInboxResponse,
  type BoardLaneGroupBy,
  type BoardSummary,
  type BoardWorkflowConfig,
  type CardActorType,
  type CardAgentStatus,
  type CardEventKind,
  type CardExternalLink,
  type CardInputKind,
  type CardInputRequest,
  type CardPriority,
  type CardWorkflowEvidence,
  type ClaimNextCardResponse,
  computeAvailableTransitions,
  createBoardCardApprovalId,
  createBoardCardEventId,
  createBoardCardId,
  createBoardId,
  type DeletedLaneSummary,
  evaluateTransitionPolicy,
  getWorkflowClaimableLaneIds,
  getWorkflowInputRequiredLaneIds,
  getWorkflowLane,
  getWorkflowPreset,
  getWorkflowTerminalLaneIds,
  type ListDeletedLanesResponse,
  type RestoreBoardLaneResponse,
  resolveBoardWorkflow,
  type SoftDeleteBoardLaneResponse,
  type SyncBoardFromSpecResponse,
  type Visibility,
  validateBoardWorkflowConfig,
  type WorkflowPresetId,
} from "@arti/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { AppError, badRequest, conflict, forbidden, notFound, validationError } from "../errors.js";
import type { VersionService } from "./version-service.js";

const DEFAULT_LEASE_SECONDS = 900;

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

function emptyColumnCounts(workflow?: BoardWorkflowConfig | null): BoardColumnCounts {
  const resolved = resolveBoardWorkflow(workflow);
  const counts: BoardColumnCounts = {};
  for (const lane of resolved.lanes) {
    counts[lane.id] = 0;
  }
  return counts;
}

export function mapBoardRow(row: BoardRow): Board {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    ownerId: row.ownerId ?? null,
    folderId: row.folderId ?? null,
    title: row.title,
    description: row.description ?? null,
    specArtifactId: row.specArtifactId ?? null,
    visibility: row.visibility,
    slug: row.slug ?? null,
    workflow: resolveBoardWorkflow(row.workflowConfig),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export function mapBoardCardRow(row: BoardCardRow, attachmentCount = 0): BoardCard {
  return {
    id: row.id,
    boardId: row.boardId,
    column: row.column,
    position: row.position,
    title: row.title,
    description: row.description ?? null,
    priority: row.priority,
    tags: row.tags ?? [],
    claimedBy: row.claimedBy ?? null,
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    leaseExpiresAt: row.leaseExpiresAt ? row.leaseExpiresAt.toISOString() : null,
    agentStatus: row.agentStatus,
    progressNote: row.progressNote ?? null,
    inputRequest: row.inputRequest ?? null,
    linkedArtifactIds: row.linkedArtifactIds ?? [],
    externalLinks: row.externalLinks ?? [],
    specPhaseId: row.specPhaseId ?? null,
    blocked: row.blocked ?? false,
    blockedReason: row.blockedReason ?? null,
    blockedByCardIds: row.blockedByCardIds ?? [],
    attachmentCount,
    revision: row.revision ?? 1,
    workflowEvidence: row.workflowEvidence ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export function mapBoardCardApprovalRow(row: BoardCardApprovalRow): BoardCardApproval {
  return {
    id: row.id,
    boardId: row.boardId,
    cardId: row.cardId,
    fromLaneId: row.fromLaneId,
    toLaneId: row.toLaneId,
    scope: row.scope,
    decision: row.decision,
    approverType: row.approverType,
    approverId: row.approverId ?? null,
    approverName: row.approverName,
    cardRevision: row.cardRevision,
    commitSha: row.commitSha ?? null,
    evidence: row.evidence ?? null,
    stale: row.stale,
    staleReason: row.staleReason ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

const UNCATEGORIZED_LANE_ID = "__uncategorized__";
const UNASSIGNED_LANE_ID = "__unassigned__";

export function cardMatchesLane(
  card: Pick<BoardCardRow, "tags" | "priority" | "claimedBy">,
  groupBy: BoardLaneGroupBy,
  laneId: string,
): boolean {
  switch (groupBy) {
    case "topic": {
      const primaryTag = card.tags?.[0]?.trim().toLowerCase() ?? "";
      if (laneId === UNCATEGORIZED_LANE_ID) {
        return primaryTag.length === 0;
      }
      return primaryTag === laneId.trim().toLowerCase();
    }
    case "priority": {
      return card.priority === laneId;
    }
    case "agent": {
      if (laneId === UNASSIGNED_LANE_ID) {
        return !card.claimedBy;
      }
      return card.claimedBy === laneId;
    }
  }
}

function getCardLaneKeyAndLabel(
  card: Pick<BoardCardRow, "tags" | "priority" | "claimedBy">,
  groupBy: BoardLaneGroupBy,
): { laneId: string; label: string } {
  switch (groupBy) {
    case "topic": {
      const rawTag = card.tags?.[0]?.trim() ?? "";
      const normalized = rawTag.toLowerCase();
      if (normalized.length === 0) {
        return { laneId: UNCATEGORIZED_LANE_ID, label: "Uncategorized" };
      }
      return { laneId: normalized, label: rawTag };
    }
    case "priority": {
      return { laneId: card.priority, label: card.priority.toUpperCase() };
    }
    case "agent": {
      if (!card.claimedBy) {
        return { laneId: UNASSIGNED_LANE_ID, label: "Unassigned" };
      }
      return { laneId: card.claimedBy, label: card.claimedBy };
    }
  }
}

export function mapBoardCardEventRow(row: BoardCardEventRow): BoardCardEvent {
  return {
    id: row.id,
    cardId: row.cardId,
    actorType: row.actorType,
    actorName: row.actorName,
    kind: row.kind,
    body: row.body ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mergeUniqueStrings(existing: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set(existing);
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item)) {
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

function normalizeBlockedByCardIds(cardIds: readonly string[], selfCardId: string): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const id of cardIds) {
    if (id !== selfCardId && !seen.has(id)) {
      seen.add(id);
      normalized.push(id);
    }
  }
  return normalized;
}

function mergeExternalLinks(
  existing: readonly CardExternalLink[],
  incoming: readonly CardExternalLink[],
): CardExternalLink[] {
  const byUrl = new Map<string, CardExternalLink>();
  for (const link of existing) {
    byUrl.set(link.url, link);
  }
  for (const link of incoming) {
    if (!byUrl.has(link.url)) {
      byUrl.set(link.url, link);
    }
  }
  return [...byUrl.values()];
}

function mapSpecPhaseStatusToColumn(status: unknown, workflow: BoardWorkflowConfig): BoardColumn {
  if (typeof status !== "string") {
    return workflow.defaults.intakeLaneId;
  }
  switch (status.toLowerCase()) {
    case "planned":
    case "todo":
      return workflow.defaults.intakeLaneId;
    case "in_progress":
    case "in-progress":
      return workflow.defaults.activeLaneId;
    case "in_review":
    case "in-review":
      return workflow.defaults.reviewLaneId ?? workflow.defaults.activeLaneId;
    case "done":
      return workflow.defaults.terminalLaneIds[0] ?? workflow.defaults.approveTargetLaneId;
    case "blocked":
      return workflow.defaults.inputRequiredLaneId ?? workflow.defaults.queueLaneId;
    default:
      return workflow.defaults.intakeLaneId;
  }
}

function mergeWorkflowEvidence(
  existing: CardWorkflowEvidence | null,
  incoming: CardWorkflowEvidence | null | undefined,
): CardWorkflowEvidence | null {
  if (incoming === undefined) {
    return existing;
  }
  if (incoming === null) {
    return null;
  }
  return {
    ...(existing ?? {}),
    ...incoming,
  };
}

interface RawSpecPhase {
  id?: unknown;
  title?: unknown;
  status?: unknown;
  summary?: unknown;
  description?: unknown;
  ticket?: unknown;
  ticketUrl?: unknown;
  prUrl?: unknown;
  links?: unknown;
}

export interface BoardServiceDeps {
  readonly db: ArtiDb;
  readonly versionService: VersionService;
}

export interface CreateBoardParams {
  readonly workspaceId: string;
  readonly actorId: string | null;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly folderId?: string | null | undefined;
  readonly specArtifactId?: string | null | undefined;
  readonly visibility?: Visibility | undefined;
  readonly slug?: string | undefined;
  readonly workflowPresetId?: WorkflowPresetId | undefined;
  readonly workflow?: BoardWorkflowConfig | undefined;
}

export interface UpdateBoardWorkflowParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly actorId: string | null;
  readonly actorName?: string | undefined;
  readonly enforceOwnerMatch?: boolean | undefined;
  readonly workflow: BoardWorkflowConfig;
  readonly laneRemapping?: Readonly<Record<string, string>> | undefined;
}

export interface GrantCardApprovalParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly toLaneId: string;
  readonly scope: ApprovalScope;
  readonly decision: Extract<ApprovalDecision, "approved" | "rejected">;
  readonly approverId: string | null;
  readonly approverName: string;
  readonly commitSha?: string | null | undefined;
  readonly evidence?: CardWorkflowEvidence | null | undefined;
  readonly note?: string | undefined;
}

export interface RevokeCardApprovalParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly approvalId: string;
  readonly actorName: string;
  readonly reason?: string | undefined;
}

export interface UpdateBoardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly title?: string | undefined;
  readonly description?: string | null | undefined;
  readonly folderId?: string | null | undefined;
  readonly specArtifactId?: string | null | undefined;
  readonly visibility?: Visibility | undefined;
  readonly slug?: string | null | undefined;
}

export interface GetBoardDetailParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly column?: BoardColumn | undefined;
  readonly claimedBy?: string | undefined;
  readonly needsInputOnly?: boolean | undefined;
}

export interface CreateBoardCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly column?: BoardColumn | undefined;
  readonly priority?: CardPriority | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly linkedArtifactIds?: readonly string[] | undefined;
  readonly externalLinks?: readonly CardExternalLink[] | undefined;
  readonly specPhaseId?: string | null | undefined;
  readonly blocked?: boolean | undefined;
  readonly blockedReason?: string | null | undefined;
  readonly blockedByCardIds?: readonly string[] | undefined;
  readonly workflowEvidence?: CardWorkflowEvidence | null | undefined;
  readonly actorType?: CardActorType | undefined;
  readonly actorName?: string | undefined;
}

export interface UpdateBoardCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly title?: string | undefined;
  readonly description?: string | null | undefined;
  readonly column?: BoardColumn | undefined;
  readonly position?: number | undefined;
  readonly priority?: CardPriority | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly linkedArtifactIds?: readonly string[] | undefined;
  readonly externalLinks?: readonly CardExternalLink[] | undefined;
  readonly progressNote?: string | null | undefined;
  readonly agentStatus?: CardAgentStatus | undefined;
  readonly blocked?: boolean | undefined;
  readonly blockedReason?: string | null | undefined;
  readonly blockedByCardIds?: readonly string[] | undefined;
  readonly workflowEvidence?: CardWorkflowEvidence | null | undefined;
  readonly actorType?: CardActorType | undefined;
  readonly actorName?: string | undefined;
}

export interface ClaimCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName: string;
  readonly leaseSeconds?: number | undefined;
}

export interface ClaimNextCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly agentName: string;
  readonly leaseSeconds?: number | undefined;
}

export interface HeartbeatCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName: string;
  readonly leaseSeconds?: number | undefined;
  readonly progressNote?: string | null | undefined;
  readonly agentStatus?: CardAgentStatus | undefined;
}

export interface ReleaseCardParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName?: string | undefined;
  readonly requeue?: boolean | undefined;
  readonly reason?: string | undefined;
}

export interface RequestInputParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName?: string | undefined;
  readonly question: string;
  readonly kind: CardInputKind;
  readonly options?: readonly string[] | undefined;
}

export interface AnswerInputParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly answer: string;
  readonly answeredBy?: string | undefined;
  readonly requeueColumn?: BoardColumn | undefined;
  readonly releaseClaim?: boolean | undefined;
  readonly actorType?: CardActorType | undefined;
}

export interface SubmitReviewParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName?: string | undefined;
  readonly summary: string;
  readonly linkedArtifactIds?: readonly string[] | undefined;
  readonly externalLinks?: readonly CardExternalLink[] | undefined;
  readonly workflowEvidence?: CardWorkflowEvidence | null | undefined;
}

export interface ReviewDecisionParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly decision: "approve" | "request_changes";
  readonly feedback?: string | undefined;
  readonly reviewerName?: string | undefined;
  readonly reviewerId?: string | null | undefined;
  readonly actorType?: CardActorType | undefined;
}

export interface AddCardCommentParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly actorType: CardActorType;
  readonly actorName: string;
  readonly body: string;
}

export interface SyncBoardFromSpecParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly specArtifactId?: string | undefined;
}

export interface SoftDeleteBoardLaneParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly groupBy: BoardLaneGroupBy;
  readonly laneId: string;
}

export interface RestoreBoardLaneParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly groupBy: BoardLaneGroupBy;
  readonly laneId: string;
}

export interface ListDeletedLanesParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly groupBy?: BoardLaneGroupBy | undefined;
}

export class BoardService {
  private readonly db: ArtiDb;
  private readonly versionService: VersionService;

  constructor(deps: BoardServiceDeps) {
    this.db = deps.db;
    this.versionService = deps.versionService;
  }

  private async getActiveBoardRow(workspaceId: string, boardId: string): Promise<BoardRow> {
    const rows = await this.db
      .select()
      .from(boards)
      .where(
        and(eq(boards.id, boardId), eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      throw notFound(`Board "${boardId}" not found`);
    }
    return row;
  }

  private async getBoardCardRow(
    workspaceId: string,
    boardId: string,
    cardId: string,
  ): Promise<BoardCardRow> {
    await this.getActiveBoardRow(workspaceId, boardId);

    const rows = await this.db
      .select()
      .from(boardCards)
      .where(
        and(
          eq(boardCards.id, cardId),
          eq(boardCards.boardId, boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      throw notFound(`Card "${cardId}" not found on board "${boardId}"`);
    }
    return row;
  }

  private async assertFolderExists(workspaceId: string, folderId: string): Promise<void> {
    const rows = await this.db
      .select({ id: folders.id })
      .from(folders)
      .where(and(eq(folders.id, folderId), eq(folders.workspaceId, workspaceId)))
      .limit(1);

    if (rows[0] === undefined) {
      throw notFound(`Folder "${folderId}" not found`);
    }
  }

  private async assertArtifactExists(workspaceId: string, artifactId: string): Promise<void> {
    const rows = await this.db
      .select({ id: artifacts.id })
      .from(artifacts)
      .where(
        and(
          eq(artifacts.id, artifactId),
          eq(artifacts.workspaceId, workspaceId),
          isNull(artifacts.deletedAt),
        ),
      )
      .limit(1);

    if (rows[0] === undefined) {
      throw notFound(`Artifact "${artifactId}" not found`);
    }
  }

  private async assertSlugAvailable(slug: string, excludeBoardId?: string): Promise<void> {
    const condition =
      excludeBoardId !== undefined
        ? and(eq(boards.slug, slug), ne(boards.id, excludeBoardId))
        : eq(boards.slug, slug);

    const rows = await this.db.select({ id: boards.id }).from(boards).where(condition).limit(1);

    if (rows[0] !== undefined) {
      throw conflict("Board slug is already in use", { slug });
    }
  }

  private async getNextColumnPosition(boardId: string, column: BoardColumn): Promise<number> {
    const rows = await this.db
      .select({
        maxPos: sql<number>`coalesce(max(${boardCards.position}), -1)::int`,
      })
      .from(boardCards)
      .where(
        and(
          eq(boardCards.boardId, boardId),
          eq(boardCards.column, column),
          isNull(boardCards.deletedAt),
        ),
      );

    return Number(rows[0]?.maxPos ?? -1) + 1;
  }

  private async touchBoard(boardId: string, now: Date): Promise<void> {
    await this.db.update(boards).set({ updatedAt: now }).where(eq(boards.id, boardId));
  }

  private async logCardEvent(params: {
    cardId: string;
    actorType: CardActorType;
    actorName: string;
    kind: CardEventKind;
    body: string | null;
    createdAt?: Date;
  }): Promise<BoardCardEvent> {
    const id = createBoardCardEventId();
    const createdAt = params.createdAt ?? new Date();
    const [row] = await this.db
      .insert(boardCardEvents)
      .values({
        id,
        cardId: params.cardId,
        actorType: params.actorType,
        actorName: params.actorName,
        kind: params.kind,
        body: params.body,
        createdAt,
      })
      .returning();

    if (row === undefined) {
      throw new Error("Failed to insert board card event");
    }
    return mapBoardCardEventRow(row);
  }

  private async getCardCountsByBoardIds(
    boardRows: readonly Pick<BoardRow, "id" | "workflowConfig">[],
  ): Promise<Map<string, BoardColumnCounts>> {
    const map = new Map<string, BoardColumnCounts>();
    if (boardRows.length === 0) {
      return map;
    }

    const boardIds: string[] = [];
    for (const row of boardRows) {
      boardIds.push(row.id);
      map.set(row.id, emptyColumnCounts(row.workflowConfig));
    }

    const rows = await this.db
      .select({
        boardId: boardCards.boardId,
        column: boardCards.column,
        count: sql<number>`count(*)::int`,
      })
      .from(boardCards)
      .where(and(inArray(boardCards.boardId, boardIds), isNull(boardCards.deletedAt)))
      .groupBy(boardCards.boardId, boardCards.column);

    for (const row of rows) {
      const counts = map.get(row.boardId) ?? {};
      counts[row.column] = Number(row.count);
      map.set(row.boardId, counts);
    }

    return map;
  }

  private async getCardApprovals(cardId: string): Promise<BoardCardApproval[]> {
    const rows = await this.db
      .select()
      .from(boardCardApprovals)
      .where(eq(boardCardApprovals.cardId, cardId))
      .orderBy(desc(boardCardApprovals.createdAt), desc(boardCardApprovals.id));
    return rows.map(mapBoardCardApprovalRow);
  }

  private async getUnresolvedBlockerIds(
    boardId: string,
    blockedByCardIds: readonly string[],
    workflow: BoardWorkflowConfig,
  ): Promise<string[]> {
    if (blockedByCardIds.length === 0) {
      return [];
    }
    const terminalLaneIds = getWorkflowTerminalLaneIds(workflow);
    const blockerRows = await this.db
      .select({ id: boardCards.id, column: boardCards.column })
      .from(boardCards)
      .where(
        and(
          eq(boardCards.boardId, boardId),
          inArray(boardCards.id, [...blockedByCardIds]),
          isNull(boardCards.deletedAt),
        ),
      );
    const unresolved: string[] = [];
    for (const row of blockerRows) {
      if (!terminalLaneIds.has(row.column)) {
        unresolved.push(row.id);
      }
    }
    return unresolved;
  }

  private async invalidateActiveCardApprovals(params: {
    cardId: string;
    actorType: CardActorType;
    actorName: string;
    reason: string;
    now: Date;
  }): Promise<number> {
    const invalidated = await this.db
      .update(boardCardApprovals)
      .set({
        stale: true,
        staleReason: params.reason,
      })
      .where(
        and(
          eq(boardCardApprovals.cardId, params.cardId),
          eq(boardCardApprovals.decision, "approved"),
          eq(boardCardApprovals.stale, false),
        ),
      )
      .returning({ id: boardCardApprovals.id });

    if (invalidated.length > 0) {
      await this.logCardEvent({
        cardId: params.cardId,
        actorType: params.actorType,
        actorName: params.actorName,
        kind: "approval_invalidated",
        body: `Invalidated ${invalidated.length} prior approval(s): ${params.reason}`,
        createdAt: params.now,
      });
    }

    return invalidated.length;
  }

  private throwTransitionDenied(
    fromLaneId: string,
    toLaneId: string,
    evalResult: ReturnType<typeof evaluateTransitionPolicy>,
    workflow: BoardWorkflowConfig,
  ): never {
    const allowedTransitions = workflow.transitions
      .filter((rule) => rule.from === fromLaneId)
      .map((rule) => ({
        to: rule.to,
        actorPolicy: rule.actorPolicy,
        requiresApproval: rule.requiresApproval,
        requiredChecks: rule.requiredChecks,
      }));
    const message =
      evalResult.reasons[0] ??
      `Transition from "${fromLaneId}" to "${toLaneId}" is not permitted by board workflow policy`;
    const isPolicyAuthDenial = evalResult.reasons.some(
      (r) =>
        r.includes("human_only") ||
        r.includes("human approval") ||
        r.includes("Human approval") ||
        r.includes("not authorized") ||
        r.includes("disabled by board workflow policy"),
    );
    const details = {
      fromLaneId,
      toLaneId,
      approvalStatus: evalResult.approvalStatus,
      reasons: evalResult.reasons,
      allowedTransitions,
    };
    if (isPolicyAuthDenial) {
      throw forbidden(message, details);
    }
    throw validationError(message, details);
  }

  private computeNeedsInputCount(
    cardCounts: BoardColumnCounts,
    workflow: BoardWorkflowConfig,
  ): number {
    const inputLanes = getWorkflowInputRequiredLaneIds(workflow);
    let total = 0;
    for (const laneId of inputLanes) {
      total += cardCounts[laneId] ?? 0;
    }
    return total;
  }

  private async getAttachmentCountsByCardIds(
    cardIds: readonly string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (cardIds.length === 0) {
      return map;
    }

    const rows = await this.db
      .select({
        cardId: boardCardAttachments.cardId,
        count: sql<number>`count(*)::int`,
      })
      .from(boardCardAttachments)
      .where(
        and(
          inArray(boardCardAttachments.cardId, [...cardIds]),
          isNull(boardCardAttachments.deletedAt),
        ),
      )
      .groupBy(boardCardAttachments.cardId);

    for (const row of rows) {
      map.set(row.cardId, Number(row.count));
    }

    return map;
  }

  private async getCardAttachmentCount(cardId: string): Promise<number> {
    const counts = await this.getAttachmentCountsByCardIds([cardId]);
    return counts.get(cardId) ?? 0;
  }

  private async toBoardSummary(row: BoardRow): Promise<BoardSummary> {
    const workflow = resolveBoardWorkflow(row.workflowConfig);
    const countsMap = await this.getCardCountsByBoardIds([row]);
    const cardCounts = countsMap.get(row.id) ?? emptyColumnCounts(workflow);
    return {
      ...mapBoardRow(row),
      cardCounts,
      needsInputCount: this.computeNeedsInputCount(cardCounts, workflow),
    };
  }

  async listBoards(workspaceId: string, folderId?: string): Promise<BoardSummary[]> {
    const conditions = [eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)];
    if (folderId !== undefined) {
      conditions.push(eq(boards.folderId, folderId));
    }

    const rows = await this.db
      .select()
      .from(boards)
      .where(and(...conditions))
      .orderBy(desc(boards.updatedAt));

    const countsMap = await this.getCardCountsByBoardIds(rows);

    return rows.map((row) => {
      const workflow = resolveBoardWorkflow(row.workflowConfig);
      const cardCounts = countsMap.get(row.id) ?? emptyColumnCounts(workflow);
      return {
        ...mapBoardRow(row),
        cardCounts,
        needsInputCount: this.computeNeedsInputCount(cardCounts, workflow),
      };
    });
  }

  async createBoard(params: CreateBoardParams): Promise<BoardSummary> {
    const {
      workspaceId,
      actorId,
      title,
      description = null,
      folderId = null,
      specArtifactId = null,
      visibility = "private",
      slug,
      workflowPresetId,
      workflow,
    } = params;

    if (folderId !== null) {
      await this.assertFolderExists(workspaceId, folderId);
    }
    if (specArtifactId !== null) {
      await this.assertArtifactExists(workspaceId, specArtifactId);
    }
    if (slug !== undefined) {
      await this.assertSlugAvailable(slug);
    }

    let workflowConfigToStore: BoardWorkflowConfig | null = null;
    if (workflow !== undefined) {
      const validation = validateBoardWorkflowConfig(workflow);
      if (!validation.valid) {
        throw validationError(`Invalid board workflow configuration: ${validation.errors[0]}`, {
          errors: validation.errors,
          warnings: validation.warnings,
        });
      }
      workflowConfigToStore = workflow;
    } else if (workflowPresetId !== undefined && workflowPresetId !== "default") {
      workflowConfigToStore = getWorkflowPreset(workflowPresetId);
    }

    const id = createBoardId();
    const now = new Date();

    let createdRow: BoardRow | undefined;
    try {
      const [row] = await this.db
        .insert(boards)
        .values({
          id,
          workspaceId,
          ownerId: actorId,
          folderId,
          title,
          description,
          specArtifactId,
          visibility,
          slug: slug ?? null,
          workflowConfig: workflowConfigToStore,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      createdRow = row;
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict("Board slug is already in use", { slug });
      }
      throw err;
    }

    if (createdRow === undefined) {
      throw new Error("Failed to create board");
    }

    if (specArtifactId !== null) {
      try {
        await this.syncBoardFromSpec({
          workspaceId,
          boardId: createdRow.id,
          specArtifactId,
        });
      } catch (err) {
        if (!(err instanceof AppError && err.code === "NOT_FOUND")) {
          throw err;
        }
      }
    }

    const latestRow = await this.getActiveBoardRow(workspaceId, createdRow.id);
    return this.toBoardSummary(latestRow);
  }

  async getBoardWorkflow(
    workspaceId: string,
    boardId: string,
  ): Promise<{ boardId: string; workflow: BoardWorkflowConfig }> {
    const row = await this.getActiveBoardRow(workspaceId, boardId);
    return {
      boardId: row.id,
      workflow: resolveBoardWorkflow(row.workflowConfig),
    };
  }

  async updateBoardWorkflow(params: UpdateBoardWorkflowParams): Promise<BoardSummary> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);

    if (
      params.enforceOwnerMatch === true &&
      boardRow.ownerId !== null &&
      params.actorId !== null &&
      boardRow.ownerId !== params.actorId
    ) {
      throw forbidden("Only the board owner can modify this board's workflow configuration", {
        boardId: boardRow.id,
      });
    }

    const validation = validateBoardWorkflowConfig(params.workflow);
    if (!validation.valid) {
      throw validationError(`Invalid workflow configuration: ${validation.errors[0]}`, {
        errors: validation.errors,
        warnings: validation.warnings,
      });
    }

    const newLaneIds = new Set(params.workflow.lanes.map((lane) => lane.id));
    const activeCards = await this.db
      .select({ id: boardCards.id, column: boardCards.column })
      .from(boardCards)
      .where(and(eq(boardCards.boardId, boardRow.id), isNull(boardCards.deletedAt)));

    const occupiedRemovedCounts = new Map<string, number>();
    for (const card of activeCards) {
      if (!newLaneIds.has(card.column)) {
        occupiedRemovedCounts.set(card.column, (occupiedRemovedCounts.get(card.column) ?? 0) + 1);
      }
    }

    const remapping = params.laneRemapping ?? {};
    const unmappedRemoved: Array<{ laneId: string; cardCount: number }> = [];
    for (const [removedLaneId, cardCount] of occupiedRemovedCounts.entries()) {
      const destLaneId = remapping[removedLaneId];
      if (destLaneId === undefined || !newLaneIds.has(destLaneId)) {
        unmappedRemoved.push({ laneId: removedLaneId, cardCount });
      }
    }

    if (unmappedRemoved.length > 0) {
      const summaryText = unmappedRemoved
        .map((entry) => `"${entry.laneId}" (${entry.cardCount} card(s))`)
        .join(", ");
      throw validationError(
        `Cannot remove occupied lane(s) without choosing a valid destination lane: ${summaryText}`,
        {
          code: "OCCUPIED_LANE_REMOVAL",
          occupiedRemovedLanes: unmappedRemoved,
        },
      );
    }

    const now = new Date();
    const actorName = params.actorName ?? "owner";

    await this.db.transaction(async (tx) => {
      for (const [removedLaneId] of occupiedRemovedCounts.entries()) {
        const destLaneId = remapping[removedLaneId];
        if (destLaneId === undefined) continue;

        const cardsToMove = activeCards.filter((card) => card.column === removedLaneId);
        if (cardsToMove.length === 0) continue;

        const cardIds = cardsToMove.map((c) => c.id);
        await tx
          .update(boardCards)
          .set({
            column: destLaneId,
            updatedAt: now,
          })
          .where(
            and(
              eq(boardCards.boardId, boardRow.id),
              inArray(boardCards.id, cardIds),
              isNull(boardCards.deletedAt),
            ),
          );

        await tx.insert(boardCardEvents).values(
          cardIds.map((cardId) => ({
            id: createBoardCardEventId(),
            cardId,
            actorType: "human" as const,
            actorName,
            kind: "workflow_updated" as const,
            body: `Migrated from removed lane "${removedLaneId}" to "${destLaneId}"`,
            createdAt: now,
          })),
        );
      }

      await tx
        .update(boards)
        .set({
          workflowConfig: params.workflow,
          updatedAt: now,
        })
        .where(and(eq(boards.id, boardRow.id), eq(boards.workspaceId, params.workspaceId)));
    });

    const latestRow = await this.getActiveBoardRow(params.workspaceId, boardRow.id);
    return this.toBoardSummary(latestRow);
  }

  async getInbox(workspaceId: string): Promise<BoardInboxResponse> {
    const activeBoards = await this.db
      .select({
        id: boards.id,
        title: boards.title,
        workflowConfig: boards.workflowConfig,
      })
      .from(boards)
      .where(and(eq(boards.workspaceId, workspaceId), isNull(boards.deletedAt)));

    if (activeBoards.length === 0) {
      return { items: [], totalNeedsInput: 0 };
    }

    const inputLanesByBoardId = new Map<string, Set<string>>();
    const boardTitleById = new Map<string, string>();
    const allInputLaneIds = new Set<string>();
    for (const b of activeBoards) {
      boardTitleById.set(b.id, b.title);
      const laneIds = getWorkflowInputRequiredLaneIds(resolveBoardWorkflow(b.workflowConfig));
      inputLanesByBoardId.set(b.id, new Set(laneIds));
      for (const laneId of laneIds) {
        allInputLaneIds.add(laneId);
      }
    }

    if (allInputLaneIds.size === 0) {
      return { items: [], totalNeedsInput: 0 };
    }

    const candidateRows = await this.db
      .select()
      .from(boardCards)
      .where(
        and(
          inArray(
            boardCards.boardId,
            activeBoards.map((b) => b.id),
          ),
          inArray(boardCards.column, [...allInputLaneIds]),
          isNull(boardCards.deletedAt),
        ),
      )
      .orderBy(desc(boardCards.updatedAt));

    const matchedRows = candidateRows.filter((card) =>
      inputLanesByBoardId.get(card.boardId)?.has(card.column),
    );

    const attachmentCounts = await this.getAttachmentCountsByCardIds(
      matchedRows.map((card) => card.id),
    );

    const items = matchedRows.map((card) => ({
      boardId: card.boardId,
      boardTitle: boardTitleById.get(card.boardId) ?? "",
      card: mapBoardCardRow(card, attachmentCounts.get(card.id) ?? 0),
    }));

    return {
      items,
      totalNeedsInput: items.length,
    };
  }

  async getBoardDetail(params: GetBoardDetailParams): Promise<BoardDetailResponse> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);

    const cardConditions = [eq(boardCards.boardId, params.boardId), isNull(boardCards.deletedAt)];
    if (params.needsInputOnly === true) {
      const inputLaneIds = getWorkflowInputRequiredLaneIds(workflow);
      if (inputLaneIds.length > 0) {
        cardConditions.push(inArray(boardCards.column, inputLaneIds));
      } else {
        cardConditions.push(eq(boardCards.column, "__no_input_lane__"));
      }
    } else if (params.column !== undefined) {
      cardConditions.push(eq(boardCards.column, params.column));
    }
    if (params.claimedBy !== undefined) {
      cardConditions.push(eq(boardCards.claimedBy, params.claimedBy));
    }

    const [summary, cardRows] = await Promise.all([
      this.toBoardSummary(boardRow),
      this.db
        .select()
        .from(boardCards)
        .where(and(...cardConditions))
        .orderBy(asc(boardCards.position), asc(boardCards.createdAt)),
    ]);

    const attachmentCounts = await this.getAttachmentCountsByCardIds(cardRows.map((row) => row.id));

    return {
      board: summary,
      cards: cardRows.map((row) => mapBoardCardRow(row, attachmentCounts.get(row.id) ?? 0)),
    };
  }

  async updateBoard(params: UpdateBoardParams): Promise<BoardSummary> {
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    if (params.folderId !== undefined && params.folderId !== null) {
      await this.assertFolderExists(params.workspaceId, params.folderId);
    }
    if (params.specArtifactId !== undefined && params.specArtifactId !== null) {
      await this.assertArtifactExists(params.workspaceId, params.specArtifactId);
    }
    if (params.slug !== undefined && params.slug !== null) {
      await this.assertSlugAvailable(params.slug, params.boardId);
    }

    const now = new Date();
    const updates: Partial<typeof boards.$inferInsert> = {
      updatedAt: now,
    };
    if (params.title !== undefined) updates.title = params.title;
    if (params.description !== undefined) updates.description = params.description;
    if (params.folderId !== undefined) updates.folderId = params.folderId;
    if (params.specArtifactId !== undefined) updates.specArtifactId = params.specArtifactId;
    if (params.visibility !== undefined) updates.visibility = params.visibility;
    if (params.slug !== undefined) updates.slug = params.slug;

    try {
      const [updated] = await this.db
        .update(boards)
        .set(updates)
        .where(and(eq(boards.id, params.boardId), eq(boards.workspaceId, params.workspaceId)))
        .returning();

      if (updated === undefined) {
        throw notFound(`Board "${params.boardId}" not found`);
      }

      return this.toBoardSummary(updated);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw conflict("Board slug is already in use", { slug: params.slug });
      }
      throw err;
    }
  }

  async deleteBoard(workspaceId: string, boardId: string): Promise<void> {
    await this.getActiveBoardRow(workspaceId, boardId);
    const now = new Date();
    await this.db
      .update(boards)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(boards.id, boardId), eq(boards.workspaceId, workspaceId)));
  }

  async createCard(params: CreateBoardCardParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);

    const column: BoardColumn = params.column ?? workflow.defaults.intakeLaneId;
    if (getWorkflowLane(workflow, column) === undefined) {
      throw validationError(
        `Lane "${column}" does not exist on this board. Valid lanes: ${workflow.lanes.map((l) => l.id).join(", ")}.`,
        { column, validLanes: workflow.lanes.map((l) => l.id) },
      );
    }

    const position = await this.getNextColumnPosition(params.boardId, column);
    const id = createBoardCardId();
    const now = new Date();

    const [row] = await this.db
      .insert(boardCards)
      .values({
        id,
        boardId: params.boardId,
        column,
        position,
        title: params.title,
        description: params.description ?? null,
        priority: params.priority ?? "p2",
        tags: params.tags ? [...params.tags] : [],
        linkedArtifactIds: params.linkedArtifactIds ? [...params.linkedArtifactIds] : [],
        externalLinks: params.externalLinks ? [...params.externalLinks] : [],
        specPhaseId: params.specPhaseId ?? null,
        blocked: params.blocked ?? false,
        blockedReason: params.blockedReason ?? null,
        blockedByCardIds: params.blockedByCardIds
          ? normalizeBlockedByCardIds(params.blockedByCardIds, id)
          : [],
        revision: 1,
        workflowEvidence: null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (row === undefined) {
      throw new Error("Failed to create board card");
    }

    await this.logCardEvent({
      cardId: row.id,
      actorType: params.actorType ?? "human",
      actorName: params.actorName ?? "human",
      kind: "status_change",
      body: `Created in ${column}`,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(row);
  }

  async getCardDetail(
    workspaceId: string,
    boardId: string,
    cardId: string,
  ): Promise<BoardCardDetailResponse> {
    const boardRow = await this.getActiveBoardRow(workspaceId, boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const cardRow = await this.getBoardCardRow(workspaceId, boardId, cardId);
    const [eventRows, attachmentCount, approvals, unresolvedBlockerIds] = await Promise.all([
      this.db
        .select()
        .from(boardCardEvents)
        .where(eq(boardCardEvents.cardId, cardId))
        .orderBy(asc(boardCardEvents.createdAt), asc(boardCardEvents.id)),
      this.getCardAttachmentCount(cardId),
      this.getCardApprovals(cardId),
      this.getUnresolvedBlockerIds(boardId, cardRow.blockedByCardIds ?? [], workflow),
    ]);

    const mappedCard = mapBoardCardRow(cardRow, attachmentCount);
    const availableTransitions = computeAvailableTransitions({
      workflow,
      card: {
        id: mappedCard.id,
        column: mappedCard.column,
        revision: mappedCard.revision,
        blocked: mappedCard.blocked,
        blockedByCardIds: mappedCard.blockedByCardIds,
        linkedArtifactIds: mappedCard.linkedArtifactIds,
        externalLinks: mappedCard.externalLinks,
        workflowEvidence: mappedCard.workflowEvidence,
      },
      approvals,
      unresolvedBlockerIds,
    });

    return {
      card: mappedCard,
      events: eventRows.map(mapBoardCardEventRow),
      approvals,
      availableTransitions,
    };
  }

  async updateCard(params: UpdateBoardCardParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const actorType: CardActorType = params.actorType ?? "human";
    const actorName = params.actorName ?? actorType;

    const nextTitle = params.title ?? existing.title;
    const nextDescription =
      params.description !== undefined ? params.description : (existing.description ?? null);
    const nextTags = params.tags !== undefined ? [...params.tags] : (existing.tags ?? []);
    const nextLinkedArtifactIds =
      params.linkedArtifactIds !== undefined
        ? [...params.linkedArtifactIds]
        : (existing.linkedArtifactIds ?? []);
    const nextExternalLinks =
      params.externalLinks !== undefined
        ? [...params.externalLinks]
        : (existing.externalLinks ?? []);
    const nextBlocked = params.blocked !== undefined ? params.blocked : existing.blocked;
    const nextBlockedByCardIds =
      params.blockedByCardIds !== undefined
        ? normalizeBlockedByCardIds(params.blockedByCardIds, params.cardId)
        : (existing.blockedByCardIds ?? []);
    const nextEvidence = mergeWorkflowEvidence(
      existing.workflowEvidence ?? null,
      params.workflowEvidence,
    );

    // Detect material changes that invalidate prior human approvals
    const materialReasons: string[] = [];
    if (params.title !== undefined && params.title !== existing.title) {
      materialReasons.push("title changed");
    }
    if (params.description !== undefined && params.description !== (existing.description ?? null)) {
      materialReasons.push("description changed");
    }
    if (
      params.linkedArtifactIds !== undefined &&
      JSON.stringify(nextLinkedArtifactIds) !== JSON.stringify(existing.linkedArtifactIds ?? [])
    ) {
      materialReasons.push("linked artifacts changed");
    }
    if (
      params.externalLinks !== undefined &&
      JSON.stringify(nextExternalLinks) !== JSON.stringify(existing.externalLinks ?? [])
    ) {
      materialReasons.push("external links changed");
    }
    const prevCommitSha = existing.workflowEvidence?.commitSha ?? null;
    const nextCommitSha = nextEvidence?.commitSha ?? null;
    if (params.workflowEvidence !== undefined && prevCommitSha !== nextCommitSha) {
      materialReasons.push(
        `commit SHA changed (${prevCommitSha ?? "none"} -> ${nextCommitSha ?? "none"})`,
      );
    }

    const materialChanged = materialReasons.length > 0;
    const nextRevision = materialChanged ? (existing.revision ?? 1) + 1 : (existing.revision ?? 1);

    const columnChanged = params.column !== undefined && params.column !== existing.column;
    if (columnChanged && params.column !== undefined) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existing.id),
        this.getUnresolvedBlockerIds(params.boardId, nextBlockedByCardIds, workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existing.id,
          column: existing.column,
          revision: nextRevision,
          blocked: nextBlocked,
          blockedByCardIds: nextBlockedByCardIds,
          linkedArtifactIds: nextLinkedArtifactIds,
          externalLinks: nextExternalLinks,
          workflowEvidence: nextEvidence,
        },
        toLaneId: params.column,
        actorType,
        approvals,
        unresolvedBlockerIds,
      });

      if (!evalResult.allowed) {
        this.throwTransitionDenied(existing.column, params.column, evalResult, workflow);
      }
    }

    const updates: Partial<typeof boardCards.$inferInsert> = {
      updatedAt: now,
    };
    if (params.title !== undefined) updates.title = nextTitle;
    if (params.description !== undefined) updates.description = nextDescription;
    if (params.priority !== undefined) updates.priority = params.priority;
    if (params.tags !== undefined) updates.tags = nextTags;
    if (params.linkedArtifactIds !== undefined) updates.linkedArtifactIds = nextLinkedArtifactIds;
    if (params.externalLinks !== undefined) updates.externalLinks = nextExternalLinks;
    if (params.progressNote !== undefined) updates.progressNote = params.progressNote;
    if (params.agentStatus !== undefined) updates.agentStatus = params.agentStatus;
    if (params.blocked !== undefined) updates.blocked = nextBlocked;
    if (params.blockedReason !== undefined) updates.blockedReason = params.blockedReason;
    if (params.blockedByCardIds !== undefined) updates.blockedByCardIds = nextBlockedByCardIds;
    if (params.workflowEvidence !== undefined) updates.workflowEvidence = nextEvidence;
    if (materialChanged) updates.revision = nextRevision;

    const blockedChanged = params.blocked !== undefined && params.blocked !== existing.blocked;
    if (params.column !== undefined) {
      updates.column = params.column;
    }
    if (params.position !== undefined) {
      updates.position = params.position;
    } else if (columnChanged && params.column !== undefined) {
      updates.position = await this.getNextColumnPosition(params.boardId, params.column);
    }

    // Apply workflow lane entry/exit behavior when changing lanes
    if (columnChanged && params.column !== undefined) {
      const fromLane = getWorkflowLane(workflow, existing.column);
      const toLane = getWorkflowLane(workflow, params.column);
      if (fromLane?.exitBehavior?.releaseLease === true) {
        updates.claimedBy = null;
        updates.claimedAt = null;
        updates.leaseExpiresAt = null;
      }
      if (toLane?.entryBehavior?.clearLease === true) {
        updates.leaseExpiresAt = null;
      }
      if (params.agentStatus === undefined && toLane?.entryBehavior?.setAgentStatus !== undefined) {
        updates.agentStatus = toLane.entryBehavior.setAgentStatus;
      }
    }

    const [updated] = await this.db
      .update(boardCards)
      .set(updates)
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    if (materialChanged) {
      await this.invalidateActiveCardApprovals({
        cardId: updated.id,
        actorType,
        actorName,
        reason: materialReasons.join(", "),
        now,
      });
    }

    if (columnChanged && params.column !== undefined) {
      await this.logCardEvent({
        cardId: updated.id,
        actorType,
        actorName,
        kind: "status_change",
        body: `Moved from ${existing.column} to ${params.column}`,
        createdAt: now,
      });
    }

    if (blockedChanged && params.blocked !== undefined) {
      const reasonSuffix =
        params.blocked && updated.blockedReason !== null && updated.blockedReason.trim().length > 0
          ? `: ${updated.blockedReason.trim()}`
          : "";
      await this.logCardEvent({
        cardId: updated.id,
        actorType,
        actorName,
        kind: "status_change",
        body: params.blocked ? `Marked as blocked${reasonSuffix}` : "Unblocked",
        createdAt: now,
      });
    }

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async deleteCard(workspaceId: string, boardId: string, cardId: string): Promise<void> {
    await this.getBoardCardRow(workspaceId, boardId, cardId);
    const now = new Date();
    await this.db
      .update(boardCards)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(boardCards.id, cardId),
          eq(boardCards.boardId, boardId),
          isNull(boardCards.deletedAt),
        ),
      );
    await this.touchBoard(boardId, now);
  }

  async claimCard(params: ClaimCardParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const claimableLaneIds = getWorkflowClaimableLaneIds(workflow);
    const activeLaneId = workflow.defaults.activeLaneId;

    // Pre-check transition policy & dependency blockers before atomic claim
    const existingPre = await this.getBoardCardRow(
      params.workspaceId,
      params.boardId,
      params.cardId,
    );
    if (claimableLaneIds.includes(existingPre.column) && !existingPre.blocked) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existingPre.id),
        this.getUnresolvedBlockerIds(params.boardId, existingPre.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existingPre.id,
          column: existingPre.column,
          revision: existingPre.revision ?? 1,
          blocked: existingPre.blocked,
          blockedByCardIds: existingPre.blockedByCardIds ?? [],
          linkedArtifactIds: existingPre.linkedArtifactIds ?? [],
          externalLinks: existingPre.externalLinks ?? [],
          workflowEvidence: existingPre.workflowEvidence ?? null,
        },
        toLaneId: activeLaneId,
        actorType: "agent",
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        this.throwTransitionDenied(existingPre.column, activeLaneId, evalResult, workflow);
      }
    }

    const now = new Date();
    const leaseSeconds = params.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

    const updatedRows = await this.db
      .update(boardCards)
      .set({
        column: activeLaneId,
        claimedBy: params.agentName,
        claimedAt: now,
        leaseExpiresAt,
        agentStatus: "working",
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
          inArray(boardCards.column, claimableLaneIds),
          eq(boardCards.blocked, false),
          or(
            isNull(boardCards.claimedBy),
            isNull(boardCards.leaseExpiresAt),
            lt(boardCards.leaseExpiresAt, now),
            eq(boardCards.claimedBy, params.agentName),
          ),
        ),
      )
      .returning();

    const claimed = updatedRows[0];
    if (claimed === undefined) {
      const existingRows = await this.db
        .select()
        .from(boardCards)
        .where(
          and(
            eq(boardCards.id, params.cardId),
            eq(boardCards.boardId, params.boardId),
            isNull(boardCards.deletedAt),
          ),
        )
        .limit(1);

      const existing = existingRows[0];
      if (existing === undefined) {
        throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
      }

      if (existing.blocked) {
        throw conflict("Card is blocked and cannot be claimed", {
          cardId: existing.id,
          column: existing.column,
          blocked: existing.blocked,
          blockedReason: existing.blockedReason ?? null,
          blockedByCardIds: existing.blockedByCardIds ?? [],
        });
      }

      throw conflict(
        !claimableLaneIds.includes(existing.column)
          ? `Card "${params.cardId}" is in lane "${existing.column}" and cannot be claimed (claimable lanes: ${claimableLaneIds.join(", ")})`
          : `Card "${params.cardId}" is already claimed by "${existing.claimedBy}"`,
        {
          cardId: existing.id,
          column: existing.column,
          claimableLaneIds,
          claimedBy: existing.claimedBy,
          leaseExpiresAt: existing.leaseExpiresAt?.toISOString() ?? null,
        },
      );
    }

    await this.logCardEvent({
      cardId: claimed.id,
      actorType: "agent",
      actorName: params.agentName,
      kind: "claimed",
      body: `Claimed with ${leaseSeconds}s lease`,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(claimed, await this.getCardAttachmentCount(claimed.id));
  }

  async claimNextCard(params: ClaimNextCardParams): Promise<ClaimNextCardResponse> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const claimableLaneIds = getWorkflowClaimableLaneIds(workflow);
    const activeLaneId = workflow.defaults.activeLaneId;

    const now = new Date();
    const leaseSeconds = params.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

    // Find candidate claimable cards in priority order, filtering by workflow transition policy
    const candidates = await this.db
      .select()
      .from(boardCards)
      .where(
        and(
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
          inArray(boardCards.column, claimableLaneIds),
          eq(boardCards.blocked, false),
          or(
            isNull(boardCards.claimedBy),
            isNull(boardCards.leaseExpiresAt),
            lt(boardCards.leaseExpiresAt, now),
            eq(boardCards.claimedBy, params.agentName),
          ),
        ),
      )
      .orderBy(
        sql`CASE ${boardCards.priority}
          WHEN 'p0' THEN 0
          WHEN 'p1' THEN 1
          WHEN 'p2' THEN 2
          WHEN 'p3' THEN 3
          ELSE 4
        END ASC`,
        asc(boardCards.position),
        asc(boardCards.createdAt),
      );

    for (const candidate of candidates) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(candidate.id),
        this.getUnresolvedBlockerIds(params.boardId, candidate.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: candidate.id,
          column: candidate.column,
          revision: candidate.revision ?? 1,
          blocked: candidate.blocked,
          blockedByCardIds: candidate.blockedByCardIds ?? [],
          linkedArtifactIds: candidate.linkedArtifactIds ?? [],
          externalLinks: candidate.externalLinks ?? [],
          workflowEvidence: candidate.workflowEvidence ?? null,
        },
        toLaneId: activeLaneId,
        actorType: "agent",
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        continue;
      }

      const updatedRows = await this.db
        .update(boardCards)
        .set({
          column: activeLaneId,
          claimedBy: params.agentName,
          claimedAt: now,
          leaseExpiresAt,
          agentStatus: "working",
          updatedAt: now,
        })
        .where(
          and(
            eq(boardCards.id, candidate.id),
            eq(boardCards.boardId, params.boardId),
            isNull(boardCards.deletedAt),
            inArray(boardCards.column, claimableLaneIds),
            eq(boardCards.blocked, false),
            or(
              isNull(boardCards.claimedBy),
              isNull(boardCards.leaseExpiresAt),
              lt(boardCards.leaseExpiresAt, now),
              eq(boardCards.claimedBy, params.agentName),
            ),
          ),
        )
        .returning();

      const claimed = updatedRows[0];
      if (claimed !== undefined) {
        await this.logCardEvent({
          cardId: claimed.id,
          actorType: "agent",
          actorName: params.agentName,
          kind: "claimed",
          body: `Claimed next card with ${leaseSeconds}s lease`,
          createdAt: now,
        });

        await this.touchBoard(params.boardId, now);

        return { card: mapBoardCardRow(claimed, await this.getCardAttachmentCount(claimed.id)) };
      }
    }

    return { card: null };
  }

  async heartbeatCard(params: HeartbeatCardParams): Promise<BoardCard> {
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    if (
      existing.claimedBy !== null &&
      existing.claimedBy !== params.agentName &&
      existing.leaseExpiresAt !== null &&
      existing.leaseExpiresAt > now
    ) {
      throw conflict(`Card "${params.cardId}" is actively claimed by "${existing.claimedBy}"`, {
        cardId: existing.id,
        claimedBy: existing.claimedBy,
        leaseExpiresAt: existing.leaseExpiresAt.toISOString(),
      });
    }

    const leaseSeconds = params.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

    const updates: Partial<typeof boardCards.$inferInsert> = {
      claimedBy: params.agentName,
      leaseExpiresAt,
      updatedAt: now,
    };
    if (params.progressNote !== undefined) updates.progressNote = params.progressNote;
    if (params.agentStatus !== undefined) updates.agentStatus = params.agentStatus;

    const [updated] = await this.db
      .update(boardCards)
      .set(updates)
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async releaseCard(params: ReleaseCardParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const shouldRequeue = params.requeue ?? true;
    const nextColumn: BoardColumn = shouldRequeue ? workflow.defaults.queueLaneId : existing.column;

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: nextColumn,
        claimedBy: null,
        claimedAt: null,
        leaseExpiresAt: null,
        agentStatus: "idle",
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    await this.logCardEvent({
      cardId: updated.id,
      actorType: "agent",
      actorName: params.agentName ?? existing.claimedBy ?? "agent",
      kind: "released",
      body: params.reason ?? "Released claim",
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async requestInput(params: RequestInputParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const inputLaneId = workflow.defaults.inputRequiredLaneId;
    if (inputLaneId === null) {
      throw badRequest("This board's workflow does not configure an input-required lane");
    }

    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    if (existing.column !== inputLaneId) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existing.id),
        this.getUnresolvedBlockerIds(params.boardId, existing.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existing.id,
          column: existing.column,
          revision: existing.revision ?? 1,
          blocked: existing.blocked,
          blockedByCardIds: existing.blockedByCardIds ?? [],
          linkedArtifactIds: existing.linkedArtifactIds ?? [],
          externalLinks: existing.externalLinks ?? [],
          workflowEvidence: existing.workflowEvidence ?? null,
        },
        toLaneId: inputLaneId,
        actorType: "agent",
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        this.throwTransitionDenied(existing.column, inputLaneId, evalResult, workflow);
      }
    }

    const now = new Date();

    const inputRequest: CardInputRequest = {
      question: params.question,
      kind: params.kind,
      ...(params.options !== undefined ? { options: [...params.options] } : {}),
    };

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: inputLaneId,
        agentStatus: "waiting_input",
        leaseExpiresAt: null,
        inputRequest,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    await this.logCardEvent({
      cardId: updated.id,
      actorType: "agent",
      actorName: params.agentName ?? existing.claimedBy ?? "agent",
      kind: "input_requested",
      body: params.question,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async answerInput(params: AnswerInputParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    if (existing.inputRequest === null) {
      throw badRequest(`Card "${params.cardId}" does not have an active input request`);
    }

    const actorType: CardActorType = params.actorType ?? "human";
    const requeueColumn = params.requeueColumn ?? workflow.defaults.queueLaneId;

    if (existing.column !== requeueColumn) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existing.id),
        this.getUnresolvedBlockerIds(params.boardId, existing.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existing.id,
          column: existing.column,
          revision: existing.revision ?? 1,
          blocked: existing.blocked,
          blockedByCardIds: existing.blockedByCardIds ?? [],
          linkedArtifactIds: existing.linkedArtifactIds ?? [],
          externalLinks: existing.externalLinks ?? [],
          workflowEvidence: existing.workflowEvidence ?? null,
        },
        toLaneId: requeueColumn,
        actorType,
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        this.throwTransitionDenied(existing.column, requeueColumn, evalResult, workflow);
      }
    }

    const now = new Date();
    const answeredBy = params.answeredBy ?? "human";
    const updatedInputRequest: CardInputRequest = {
      ...existing.inputRequest,
      answer: params.answer,
      answeredBy,
      answeredAt: now.toISOString(),
    };

    const updates: Partial<typeof boardCards.$inferInsert> = {
      column: requeueColumn,
      agentStatus: "idle",
      leaseExpiresAt: null,
      inputRequest: updatedInputRequest,
      updatedAt: now,
    };

    if (params.releaseClaim === true) {
      updates.claimedBy = null;
      updates.claimedAt = null;
    }

    const [updated] = await this.db
      .update(boardCards)
      .set(updates)
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    await this.logCardEvent({
      cardId: updated.id,
      actorType,
      actorName: answeredBy,
      kind: "input_answered",
      body: params.answer,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async submitReview(params: SubmitReviewParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const reviewLaneId = workflow.defaults.reviewLaneId;
    if (reviewLaneId === null) {
      throw badRequest("This board's workflow does not configure a review lane");
    }

    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    const linkedArtifactIds =
      params.linkedArtifactIds !== undefined
        ? mergeUniqueStrings(existing.linkedArtifactIds ?? [], params.linkedArtifactIds)
        : (existing.linkedArtifactIds ?? []);

    const externalLinks =
      params.externalLinks !== undefined
        ? mergeExternalLinks(existing.externalLinks ?? [], params.externalLinks)
        : (existing.externalLinks ?? []);

    const nextEvidence = mergeWorkflowEvidence(
      existing.workflowEvidence ?? null,
      params.workflowEvidence,
    );

    const deliverablesChanged =
      JSON.stringify(linkedArtifactIds) !== JSON.stringify(existing.linkedArtifactIds ?? []) ||
      JSON.stringify(externalLinks) !== JSON.stringify(existing.externalLinks ?? []) ||
      (existing.workflowEvidence?.commitSha ?? null) !== (nextEvidence?.commitSha ?? null);
    const nextRevision = deliverablesChanged
      ? (existing.revision ?? 1) + 1
      : (existing.revision ?? 1);

    if (existing.column !== reviewLaneId) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existing.id),
        this.getUnresolvedBlockerIds(params.boardId, existing.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existing.id,
          column: existing.column,
          revision: nextRevision,
          blocked: existing.blocked,
          blockedByCardIds: existing.blockedByCardIds ?? [],
          linkedArtifactIds,
          externalLinks,
          workflowEvidence: nextEvidence,
        },
        toLaneId: reviewLaneId,
        actorType: "agent",
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        this.throwTransitionDenied(existing.column, reviewLaneId, evalResult, workflow);
      }
    }

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: reviewLaneId,
        agentStatus: "idle",
        leaseExpiresAt: null,
        linkedArtifactIds,
        externalLinks,
        workflowEvidence: nextEvidence,
        revision: nextRevision,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    const submitterName = params.agentName ?? existing.claimedBy ?? "agent";
    if (deliverablesChanged) {
      await this.invalidateActiveCardApprovals({
        cardId: updated.id,
        actorType: "agent",
        actorName: submitterName,
        reason: "New deliverables or commit submitted for review",
        now,
      });
    }

    await this.logCardEvent({
      cardId: updated.id,
      actorType: "agent",
      actorName: submitterName,
      kind: "review_submitted",
      body: params.summary,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async reviewDecision(params: ReviewDecisionParams): Promise<BoardCard> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const actorType: CardActorType = params.actorType ?? "human";

    const nextColumn: BoardColumn =
      params.decision === "approve"
        ? workflow.defaults.approveTargetLaneId
        : workflow.defaults.changesRequestedLaneId;
    const reviewerName = params.reviewerName ?? "human";

    if (existing.column !== nextColumn) {
      const [approvals, unresolvedBlockerIds] = await Promise.all([
        this.getCardApprovals(existing.id),
        this.getUnresolvedBlockerIds(params.boardId, existing.blockedByCardIds ?? [], workflow),
      ]);
      const evalResult = evaluateTransitionPolicy({
        workflow,
        card: {
          id: existing.id,
          column: existing.column,
          revision: existing.revision ?? 1,
          blocked: existing.blocked,
          blockedByCardIds: existing.blockedByCardIds ?? [],
          linkedArtifactIds: existing.linkedArtifactIds ?? [],
          externalLinks: existing.externalLinks ?? [],
          workflowEvidence: existing.workflowEvidence ?? null,
        },
        toLaneId: nextColumn,
        actorType,
        approvals,
        unresolvedBlockerIds,
      });
      if (!evalResult.allowed) {
        this.throwTransitionDenied(existing.column, nextColumn, evalResult, workflow);
      }
    }

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: nextColumn,
        agentStatus: "idle",
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Card "${params.cardId}" not found on board "${params.boardId}"`);
    }

    // Record an auditable approval when a human approves via review-decision
    if (params.decision === "approve" && actorType === "human") {
      await this.db.insert(boardCardApprovals).values({
        id: createBoardCardApprovalId(),
        boardId: params.boardId,
        cardId: updated.id,
        fromLaneId: existing.column,
        toLaneId: nextColumn,
        scope: "transition",
        decision: "approved",
        approverType: "human",
        approverId: params.reviewerId ?? null,
        approverName: reviewerName,
        cardRevision: existing.revision ?? 1,
        commitSha: existing.workflowEvidence?.commitSha ?? null,
        evidence: existing.workflowEvidence ?? null,
        stale: false,
        staleReason: null,
        createdAt: now,
      });
    }

    const body =
      params.feedback !== undefined && params.feedback.trim().length > 0
        ? `${params.decision}: ${params.feedback.trim()}`
        : params.decision;

    await this.logCardEvent({
      cardId: updated.id,
      actorType,
      actorName: reviewerName,
      kind: "review_decision",
      body,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async listCardApprovals(
    workspaceId: string,
    boardId: string,
    cardId: string,
  ): Promise<BoardCardApproval[]> {
    await this.getBoardCardRow(workspaceId, boardId, cardId);
    return this.getCardApprovals(cardId);
  }

  async grantCardApproval(params: GrantCardApprovalParams): Promise<BoardCardApproval> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(boardRow.workflowConfig);
    if (getWorkflowLane(workflow, params.toLaneId) === undefined) {
      throw validationError(
        `Target lane "${params.toLaneId}" does not exist on this board. Valid lanes: ${workflow.lanes.map((l) => l.id).join(", ")}.`,
        { toLaneId: params.toLaneId },
      );
    }

    const card = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const id = createBoardCardApprovalId();
    const commitSha = params.commitSha ?? card.workflowEvidence?.commitSha ?? null;
    const evidence = params.evidence ?? card.workflowEvidence ?? null;

    const [row] = await this.db
      .insert(boardCardApprovals)
      .values({
        id,
        boardId: params.boardId,
        cardId: card.id,
        fromLaneId: card.column,
        toLaneId: params.toLaneId,
        scope: params.scope,
        decision: params.decision,
        approverType: "human",
        approverId: params.approverId,
        approverName: params.approverName,
        cardRevision: card.revision ?? 1,
        commitSha,
        evidence,
        stale: false,
        staleReason: null,
        createdAt: now,
      })
      .returning();

    if (row === undefined) {
      throw new Error("Failed to insert board card approval");
    }

    const shaNote = commitSha !== null ? ` [commit ${commitSha.slice(0, 8)}]` : "";
    const extraNote = params.note ? ` — ${params.note}` : "";
    await this.logCardEvent({
      cardId: card.id,
      actorType: "human",
      actorName: params.approverName,
      kind: "approval_granted",
      body: `${params.decision} (${params.scope}) for ${card.column} -> ${params.toLaneId} (rev ${card.revision ?? 1}${shaNote})${extraNote}`,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);
    return mapBoardCardApprovalRow(row);
  }

  async revokeCardApproval(params: RevokeCardApprovalParams): Promise<BoardCardApproval> {
    await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const reason = params.reason ?? "Revoked by reviewer";

    const [updated] = await this.db
      .update(boardCardApprovals)
      .set({
        decision: "revoked",
        stale: true,
        staleReason: reason,
      })
      .where(
        and(
          eq(boardCardApprovals.id, params.approvalId),
          eq(boardCardApprovals.boardId, params.boardId),
          eq(boardCardApprovals.cardId, params.cardId),
        ),
      )
      .returning();

    if (updated === undefined) {
      throw notFound(`Approval "${params.approvalId}" not found on card "${params.cardId}"`);
    }

    await this.logCardEvent({
      cardId: params.cardId,
      actorType: "human",
      actorName: params.actorName,
      kind: "approval_revoked",
      body: `Revoked approval ${params.approvalId} (${updated.fromLaneId} -> ${updated.toLaneId}): ${reason}`,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);
    return mapBoardCardApprovalRow(updated);
  }

  async addComment(params: AddCardCommentParams): Promise<BoardCardEvent> {
    await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    const event = await this.logCardEvent({
      cardId: params.cardId,
      actorType: params.actorType,
      actorName: params.actorName,
      kind: "comment",
      body: params.body,
      createdAt: now,
    });

    await this.db
      .update(boardCards)
      .set({ updatedAt: now })
      .where(
        and(
          eq(boardCards.id, params.cardId),
          eq(boardCards.boardId, params.boardId),
          isNull(boardCards.deletedAt),
        ),
      );

    await this.touchBoard(params.boardId, now);

    return event;
  }

  async syncBoardFromSpec(params: SyncBoardFromSpecParams): Promise<SyncBoardFromSpecResponse> {
    const board = await this.getActiveBoardRow(params.workspaceId, params.boardId);
    const workflow = resolveBoardWorkflow(board.workflowConfig);
    const specArtifactId = params.specArtifactId ?? board.specArtifactId;

    if (specArtifactId === null) {
      throw badRequest("Board has no linked specArtifactId and none was provided");
    }

    if (params.specArtifactId !== undefined && params.specArtifactId !== board.specArtifactId) {
      await this.assertArtifactExists(params.workspaceId, params.specArtifactId);
      await this.db
        .update(boards)
        .set({ specArtifactId: params.specArtifactId, updatedAt: new Date() })
        .where(eq(boards.id, board.id));
    }

    const specFile = await this.versionService.getVersionFile({
      workspaceId: params.workspaceId,
      artifactId: specArtifactId,
      versionRef: "latest",
      rawPath: "spec-meta.json",
    });

    let parsed: unknown;
    try {
      const text = new TextDecoder().decode(specFile.bytes);
      parsed = JSON.parse(text);
    } catch {
      throw badRequest("spec-meta.json is not valid JSON");
    }

    if (typeof parsed !== "object" || parsed === null) {
      throw badRequest("spec-meta.json must be a JSON object");
    }

    const rawPhases = (parsed as { phases?: unknown }).phases;
    if (!Array.isArray(rawPhases) || rawPhases.length === 0) {
      return {
        syncedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        cards: [],
      };
    }

    const existingCards = await this.db
      .select()
      .from(boardCards)
      .where(and(eq(boardCards.boardId, board.id), isNull(boardCards.deletedAt)));

    const existingByPhaseId = new Map<string, BoardCardRow>();
    for (const card of existingCards) {
      if (card.specPhaseId !== null) {
        existingByPhaseId.set(card.specPhaseId, card);
      }
    }

    const existingAttachmentCounts = await this.getAttachmentCountsByCardIds(
      existingCards.map((card) => card.id),
    );

    const now = new Date();
    let syncedCount = 0;
    let createdCount = 0;
    let updatedCount = 0;
    const syncedCards: BoardCard[] = [];

    for (const item of rawPhases) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const phase = item as RawSpecPhase;
      if (typeof phase.id !== "string" || phase.id.trim().length === 0) {
        continue;
      }
      if (typeof phase.title !== "string" || phase.title.trim().length === 0) {
        continue;
      }

      const phaseId = phase.id.trim();
      const title = phase.title.trim();
      const description =
        typeof phase.summary === "string"
          ? phase.summary
          : typeof phase.description === "string"
            ? phase.description
            : null;
      const mappedColumn = mapSpecPhaseStatusToColumn(phase.status, workflow);

      const phaseLinks: CardExternalLink[] = [];
      if (typeof phase.ticketUrl === "string" && phase.ticketUrl.trim().length > 0) {
        const label =
          typeof phase.ticket === "string" && phase.ticket.trim().length > 0
            ? `Ticket ${phase.ticket.trim()}`
            : "Ticket";
        phaseLinks.push({ label, url: phase.ticketUrl.trim() });
      } else if (typeof phase.ticket === "string" && phase.ticket.trim().length > 0) {
        phaseLinks.push({ label: "Ticket", url: phase.ticket.trim() });
      }

      if (typeof phase.prUrl === "string" && phase.prUrl.trim().length > 0) {
        phaseLinks.push({ label: "PR", url: phase.prUrl.trim() });
      }

      if (Array.isArray(phase.links)) {
        for (const link of phase.links) {
          if (
            typeof link === "object" &&
            link !== null &&
            typeof (link as { label?: unknown }).label === "string" &&
            typeof (link as { url?: unknown }).url === "string"
          ) {
            const label = (link as { label: string }).label.trim();
            const url = (link as { url: string }).url.trim();
            if (label.length > 0 && url.length > 0) {
              phaseLinks.push({ label, url });
            }
          }
        }
      }

      const existing = existingByPhaseId.get(phaseId);
      if (existing !== undefined) {
        const mergedArtifacts = mergeUniqueStrings(existing.linkedArtifactIds ?? [], [
          specArtifactId,
        ]);
        const mergedLinks = mergeExternalLinks(existing.externalLinks ?? [], phaseLinks);

        const changed =
          existing.title !== title ||
          (existing.description ?? null) !== description ||
          existing.column !== mappedColumn ||
          JSON.stringify(existing.linkedArtifactIds ?? []) !== JSON.stringify(mergedArtifacts) ||
          JSON.stringify(existing.externalLinks ?? []) !== JSON.stringify(mergedLinks);

        if (changed) {
          const [updated] = await this.db
            .update(boardCards)
            .set({
              title,
              description,
              column: mappedColumn,
              linkedArtifactIds: mergedArtifacts,
              externalLinks: mergedLinks,
              updatedAt: now,
            })
            .where(eq(boardCards.id, existing.id))
            .returning();

          if (updated !== undefined) {
            await this.logCardEvent({
              cardId: updated.id,
              actorType: "agent",
              actorName: "spec-sync",
              kind: "spec_synced",
              body: `Updated phase "${phaseId}" from ${specArtifactId}`,
              createdAt: now,
            });
            syncedCards.push(
              mapBoardCardRow(updated, existingAttachmentCounts.get(updated.id) ?? 0),
            );
            updatedCount += 1;
          }
        } else {
          syncedCards.push(
            mapBoardCardRow(existing, existingAttachmentCounts.get(existing.id) ?? 0),
          );
        }

        syncedCount += 1;
        continue;
      }

      const position = await this.getNextColumnPosition(board.id, mappedColumn);
      const id = createBoardCardId();
      const [created] = await this.db
        .insert(boardCards)
        .values({
          id,
          boardId: board.id,
          column: mappedColumn,
          position,
          title,
          description,
          priority: "p2",
          tags: [],
          linkedArtifactIds: [specArtifactId],
          externalLinks: mergeExternalLinks([], phaseLinks),
          specPhaseId: phaseId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (created !== undefined) {
        await this.logCardEvent({
          cardId: created.id,
          actorType: "agent",
          actorName: "spec-sync",
          kind: "spec_synced",
          body: `Synced phase "${phaseId}" from ${specArtifactId}`,
          createdAt: now,
        });
        syncedCards.push(mapBoardCardRow(created));
        createdCount += 1;
        syncedCount += 1;
      }
    }

    if (createdCount > 0 || updatedCount > 0) {
      await this.touchBoard(board.id, now);
    }

    return {
      syncedCount,
      createdCount,
      updatedCount,
      cards: syncedCards,
    };
  }

  async softDeleteLane(params: SoftDeleteBoardLaneParams): Promise<SoftDeleteBoardLaneResponse> {
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const activeCards = await this.db
      .select()
      .from(boardCards)
      .where(and(eq(boardCards.boardId, params.boardId), isNull(boardCards.deletedAt)));

    const matchingIds = activeCards
      .filter((card) => cardMatchesLane(card, params.groupBy, params.laneId))
      .map((card) => card.id);

    if (matchingIds.length === 0) {
      return {
        deletedCount: 0,
        laneId: params.laneId,
        groupBy: params.groupBy,
      };
    }

    const now = new Date();
    const updated = await this.db
      .update(boardCards)
      .set({
        deletedAt: now,
        claimedBy: null,
        leaseExpiresAt: null,
        agentStatus: "idle",
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.boardId, params.boardId),
          inArray(boardCards.id, matchingIds),
          isNull(boardCards.deletedAt),
        ),
      )
      .returning({ id: boardCards.id });

    if (updated.length > 0) {
      await this.touchBoard(params.boardId, now);
    }

    return {
      deletedCount: updated.length,
      laneId: params.laneId,
      groupBy: params.groupBy,
    };
  }

  async restoreLane(params: RestoreBoardLaneParams): Promise<RestoreBoardLaneResponse> {
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const deletedCards = await this.db
      .select()
      .from(boardCards)
      .where(and(eq(boardCards.boardId, params.boardId), isNotNull(boardCards.deletedAt)));

    const matchingIds = deletedCards
      .filter((card) => cardMatchesLane(card, params.groupBy, params.laneId))
      .map((card) => card.id);

    if (matchingIds.length === 0) {
      return {
        restoredCount: 0,
        laneId: params.laneId,
        groupBy: params.groupBy,
      };
    }

    const now = new Date();
    const updated = await this.db
      .update(boardCards)
      .set({
        deletedAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(boardCards.boardId, params.boardId),
          inArray(boardCards.id, matchingIds),
          isNotNull(boardCards.deletedAt),
        ),
      )
      .returning({ id: boardCards.id });

    if (updated.length > 0) {
      await this.touchBoard(params.boardId, now);
    }

    return {
      restoredCount: updated.length,
      laneId: params.laneId,
      groupBy: params.groupBy,
    };
  }

  async listDeletedLanes(params: ListDeletedLanesParams): Promise<ListDeletedLanesResponse> {
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const groupBy: BoardLaneGroupBy = params.groupBy ?? "topic";
    const deletedCards = await this.db
      .select()
      .from(boardCards)
      .where(and(eq(boardCards.boardId, params.boardId), isNotNull(boardCards.deletedAt)));

    const groups = new Map<
      string,
      { laneId: string; label: string; cardCount: number; deletedAt: Date }
    >();

    for (const card of deletedCards) {
      if (card.deletedAt === null) {
        continue;
      }
      const { laneId, label } = getCardLaneKeyAndLabel(card, groupBy);
      const existing = groups.get(laneId);
      if (existing === undefined) {
        groups.set(laneId, {
          laneId,
          label,
          cardCount: 1,
          deletedAt: card.deletedAt,
        });
      } else {
        existing.cardCount += 1;
        if (card.deletedAt > existing.deletedAt) {
          existing.deletedAt = card.deletedAt;
        }
      }
    }

    const items: DeletedLaneSummary[] = [...groups.values()]
      .sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime())
      .map((item) => ({
        laneId: item.laneId,
        label: item.label,
        cardCount: item.cardCount,
        deletedAt: item.deletedAt.toISOString(),
      }));

    return { items };
  }
}
