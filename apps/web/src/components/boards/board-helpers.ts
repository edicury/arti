import {
  type Artifact,
  type BoardCard,
  type BoardCardEvent,
  type BoardColumn,
  type BoardWorkflowConfig,
  CARD_PRIORITIES,
  type CardPriority,
  DEFAULT_COLOR_BY_ROLE,
  getWorkflowLane,
  isTerminalLane,
  resolveBoardWorkflow,
  type UpdateBoardCardRequest,
  type WorkflowLaneColor,
  type WorkflowLaneConfig,
  type WorkflowLaneRole,
} from "@arti/shared";

export interface BoardColumnMeta {
  readonly id: BoardColumn;
  readonly label: string;
  readonly dotClass: string;
  readonly emptyLabel: string;
}

export const BOARD_COLUMN_META: Record<BoardColumn, BoardColumnMeta> = {
  backlog: {
    id: "backlog",
    label: "Backlog",
    dotClass: "bg-zinc-400 dark:bg-zinc-500",
    emptyLabel: "No backlog items",
  },
  ready: {
    id: "ready",
    label: "Ready",
    dotClass: "bg-sky-500",
    emptyLabel: "No ready cards",
  },
  in_progress: {
    id: "in_progress",
    label: "In Progress",
    dotClass: "bg-indigo-500",
    emptyLabel: "Nothing in progress",
  },
  needs_input: {
    id: "needs_input",
    label: "Needs Input",
    dotClass: "bg-amber-500",
    emptyLabel: "No blockers",
  },
  in_review: {
    id: "in_review",
    label: "In Review",
    dotClass: "bg-violet-500",
    emptyLabel: "Nothing in review",
  },
  done: {
    id: "done",
    label: "Done",
    dotClass: "bg-emerald-500",
    emptyLabel: "Nothing completed yet",
  },
};

export const WORKFLOW_LANE_COLOR_DOT_CLASS: Readonly<Record<WorkflowLaneColor, string>> = {
  zinc: "bg-zinc-400 dark:bg-zinc-500",
  sky: "bg-sky-500",
  indigo: "bg-indigo-500",
  amber: "bg-amber-500",
  violet: "bg-violet-500",
  emerald: "bg-emerald-500",
  cyan: "bg-cyan-500",
  rose: "bg-rose-500",
  orange: "bg-orange-500",
};

const WORKFLOW_LANE_EMPTY_LABEL_BY_ROLE: Readonly<Record<WorkflowLaneRole, string>> = {
  backlog: "No backlog items",
  queue: "No ready cards",
  active: "Nothing in progress",
  input_required: "No blockers",
  review: "Nothing in review",
  merge_ready: "Nothing ready to merge",
  deployment: "Nothing deploying",
  terminal: "Nothing completed yet",
  custom: "No cards",
};

export function getWorkflowLaneMeta(lane: WorkflowLaneConfig): BoardColumnMeta {
  const color = lane.color ?? DEFAULT_COLOR_BY_ROLE[lane.role];
  return {
    id: lane.id,
    label: lane.label,
    dotClass: WORKFLOW_LANE_COLOR_DOT_CLASS[color] ?? "bg-zinc-400 dark:bg-zinc-500",
    emptyLabel:
      lane.role === "custom"
        ? `No ${lane.label.toLowerCase()} cards`
        : WORKFLOW_LANE_EMPTY_LABEL_BY_ROLE[lane.role],
  };
}

export function getColumnMeta(
  columnId: string,
  workflow?: BoardWorkflowConfig | null,
): BoardColumnMeta {
  const resolved = resolveBoardWorkflow(workflow);
  const lane = getWorkflowLane(resolved, columnId);
  if (lane !== undefined) {
    return getWorkflowLaneMeta(lane);
  }
  const legacy = BOARD_COLUMN_META[columnId];
  if (legacy !== undefined) {
    return legacy;
  }
  return {
    id: columnId,
    label: columnId,
    dotClass: "bg-zinc-400 dark:bg-zinc-500",
    emptyLabel: "No cards",
  };
}

export function formatLaneRoleBadge(role: WorkflowLaneRole): string | null {
  switch (role) {
    case "queue":
      return "queue";
    case "active":
      return "active";
    case "input_required":
      return "input";
    case "review":
      return "review";
    case "merge_ready":
      return "merge";
    case "deployment":
      return "deploy";
    case "terminal":
      return "done";
    case "backlog":
    case "custom":
      return null;
  }
}

export interface CardPriorityMeta {
  readonly id: CardPriority;
  readonly label: string;
  readonly badgeClass: string;
}

export const CARD_PRIORITY_META: Record<CardPriority, CardPriorityMeta> = {
  p0: {
    id: "p0",
    label: "P0",
    badgeClass:
      "bg-red-100 text-red-700 border border-red-200 dark:bg-red-950/70 dark:text-red-300 dark:border-red-900/70",
  },
  p1: {
    id: "p1",
    label: "P1",
    badgeClass:
      "bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950/70 dark:text-amber-300 dark:border-amber-900/70",
  },
  p2: {
    id: "p2",
    label: "P2",
    badgeClass:
      "bg-zinc-100 text-zinc-700 border border-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700",
  },
  p3: {
    id: "p3",
    label: "P3",
    badgeClass:
      "bg-zinc-50 text-zinc-500 border border-zinc-200/80 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-800",
  },
};

export function formatRelativeTime(iso: string, nowMs: number = Date.now()): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return iso;
  const diffSeconds = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSeconds < 60) return "just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export interface LeaseStatus {
  readonly label: string;
  readonly isStale: boolean;
}

export function formatLeaseRemaining(
  leaseExpiresAt: string | null,
  nowMs: number = Date.now(),
): LeaseStatus | null {
  if (leaseExpiresAt === null) {
    return null;
  }
  const expiresMs = Date.parse(leaseExpiresAt);
  if (Number.isNaN(expiresMs)) {
    return null;
  }
  const remainingSec = Math.floor((expiresMs - nowMs) / 1000);
  if (remainingSec <= 0) {
    return { label: "Stale lease", isStale: true };
  }
  if (remainingSec < 60) {
    return { label: `${remainingSec}s left`, isStale: false };
  }
  const remainingMin = Math.ceil(remainingSec / 60);
  if (remainingMin < 60) {
    return { label: `${remainingMin}m left`, isStale: false };
  }
  const remainingHours = Math.floor(remainingMin / 60);
  const leftoverMin = remainingMin % 60;
  return {
    label: leftoverMin > 0 ? `${remainingHours}h ${leftoverMin}m left` : `${remainingHours}h left`,
    isStale: false,
  };
}

export function isLeaseStale(leaseExpiresAt: string | null, nowMs: number = Date.now()): boolean {
  return formatLeaseRemaining(leaseExpiresAt, nowMs)?.isStale === true;
}

export type AttentionReason = "needs_input" | "in_review" | "stale_lease" | "blocked";

export interface AttentionItem {
  readonly card: BoardCard;
  readonly reason: AttentionReason;
}

const ATTENTION_REASON_RANK: Record<AttentionReason, number> = {
  needs_input: 0,
  in_review: 1,
  stale_lease: 2,
  blocked: 3,
};

const CARD_PRIORITY_RANK: Record<CardPriority, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

export function getAttentionItems(
  cards: readonly BoardCard[],
  nowMs: number = Date.now(),
  workflow?: BoardWorkflowConfig | null,
): AttentionItem[] {
  const resolved = resolveBoardWorkflow(workflow);
  const items: AttentionItem[] = [];
  for (const card of cards) {
    const lane = getWorkflowLane(resolved, card.column);
    const isInputRequired =
      lane?.role === "input_required" || (lane === undefined && card.column === "needs_input");
    const isReview = lane?.role === "review" || (lane === undefined && card.column === "in_review");
    const isActive =
      lane?.role === "active" || (lane === undefined && card.column === "in_progress");

    if (isInputRequired) {
      items.push({ card, reason: "needs_input" });
    } else if (isReview) {
      items.push({ card, reason: "in_review" });
    } else if (isActive && isLeaseStale(card.leaseExpiresAt, nowMs)) {
      items.push({ card, reason: "stale_lease" });
    } else if (!isTerminalLane(resolved, card.column) && card.blocked) {
      items.push({ card, reason: "blocked" });
    }
  }

  items.sort((a, b) => {
    const rankDiff = ATTENTION_REASON_RANK[a.reason] - ATTENTION_REASON_RANK[b.reason];
    if (rankDiff !== 0) return rankDiff;

    const priorityDiff = CARD_PRIORITY_RANK[a.card.priority] - CARD_PRIORITY_RANK[b.card.priority];
    if (priorityDiff !== 0) return priorityDiff;

    const aUpdated = Date.parse(a.card.updatedAt);
    const bUpdated = Date.parse(b.card.updatedAt);
    if (!Number.isNaN(aUpdated) && !Number.isNaN(bUpdated) && aUpdated !== bUpdated) {
      return bUpdated - aUpdated;
    }
    return b.card.updatedAt.localeCompare(a.card.updatedAt);
  });

  return items;
}

export function groupCardsByColumn(
  cards: readonly BoardCard[],
  workflow?: BoardWorkflowConfig | null,
): Record<BoardColumn, BoardCard[]> {
  const resolved = resolveBoardWorkflow(workflow);
  const grouped: Record<BoardColumn, BoardCard[]> = {};
  for (const lane of resolved.lanes) {
    grouped[lane.id] = [];
  }
  for (const card of cards) {
    const bucket = grouped[card.column];
    if (bucket !== undefined) {
      bucket.push(card);
    } else {
      grouped[card.column] = [card];
    }
  }
  for (const column of Object.keys(grouped)) {
    grouped[column]?.sort((a, b) => a.position - b.position);
  }
  return grouped;
}

export function applyOptimisticCardMove(
  cards: readonly BoardCard[],
  cardId: string,
  targetColumn: BoardColumn,
): BoardCard[] {
  return applyOptimisticCardPatch(cards, cardId, { column: targetColumn });
}

export function applyOptimisticCardPatch(
  cards: readonly BoardCard[],
  cardId: string,
  patch: UpdateBoardCardRequest,
): BoardCard[] {
  let nextPosition: number | undefined;
  if (patch.column !== undefined) {
    const targetCards = cards.filter((c) => c.column === patch.column && c.id !== cardId);
    nextPosition = targetCards.length > 0 ? Math.max(...targetCards.map((c) => c.position)) + 1 : 0;
  }

  return cards.map((card) =>
    card.id === cardId
      ? {
          ...card,
          ...(patch.column !== undefined && nextPosition !== undefined
            ? { column: patch.column, position: nextPosition }
            : {}),
          ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        }
      : card,
  );
}

export type BoardGroupBy = "none" | "topic" | "priority" | "agent";

export const BOARD_GROUP_BY_OPTIONS: readonly {
  readonly id: BoardGroupBy;
  readonly label: string;
}[] = [
  { id: "none", label: "Flat" },
  { id: "topic", label: "Topic" },
  { id: "priority", label: "Priority" },
  { id: "agent", label: "Agent" },
];

export const UNCATEGORIZED_SWIMLANE_ID = "__uncategorized__";
export const UNASSIGNED_SWIMLANE_ID = "__unassigned__";

export interface BoardSwimlane {
  readonly id: string;
  readonly label: string;
  readonly cards: readonly BoardCard[];
  readonly doneCount: number;
  readonly needsInputCount: number;
  readonly inProgressCount: number;
}

export function isBoardGroupBy(value: unknown): value is BoardGroupBy {
  return value === "none" || value === "topic" || value === "priority" || value === "agent";
}

function buildSwimlane(
  id: string,
  label: string,
  laneCards: BoardCard[],
  workflow: BoardWorkflowConfig,
): BoardSwimlane {
  const sorted = [...laneCards].sort((a, b) => a.position - b.position);
  let doneCount = 0;
  let needsInputCount = 0;
  let inProgressCount = 0;
  for (const card of sorted) {
    const lane = getWorkflowLane(workflow, card.column);
    if (isTerminalLane(workflow, card.column)) {
      doneCount += 1;
    } else if (
      lane?.role === "input_required" ||
      (lane === undefined && card.column === "needs_input")
    ) {
      needsInputCount += 1;
    } else if (lane?.role === "active" || (lane === undefined && card.column === "in_progress")) {
      inProgressCount += 1;
    }
  }
  return {
    id,
    label,
    cards: sorted,
    doneCount,
    needsInputCount,
    inProgressCount,
  };
}

export function groupCardsIntoSwimlanes(
  cards: readonly BoardCard[],
  groupBy: BoardGroupBy,
  workflow?: BoardWorkflowConfig | null,
): BoardSwimlane[] {
  if (groupBy === "none") {
    return [];
  }

  const resolved = resolveBoardWorkflow(workflow);

  if (groupBy === "topic") {
    const byTopic = new Map<string, { id: string; label: string; cards: BoardCard[] }>();
    const uncategorized: BoardCard[] = [];

    for (const card of cards) {
      const primary = card.tags[0]?.trim() ?? "";
      if (primary.length === 0) {
        uncategorized.push(card);
        continue;
      }
      const key = primary.toLowerCase();
      const existing = byTopic.get(key);
      if (existing !== undefined) {
        existing.cards.push(card);
      } else {
        byTopic.set(key, { id: primary, label: primary, cards: [card] });
      }
    }

    const namedLanes = [...byTopic.values()]
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }))
      .map((entry) => buildSwimlane(entry.id, entry.label, entry.cards, resolved));

    if (uncategorized.length > 0) {
      namedLanes.push(
        buildSwimlane(UNCATEGORIZED_SWIMLANE_ID, "Uncategorized", uncategorized, resolved),
      );
    }
    return namedLanes;
  }

  if (groupBy === "priority") {
    const lanes: BoardSwimlane[] = [];
    for (const priority of CARD_PRIORITIES) {
      const matching = cards.filter((c) => c.priority === priority);
      if (matching.length > 0) {
        lanes.push(buildSwimlane(priority, CARD_PRIORITY_META[priority].label, matching, resolved));
      }
    }
    return lanes;
  }

  // groupBy === "agent"
  const byAgent = new Map<string, BoardCard[]>();
  const unassigned: BoardCard[] = [];

  for (const card of cards) {
    const agent = card.claimedBy?.trim() ?? "";
    if (agent.length === 0) {
      unassigned.push(card);
      continue;
    }
    const existing = byAgent.get(agent);
    if (existing !== undefined) {
      existing.push(card);
    } else {
      byAgent.set(agent, [card]);
    }
  }

  const agentLanes = [...byAgent.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" }))
    .map(([agent, agentCards]) => buildSwimlane(agent, agent, agentCards, resolved));

  if (unassigned.length > 0) {
    agentLanes.push(buildSwimlane(UNASSIGNED_SWIMLANE_ID, "Unassigned", unassigned, resolved));
  }
  return agentLanes;
}

export function getCardSwimlaneId(card: BoardCard, groupBy: BoardGroupBy): string | null {
  if (groupBy === "none") {
    return null;
  }
  if (groupBy === "topic") {
    const primary = card.tags[0]?.trim() ?? "";
    return primary.length > 0 ? primary : UNCATEGORIZED_SWIMLANE_ID;
  }
  if (groupBy === "priority") {
    return card.priority;
  }
  const agent = card.claimedBy?.trim() ?? "";
  return agent.length > 0 ? agent : UNASSIGNED_SWIMLANE_ID;
}

export function buildSwimlaneDropPatch(
  card: BoardCard,
  targetColumn: BoardColumn,
  groupBy: BoardGroupBy,
  targetLaneId: string,
): UpdateBoardCardRequest | null {
  const patch: UpdateBoardCardRequest = {};

  if (card.column !== targetColumn) {
    patch.column = targetColumn;
  }

  if (groupBy === "topic") {
    if (targetLaneId === UNCATEGORIZED_SWIMLANE_ID) {
      if (card.tags.length > 0) {
        patch.tags = [];
      }
    } else {
      const targetTopic = targetLaneId.trim();
      const targetNormalized = targetTopic.toLowerCase();
      const currentNormalized = card.tags[0]?.trim().toLowerCase() ?? "";
      if (targetTopic.length > 0 && currentNormalized !== targetNormalized) {
        const seen = new Set<string>([targetNormalized]);
        const nextTags: string[] = [targetTopic];
        for (const rawTag of card.tags.slice(1)) {
          const trimmed = rawTag.trim();
          const lower = trimmed.toLowerCase();
          if (trimmed.length > 0 && !seen.has(lower)) {
            seen.add(lower);
            nextTags.push(trimmed);
          }
        }
        patch.tags = nextTags;
      }
    }
  } else if (groupBy === "priority") {
    if ((CARD_PRIORITIES as readonly string[]).includes(targetLaneId)) {
      const targetPriority = targetLaneId as CardPriority;
      if (card.priority !== targetPriority) {
        patch.priority = targetPriority;
      }
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export function isSpecArtifact(artifact: Artifact): boolean {
  return artifact.tags.some((tag) => {
    const normalized = tag.toLowerCase();
    return normalized === "arti:specs" || normalized === "spec" || normalized === "specs";
  });
}

export function sortArtifactsForSpecPicker(artifacts: readonly Artifact[]): Artifact[] {
  return [...artifacts].sort((a, b) => {
    const aSpec = isSpecArtifact(a) ? 0 : 1;
    const bSpec = isSpecArtifact(b) ? 0 : 1;
    if (aSpec !== bSpec) return aSpec - bSpec;
    return a.title.localeCompare(b.title);
  });
}

export function formatEventKindLabel(kind: BoardCardEvent["kind"]): string {
  switch (kind) {
    case "comment":
      return "commented";
    case "status_change":
      return "updated status";
    case "claimed":
      return "claimed card";
    case "released":
      return "released claim";
    case "input_requested":
      return "requested input";
    case "input_answered":
      return "answered input";
    case "review_submitted":
      return "submitted for review";
    case "review_decision":
      return "reviewed";
    case "spec_synced":
      return "synced from spec";
    case "attachment_added":
      return "added attachment";
    case "attachment_removed":
      return "removed attachment";
    case "approval_granted":
      return "granted approval";
    case "approval_revoked":
      return "revoked approval";
    case "approval_invalidated":
      return "invalidated approval";
    case "workflow_updated":
      return "updated workflow";
  }
}
