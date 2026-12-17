import {
  type Artifact,
  BOARD_COLUMNS,
  type BoardCard,
  type BoardCardEvent,
  type BoardColumn,
  type CardPriority,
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

export function groupCardsByColumn(cards: readonly BoardCard[]): Record<BoardColumn, BoardCard[]> {
  const grouped: Record<BoardColumn, BoardCard[]> = {
    backlog: [],
    ready: [],
    in_progress: [],
    needs_input: [],
    in_review: [],
    done: [],
  };
  for (const card of cards) {
    grouped[card.column].push(card);
  }
  for (const column of BOARD_COLUMNS) {
    grouped[column].sort((a, b) => a.position - b.position);
  }
  return grouped;
}

export function applyOptimisticCardMove(
  cards: readonly BoardCard[],
  cardId: string,
  targetColumn: BoardColumn,
): BoardCard[] {
  const targetCards = cards.filter((c) => c.column === targetColumn && c.id !== cardId);
  const nextPosition =
    targetCards.length > 0 ? Math.max(...targetCards.map((c) => c.position)) + 1 : 0;

  return cards.map((card) =>
    card.id === cardId
      ? {
          ...card,
          column: targetColumn,
          position: nextPosition,
        }
      : card,
  );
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
  }
}
