import {
  type ArtiDb,
  artifacts,
  type BoardCardEventRow,
  type BoardCardRow,
  type BoardRow,
  boardCardAttachments,
  boardCardEvents,
  boardCards,
  boards,
  folders,
} from "@arti/db";
import {
  type Board,
  type BoardCard,
  type BoardCardDetailResponse,
  type BoardCardEvent,
  type BoardColumn,
  type BoardColumnCounts,
  type BoardDetailResponse,
  type BoardInboxResponse,
  type BoardLaneGroupBy,
  type BoardSummary,
  type CardActorType,
  type CardAgentStatus,
  type CardEventKind,
  type CardExternalLink,
  type CardInputKind,
  type CardInputRequest,
  type CardPriority,
  type ClaimNextCardResponse,
  createBoardCardEventId,
  createBoardCardId,
  createBoardId,
  type DeletedLaneSummary,
  type ListDeletedLanesResponse,
  type RestoreBoardLaneResponse,
  type SoftDeleteBoardLaneResponse,
  type SyncBoardFromSpecResponse,
  type Visibility,
} from "@arti/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { AppError, badRequest, conflict, notFound } from "../errors.js";
import type { VersionService } from "./version-service.js";

const DEFAULT_LEASE_SECONDS = 900;

function isUniqueConstraintError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  return candidate.code === "23505" || candidate.cause?.code === "23505";
}

function emptyColumnCounts(): BoardColumnCounts {
  return {
    backlog: 0,
    ready: 0,
    in_progress: 0,
    needs_input: 0,
    in_review: 0,
    done: 0,
  };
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
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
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

function mapSpecPhaseStatusToColumn(status: unknown): BoardColumn {
  if (typeof status !== "string") {
    return "backlog";
  }
  switch (status.toLowerCase()) {
    case "planned":
    case "todo":
      return "backlog";
    case "in_progress":
    case "in-progress":
      return "in_progress";
    case "in_review":
    case "in-review":
      return "in_review";
    case "done":
      return "done";
    case "blocked":
      return "needs_input";
    default:
      return "backlog";
  }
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
}

export interface SubmitReviewParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly agentName?: string | undefined;
  readonly summary: string;
  readonly linkedArtifactIds?: readonly string[] | undefined;
  readonly externalLinks?: readonly CardExternalLink[] | undefined;
}

export interface ReviewDecisionParams {
  readonly workspaceId: string;
  readonly boardId: string;
  readonly cardId: string;
  readonly decision: "approve" | "request_changes";
  readonly feedback?: string | undefined;
  readonly reviewerName?: string | undefined;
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
    boardIds: readonly string[],
  ): Promise<Map<string, BoardColumnCounts>> {
    const map = new Map<string, BoardColumnCounts>();
    if (boardIds.length === 0) {
      return map;
    }

    for (const id of boardIds) {
      map.set(id, emptyColumnCounts());
    }

    const rows = await this.db
      .select({
        boardId: boardCards.boardId,
        column: boardCards.column,
        count: sql<number>`count(*)::int`,
      })
      .from(boardCards)
      .where(and(inArray(boardCards.boardId, [...boardIds]), isNull(boardCards.deletedAt)))
      .groupBy(boardCards.boardId, boardCards.column);

    for (const row of rows) {
      const counts = map.get(row.boardId) ?? emptyColumnCounts();
      counts[row.column] = Number(row.count);
      map.set(row.boardId, counts);
    }

    return map;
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
    const countsMap = await this.getCardCountsByBoardIds([row.id]);
    const cardCounts = countsMap.get(row.id) ?? emptyColumnCounts();
    return {
      ...mapBoardRow(row),
      cardCounts,
      needsInputCount: cardCounts.needs_input,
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

    const countsMap = await this.getCardCountsByBoardIds(rows.map((r) => r.id));

    return rows.map((row) => {
      const cardCounts = countsMap.get(row.id) ?? emptyColumnCounts();
      return {
        ...mapBoardRow(row),
        cardCounts,
        needsInputCount: cardCounts.needs_input,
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

  async getInbox(workspaceId: string): Promise<BoardInboxResponse> {
    const rows = await this.db
      .select({
        boardId: boards.id,
        boardTitle: boards.title,
        card: boardCards,
      })
      .from(boardCards)
      .innerJoin(boards, eq(boardCards.boardId, boards.id))
      .where(
        and(
          eq(boards.workspaceId, workspaceId),
          isNull(boards.deletedAt),
          eq(boardCards.column, "needs_input"),
          isNull(boardCards.deletedAt),
        ),
      )
      .orderBy(desc(boardCards.updatedAt));

    const attachmentCounts = await this.getAttachmentCountsByCardIds(
      rows.map((row) => row.card.id),
    );

    const items = rows.map((row) => ({
      boardId: row.boardId,
      boardTitle: row.boardTitle,
      card: mapBoardCardRow(row.card, attachmentCounts.get(row.card.id) ?? 0),
    }));

    return {
      items,
      totalNeedsInput: items.length,
    };
  }

  async getBoardDetail(params: GetBoardDetailParams): Promise<BoardDetailResponse> {
    const boardRow = await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const cardConditions = [eq(boardCards.boardId, params.boardId), isNull(boardCards.deletedAt)];
    if (params.needsInputOnly === true) {
      cardConditions.push(eq(boardCards.column, "needs_input"));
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
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const column: BoardColumn = params.column ?? "backlog";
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
    const cardRow = await this.getBoardCardRow(workspaceId, boardId, cardId);
    const [eventRows, attachmentCount] = await Promise.all([
      this.db
        .select()
        .from(boardCardEvents)
        .where(eq(boardCardEvents.cardId, cardId))
        .orderBy(asc(boardCardEvents.createdAt), asc(boardCardEvents.id)),
      this.getCardAttachmentCount(cardId),
    ]);

    return {
      card: mapBoardCardRow(cardRow, attachmentCount),
      events: eventRows.map(mapBoardCardEventRow),
    };
  }

  async updateCard(params: UpdateBoardCardParams): Promise<BoardCard> {
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    const updates: Partial<typeof boardCards.$inferInsert> = {
      updatedAt: now,
    };
    if (params.title !== undefined) updates.title = params.title;
    if (params.description !== undefined) updates.description = params.description;
    if (params.priority !== undefined) updates.priority = params.priority;
    if (params.tags !== undefined) updates.tags = [...params.tags];
    if (params.linkedArtifactIds !== undefined) {
      updates.linkedArtifactIds = [...params.linkedArtifactIds];
    }
    if (params.externalLinks !== undefined) updates.externalLinks = [...params.externalLinks];
    if (params.progressNote !== undefined) updates.progressNote = params.progressNote;
    if (params.agentStatus !== undefined) updates.agentStatus = params.agentStatus;
    if (params.blocked !== undefined) updates.blocked = params.blocked;
    if (params.blockedReason !== undefined) updates.blockedReason = params.blockedReason;
    if (params.blockedByCardIds !== undefined) {
      updates.blockedByCardIds = normalizeBlockedByCardIds(params.blockedByCardIds, params.cardId);
    }

    const blockedChanged = params.blocked !== undefined && params.blocked !== existing.blocked;
    const columnChanged = params.column !== undefined && params.column !== existing.column;
    if (params.column !== undefined) {
      updates.column = params.column;
    }
    if (params.position !== undefined) {
      updates.position = params.position;
    } else if (columnChanged && params.column !== undefined) {
      updates.position = await this.getNextColumnPosition(params.boardId, params.column);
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

    if (columnChanged && params.column !== undefined) {
      await this.logCardEvent({
        cardId: updated.id,
        actorType: params.actorType ?? "human",
        actorName: params.actorName ?? "human",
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
        actorType: params.actorType ?? "human",
        actorName: params.actorName ?? "human",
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
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const now = new Date();
    const leaseSeconds = params.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

    const updatedRows = await this.db
      .update(boardCards)
      .set({
        column: "in_progress",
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
          eq(boardCards.column, "ready"),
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
        existing.column !== "ready"
          ? `Card "${params.cardId}" is in column "${existing.column}" and cannot be claimed`
          : `Card "${params.cardId}" is already claimed by "${existing.claimedBy}"`,
        {
          cardId: existing.id,
          column: existing.column,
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
    await this.getActiveBoardRow(params.workspaceId, params.boardId);

    const now = new Date();
    const leaseSeconds = params.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);

    const updatedRows = await this.db
      .update(boardCards)
      .set({
        column: "in_progress",
        claimedBy: params.agentName,
        claimedAt: now,
        leaseExpiresAt,
        agentStatus: "working",
        updatedAt: now,
      })
      .where(
        eq(
          boardCards.id,
          sql`(
            SELECT ${boardCards.id}
            FROM ${boardCards}
            WHERE ${boardCards.boardId} = ${params.boardId}
              AND ${boardCards.deletedAt} IS NULL
              AND ${boardCards.column} = 'ready'
              AND ${boardCards.blocked} = false
              AND (
                ${boardCards.claimedBy} IS NULL
                OR ${boardCards.leaseExpiresAt} IS NULL
                OR ${boardCards.leaseExpiresAt} < ${now}
                OR ${boardCards.claimedBy} = ${params.agentName}
              )
            ORDER BY
              CASE ${boardCards.priority}
                WHEN 'p0' THEN 0
                WHEN 'p1' THEN 1
                WHEN 'p2' THEN 2
                WHEN 'p3' THEN 3
                ELSE 4
              END ASC,
              ${boardCards.position} ASC,
              ${boardCards.createdAt} ASC
            LIMIT 1
            FOR UPDATE SKIP LOCKED
          )`,
        ),
      )
      .returning();

    const claimed = updatedRows[0];
    if (claimed === undefined) {
      return { card: null };
    }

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
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();
    const shouldRequeue = params.requeue ?? true;
    const nextColumn: BoardColumn = shouldRequeue ? "ready" : existing.column;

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
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    const inputRequest: CardInputRequest = {
      question: params.question,
      kind: params.kind,
      ...(params.options !== undefined ? { options: [...params.options] } : {}),
    };

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: "needs_input",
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
    const existing = await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    if (existing.inputRequest === null) {
      throw badRequest(`Card "${params.cardId}" does not have an active input request`);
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
      column: params.requeueColumn ?? "ready",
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
      actorType: "human",
      actorName: answeredBy,
      kind: "input_answered",
      body: params.answer,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async submitReview(params: SubmitReviewParams): Promise<BoardCard> {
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

    const [updated] = await this.db
      .update(boardCards)
      .set({
        column: "in_review",
        agentStatus: "idle",
        leaseExpiresAt: null,
        linkedArtifactIds,
        externalLinks,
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
      kind: "review_submitted",
      body: params.summary,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
  }

  async reviewDecision(params: ReviewDecisionParams): Promise<BoardCard> {
    await this.getBoardCardRow(params.workspaceId, params.boardId, params.cardId);
    const now = new Date();

    const nextColumn: BoardColumn = params.decision === "approve" ? "done" : "ready";
    const reviewerName = params.reviewerName ?? "human";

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

    const body =
      params.feedback !== undefined && params.feedback.trim().length > 0
        ? `${params.decision}: ${params.feedback.trim()}`
        : params.decision;

    await this.logCardEvent({
      cardId: updated.id,
      actorType: "human",
      actorName: reviewerName,
      kind: "review_decision",
      body,
      createdAt: now,
    });

    await this.touchBoard(params.boardId, now);

    return mapBoardCardRow(updated, await this.getCardAttachmentCount(updated.id));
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
      const mappedColumn = mapSpecPhaseStatusToColumn(phase.status);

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
