import {
  type Artifact,
  BOARD_COLUMNS,
  type BoardCard,
  type BoardColumn,
  type BoardDetailResponse,
  type BoardLaneGroupBy,
  CARD_PRIORITIES,
  type CardPriority,
  getWorkflowLane,
  listWorkflowPresets,
  resolveBoardWorkflow,
  type UpdateBoardCardRequest,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  ExternalLink,
  EyeOff,
  FileCode2,
  Folder as FolderIcon,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppShell } from "../components/AppShell";
import {
  applyOptimisticCardPatch,
  BOARD_GROUP_BY_OPTIONS,
  type BoardGroupBy,
  buildSwimlaneDropPatch,
  CARD_PRIORITY_META,
  formatLaneRoleBadge,
  formatLeaseRemaining,
  getAttentionItems,
  getCardSwimlaneId,
  getWorkflowLaneMeta,
  groupCardsByColumn,
  groupCardsIntoSwimlanes,
  isBoardGroupBy,
  isSpecArtifact,
  sortArtifactsForSpecPicker,
  UNASSIGNED_SWIMLANE_ID,
  UNCATEGORIZED_SWIMLANE_ID,
} from "../components/boards/board-helpers";
import { CardDetailDrawer } from "../components/boards/CardDetailDrawer";
import { InlineInputResolver } from "../components/boards/InlineInputResolver";
import { WorkflowEditorModal } from "../components/boards/WorkflowEditorModal";
import { Badge, Button, cn, Input, Modal, Select, Textarea } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";

export interface BoardDetailPageProps {
  readonly boardId: string;
}

function readStoredGroupBy(boardId: string): BoardGroupBy {
  try {
    const stored = window.localStorage.getItem(`arti.board.groupBy.${boardId}`);
    return isBoardGroupBy(stored) ? stored : "none";
  } catch {
    return "none";
  }
}

function writeStoredGroupBy(boardId: string, groupBy: BoardGroupBy): void {
  try {
    window.localStorage.setItem(`arti.board.groupBy.${boardId}`, groupBy);
  } catch {
    // Ignore storage errors (private browsing, quota, or non-browser environments)
  }
}

export function BoardDetailPage({ boardId }: BoardDetailPageProps) {
  const { authMode, isLoading: authLoading, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Interactive UI states that pause 4s live polling
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<BoardColumn | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{
    readonly laneId: string;
    readonly column: BoardColumn;
  } | null>(null);
  const [focusedInputs, setFocusedInputs] = useState(0);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [newCardModalOpen, setNewCardModalOpen] = useState(false);
  const [specModalOpen, setSpecModalOpen] = useState(false);
  const [workflowModalOpen, setWorkflowModalOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);

  // Swimlane grouping, collapse & soft-delete state
  const [groupBy, setGroupBy] = useState<BoardGroupBy>(() => readStoredGroupBy(boardId));
  const [collapsedLaneIds, setCollapsedLaneIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteLaneId, setConfirmDeleteLaneId] = useState<string | null>(null);
  const [hiddenLanesOpen, setHiddenLanesOpen] = useState(false);
  const [restoringLaneId, setRestoringLaneId] = useState<string | null>(null);
  const hiddenLanesRef = useRef<HTMLDivElement | null>(null);

  // Needs-attention navigator state
  const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
  const [attentionCursorId, setAttentionCursorId] = useState<string | null>(null);
  const spotlightTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  // Header edit & toast state
  const [draftTitle, setDraftTitle] = useState("");
  const [syncBanner, setSyncBanner] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);
  const [selectedSpecId, setSelectedSpecId] = useState("");

  // Quick-add per column (or swimlane cell) state
  const [quickAddTarget, setQuickAddTarget] = useState<{
    readonly column: BoardColumn;
    readonly laneId: string | null;
  } | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState("");

  // New Card modal form state
  const [newCardTitle, setNewCardTitle] = useState("");
  const [newCardDesc, setNewCardDesc] = useState("");
  const [newCardColumn, setNewCardColumn] = useState<BoardColumn>("ready");
  const [newCardPriority, setNewCardPriority] = useState<CardPriority>("p2");
  const [newCardTags, setNewCardTags] = useState("");
  const [newCardError, setNewCardError] = useState<string | null>(null);

  // Per-card inline review feedback state
  const [feedbackCardId, setFeedbackCardId] = useState<string | null>(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && authMode === "multi-user" && !isAuthenticated) {
      void navigate({ to: "/login", replace: true });
    }
  }, [authLoading, authMode, isAuthenticated, navigate]);

  useEffect(() => {
    setGroupBy(readStoredGroupBy(boardId));
    setCollapsedLaneIds(new Set());
    setConfirmDeleteLaneId(null);
    setHiddenLanesOpen(false);
    setFocusedCardId(null);
    setAttentionCursorId(null);
  }, [boardId]);

  useEffect(() => {
    return () => {
      if (spotlightTimerRef.current !== null) {
        window.clearTimeout(spotlightTimerRef.current);
      }
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleInputFocusChange = useCallback((focused: boolean): void => {
    setFocusedInputs((prev) => Math.max(0, prev + (focused ? 1 : -1)));
  }, []);

  const isPollingPaused =
    draggingCardId !== null ||
    focusedInputs > 0 ||
    selectedCardId !== null ||
    newCardModalOpen ||
    specModalOpen ||
    workflowModalOpen ||
    editingTitle ||
    quickAddTarget !== null ||
    feedbackCardId !== null ||
    confirmDeleteLaneId !== null;

  const queryEnabled = !authLoading && (authMode === "local" || isAuthenticated);
  const activeLaneGroupBy: BoardLaneGroupBy | null = groupBy === "none" ? null : groupBy;

  const boardQuery = useQuery({
    queryKey: ["board", boardId],
    queryFn: () => apiClient.getBoard(boardId),
    enabled: queryEnabled,
    refetchInterval: isPollingPaused ? false : 4_000,
  });

  const deletedLanesQuery = useQuery({
    queryKey: ["board-deleted-lanes", boardId, activeLaneGroupBy],
    queryFn: () => {
      if (activeLaneGroupBy === null) {
        return Promise.resolve({ items: [] });
      }
      return apiClient.listDeletedBoardLanes(boardId, activeLaneGroupBy);
    },
    enabled: queryEnabled && activeLaneGroupBy !== null,
    refetchInterval: isPollingPaused ? false : 4_000,
  });
  const deletedLaneItems = deletedLanesQuery.data?.items ?? [];

  useEffect(() => {
    if (hiddenLanesOpen && deletedLaneItems.length === 0) {
      setHiddenLanesOpen(false);
    }
  }, [hiddenLanesOpen, deletedLaneItems.length]);

  useEffect(() => {
    if (!hiddenLanesOpen) return;

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null;
      if (
        hiddenLanesRef.current !== null &&
        target !== null &&
        !hiddenLanesRef.current.contains(target)
      ) {
        setHiddenLanesOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setHiddenLanesOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [hiddenLanesOpen]);

  const foldersQuery = useQuery({
    queryKey: ["folders"],
    queryFn: () => apiClient.listFolders(),
    enabled: queryEnabled,
  });

  const artifactsQuery = useQuery({
    queryKey: ["artifacts", "board-linker"],
    queryFn: () => apiClient.listArtifacts({ limit: 100, sort: "updatedAt", order: "desc" }),
    enabled: queryEnabled,
  });

  const board = boardQuery.data?.board ?? null;
  const cards = boardQuery.data?.cards ?? [];
  const workspaceArtifacts = artifactsQuery.data?.items ?? [];
  const resolvedWorkflow = useMemo(() => resolveBoardWorkflow(board?.workflow), [board?.workflow]);
  const workflowLanes = resolvedWorkflow.lanes;
  const workflowPresets = useMemo(() => listWorkflowPresets(), []);

  const workflowHeaderBadge = useMemo(() => {
    if (board === null) return null;
    const isNonDefaultPreset = resolvedWorkflow.presetId !== "default";
    const mergeMode = resolvedWorkflow.operationalPolicy.merge.mode;
    const deployMode = resolvedWorkflow.operationalPolicy.deploy.mode;
    const hasCustomAutonomy = mergeMode !== "human_only" || deployMode !== "human_only";
    if (!isNonDefaultPreset && !hasCustomAutonomy) {
      return null;
    }
    const presetName =
      resolvedWorkflow.presetId !== null
        ? (workflowPresets.find((p) => p.id === resolvedWorkflow.presetId)?.name ??
          resolvedWorkflow.presetId)
        : "Custom Workflow";
    const shortMode = (mode: string) =>
      mode === "agent_autonomous"
        ? "auto"
        : mode === "agent_with_gates"
          ? "gated"
          : mode === "disabled"
            ? "off"
            : "human";
    return `${presetName} · merge:${shortMode(mergeMode)} deploy:${shortMode(deployMode)}`;
  }, [board, resolvedWorkflow, workflowPresets]);

  const artifactMap = useMemo(() => {
    const map = new Map<string, Artifact>();
    for (const art of workspaceArtifacts) {
      map.set(art.id, art);
    }
    return map;
  }, [workspaceArtifacts]);

  const cardById = useMemo(() => {
    const map = new Map<string, BoardCard>();
    for (const card of cards) {
      map.set(card.id, card);
    }
    return map;
  }, [cards]);

  const specPickerArtifacts = useMemo(
    () => sortArtifactsForSpecPicker(workspaceArtifacts),
    [workspaceArtifacts],
  );

  const folderName = useMemo(() => {
    if (board?.folderId === null || board?.folderId === undefined) return null;
    return foldersQuery.data?.items.find((f) => f.id === board.folderId)?.name ?? null;
  }, [board?.folderId, foldersQuery.data?.items]);

  const cardsByColumn = useMemo(
    () => groupCardsByColumn(cards, resolvedWorkflow),
    [cards, resolvedWorkflow],
  );

  const swimlanes = useMemo(
    () => groupCardsIntoSwimlanes(cards, groupBy, resolvedWorkflow),
    [cards, groupBy, resolvedWorkflow],
  );

  const attentionItems = useMemo(
    () => getAttentionItems(cards, undefined, resolvedWorkflow),
    [cards, resolvedWorkflow],
  );

  const attentionCursorIndex = useMemo(() => {
    if (attentionCursorId === null) return -1;
    return attentionItems.findIndex((item) => item.card.id === attentionCursorId);
  }, [attentionItems, attentionCursorId]);

  const attentionBreakdown = useMemo(() => {
    let needsInput = 0;
    let inReview = 0;
    let staleLease = 0;
    let blockedCount = 0;
    for (const item of attentionItems) {
      if (item.reason === "needs_input") needsInput += 1;
      else if (item.reason === "in_review") inReview += 1;
      else if (item.reason === "stale_lease") staleLease += 1;
      else blockedCount += 1;
    }
    const parts: string[] = [];
    if (needsInput > 0) parts.push(`${needsInput} needs input`);
    if (inReview > 0) parts.push(`${inReview} in review`);
    if (staleLease > 0) {
      parts.push(`${staleLease} stale ${staleLease === 1 ? "lease" : "leases"}`);
    }
    if (blockedCount > 0) parts.push(`${blockedCount} blocked`);
    return parts.join(" · ");
  }, [attentionItems]);

  const jumpToAttentionItem = useCallback(
    (direction: "next" | "prev"): void => {
      if (attentionItems.length === 0) return;

      const currentIdx =
        attentionCursorId !== null
          ? attentionItems.findIndex((item) => item.card.id === attentionCursorId)
          : -1;
      const nextIdx =
        currentIdx === -1
          ? direction === "next"
            ? 0
            : attentionItems.length - 1
          : direction === "next"
            ? (currentIdx + 1) % attentionItems.length
            : (currentIdx - 1 + attentionItems.length) % attentionItems.length;

      const target = attentionItems[nextIdx];
      if (target === undefined) return;

      if (groupBy !== "none") {
        const laneId = getCardSwimlaneId(target.card, groupBy);
        if (laneId !== null) {
          setCollapsedLaneIds((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set(prev);
            let changed = next.delete(laneId);
            if (!changed && groupBy === "topic") {
              const lower = laneId.toLowerCase();
              for (const id of prev) {
                if (id.toLowerCase() === lower) {
                  next.delete(id);
                  changed = true;
                }
              }
            }
            return changed ? next : prev;
          });
        }
      }

      const targetCardId = target.card.id;
      setFocusedCardId(targetCardId);
      setAttentionCursorId(targetCardId);

      if (spotlightTimerRef.current !== null) {
        window.clearTimeout(spotlightTimerRef.current);
      }
      spotlightTimerRef.current = window.setTimeout(() => {
        spotlightTimerRef.current = null;
        setFocusedCardId((current) => (current === targetCardId ? null : current));
      }, 2800);

      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
      const scrollToCard = (retriesLeft: number): void => {
        scrollRafRef.current = window.requestAnimationFrame(() => {
          scrollRafRef.current = null;
          const selector = `[data-board-card-id="${targetCardId.replace(/"/g, '\\"')}"]`;
          const el = document.querySelector<HTMLElement>(selector);
          if (el !== null) {
            el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
          } else if (retriesLeft > 0) {
            scrollToCard(retriesLeft - 1);
          }
        });
      };
      scrollToCard(1);
    },
    [attentionItems, attentionCursorId, groupBy],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "]" && event.key !== "[") return;
      if (attentionItems.length === 0) return;

      const target = event.target as HTMLElement | null;
      if (target !== null) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
      }

      event.preventDefault();
      jumpToAttentionItem(event.key === "]" ? "next" : "prev");
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [attentionItems.length, jumpToAttentionItem]);

  const allLanesCollapsed =
    swimlanes.length > 0 && swimlanes.every((lane) => collapsedLaneIds.has(lane.id));

  const selectedCard = useMemo(
    () => (selectedCardId !== null ? cards.find((c) => c.id === selectedCardId) : undefined),
    [cards, selectedCardId],
  );

  const invalidateBoardQueries = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ["board", boardId] });
    void queryClient.invalidateQueries({ queryKey: ["boards"] });
    void queryClient.invalidateQueries({ queryKey: ["boards-inbox"] });
  }, [queryClient, boardId]);

  // Mutations

  const updateBoardTitleMutation = useMutation({
    mutationFn: (title: string) => apiClient.updateBoard(boardId, { title }),
    onSuccess: () => {
      setEditingTitle(false);
      invalidateBoardQueries();
    },
  });

  const syncSpecMutation = useMutation({
    mutationFn: (specArtifactId?: string) => apiClient.syncBoardFromSpec(boardId, specArtifactId),
    onSuccess: (res) => {
      setSpecModalOpen(false);
      setSyncBanner({
        kind: "success",
        message: `Synced ${res.syncedCount} spec phase${res.syncedCount === 1 ? "" : "s"} (${res.createdCount} created, ${res.updatedCount} updated).`,
      });
      invalidateBoardQueries();
    },
    onError: (err) => {
      setSyncBanner({
        kind: "error",
        message: err instanceof ApiClientError ? err.message : "Failed to sync from spec artifact.",
      });
    },
  });

  const createCardMutation = useMutation({
    mutationFn: (input: Parameters<typeof apiClient.createBoardCard>[1]) =>
      apiClient.createBoardCard(boardId, input),
    onSuccess: () => {
      setNewCardModalOpen(false);
      setNewCardTitle("");
      setNewCardDesc("");
      setNewCardTags("");
      setNewCardError(null);
      setQuickAddTarget(null);
      setQuickAddTitle("");
      invalidateBoardQueries();
    },
    onError: (err) => {
      setNewCardError(err instanceof ApiClientError ? err.message : "Failed to create card");
    },
  });

  const moveCardMutation = useMutation({
    mutationFn: ({
      cardId,
      patch,
    }: {
      readonly cardId: string;
      readonly patch: UpdateBoardCardRequest;
    }) => apiClient.updateBoardCard(boardId, cardId, patch),
    onMutate: async ({ cardId, patch }) => {
      await queryClient.cancelQueries({ queryKey: ["board", boardId] });
      const previous = queryClient.getQueryData<BoardDetailResponse>(["board", boardId]);
      if (previous !== undefined) {
        queryClient.setQueryData<BoardDetailResponse>(["board", boardId], {
          ...previous,
          cards: applyOptimisticCardPatch(previous.cards, cardId, patch),
        });
      }
      return { previous };
    },
    onError: (err, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(["board", boardId], context.previous);
      }
      setSyncBanner({
        kind: "error",
        message:
          err instanceof ApiClientError ? err.message : "Move blocked by board workflow policy.",
      });
    },
    onSettled: () => {
      invalidateBoardQueries();
    },
  });

  const releaseCardMutation = useMutation({
    mutationFn: (cardId: string) => {
      setBusyCardId(cardId);
      return apiClient.releaseBoardCard(boardId, cardId, {
        requeue: true,
        reason: "Released stale lease from Studio",
      });
    },
    onSettled: () => {
      setBusyCardId(null);
      invalidateBoardQueries();
    },
  });

  const answerCardInputMutation = useMutation({
    mutationFn: ({ cardId, answer }: { readonly cardId: string; readonly answer: string }) => {
      setBusyCardId(cardId);
      return apiClient.answerBoardCardInput(boardId, cardId, {
        answer,
        answeredBy: user?.name || user?.email || "Human",
      });
    },
    onSettled: () => {
      setBusyCardId(null);
      invalidateBoardQueries();
    },
  });

  const reviewDecisionMutation = useMutation({
    mutationFn: ({
      cardId,
      decision,
      feedback,
    }: {
      readonly cardId: string;
      readonly decision: "approve" | "request_changes";
      readonly feedback?: string;
    }) => {
      setBusyCardId(cardId);
      return apiClient.submitBoardCardReviewDecision(boardId, cardId, {
        decision,
        ...(feedback !== undefined && feedback.trim().length > 0
          ? { feedback: feedback.trim() }
          : {}),
        reviewerName: user?.name || user?.email || "Human",
      });
    },
    onSuccess: () => {
      setFeedbackCardId(null);
      setFeedbackText("");
    },
    onSettled: () => {
      setBusyCardId(null);
      invalidateBoardQueries();
    },
  });

  const softDeleteLaneMutation = useMutation({
    mutationFn: ({
      laneGroupBy,
      laneId,
    }: {
      readonly laneGroupBy: BoardLaneGroupBy;
      readonly laneId: string;
      readonly cardIds: ReadonlySet<string>;
    }) => apiClient.softDeleteBoardLane(boardId, { groupBy: laneGroupBy, laneId }),
    onMutate: async ({ cardIds }) => {
      await queryClient.cancelQueries({ queryKey: ["board", boardId] });
      const previous = queryClient.getQueryData<BoardDetailResponse>(["board", boardId]);
      if (previous !== undefined) {
        queryClient.setQueryData<BoardDetailResponse>(["board", boardId], {
          ...previous,
          cards: previous.cards.filter((card) => !cardIds.has(card.id)),
        });
      }
      return { previous };
    },
    onError: (err, _vars, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(["board", boardId], context.previous);
      }
      setSyncBanner({
        kind: "error",
        message: err instanceof ApiClientError ? err.message : "Failed to delete lane.",
      });
    },
    onSuccess: (_res, vars) => {
      setConfirmDeleteLaneId(null);
      setSelectedCardId((current) =>
        current !== null && vars.cardIds.has(current) ? null : current,
      );
    },
    onSettled: (_data, _err, vars) => {
      invalidateBoardQueries();
      void queryClient.invalidateQueries({
        queryKey: ["board-deleted-lanes", boardId, vars.laneGroupBy],
      });
    },
  });

  const restoreLaneMutation = useMutation({
    mutationFn: ({
      laneGroupBy,
      laneId,
    }: {
      readonly laneGroupBy: BoardLaneGroupBy;
      readonly laneId: string;
    }) => {
      setRestoringLaneId(laneId);
      return apiClient.restoreBoardLane(boardId, { groupBy: laneGroupBy, laneId });
    },
    onSuccess: (_res, vars) => {
      const remaining = deletedLaneItems.filter((item) => item.laneId !== vars.laneId);
      if (remaining.length === 0) {
        setHiddenLanesOpen(false);
      }
    },
    onSettled: (_data, _err, vars) => {
      setRestoringLaneId(null);
      invalidateBoardQueries();
      void queryClient.invalidateQueries({
        queryKey: ["board-deleted-lanes", boardId, vars.laneGroupBy],
      });
    },
  });

  // Handlers

  const handleSaveBoardTitle = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = draftTitle.trim();
    if (trimmed.length === 0 || trimmed === board?.title) {
      setEditingTitle(false);
      return;
    }
    updateBoardTitleMutation.mutate(trimmed);
  };

  const handleSyncSpecClick = (): void => {
    if (board === null) return;
    setSyncBanner(null);
    if (board.specArtifactId !== null) {
      syncSpecMutation.mutate(undefined);
    } else {
      setSelectedSpecId(specPickerArtifacts[0]?.id ?? "");
      setSpecModalOpen(true);
    }
  };

  const handleGroupByChange = (next: BoardGroupBy): void => {
    setGroupBy(next);
    setCollapsedLaneIds(new Set());
    setConfirmDeleteLaneId(null);
    setHiddenLanesOpen(false);
    setQuickAddTarget(null);
    setQuickAddTitle("");
    writeStoredGroupBy(boardId, next);
  };

  const toggleLaneCollapsed = (laneId: string): void => {
    setCollapsedLaneIds((prev) => {
      const next = new Set(prev);
      if (next.has(laneId)) {
        next.delete(laneId);
      } else {
        next.add(laneId);
      }
      return next;
    });
  };

  const toggleAllLanesCollapsed = (): void => {
    if (allLanesCollapsed) {
      setCollapsedLaneIds(new Set());
    } else {
      setCollapsedLaneIds(new Set(swimlanes.map((lane) => lane.id)));
    }
  };

  const handleQuickAddSubmit = (
    event: FormEvent<HTMLFormElement>,
    column: BoardColumn,
    laneId: string | null = null,
  ): void => {
    event.preventDefault();
    const trimmed = quickAddTitle.trim();
    if (trimmed.length === 0) return;

    const priority: CardPriority =
      groupBy === "priority" &&
      laneId !== null &&
      (CARD_PRIORITIES as readonly string[]).includes(laneId)
        ? (laneId as CardPriority)
        : "p2";
    const tags =
      groupBy === "topic" && laneId !== null && laneId !== UNCATEGORIZED_SWIMLANE_ID
        ? [laneId]
        : undefined;

    createCardMutation.mutate({
      title: trimmed,
      column,
      priority,
      ...(tags !== undefined ? { tags } : {}),
    });
  };

  const handleNewCardSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (newCardTitle.trim().length === 0) {
      setNewCardError("Title is required");
      return;
    }
    const tags = newCardTags
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    createCardMutation.mutate({
      title: newCardTitle.trim(),
      ...(newCardDesc.trim().length > 0 ? { description: newCardDesc.trim() } : {}),
      column: newCardColumn,
      priority: newCardPriority,
      ...(tags.length > 0 ? { tags } : {}),
    });
  };

  const handleDragStart = (event: DragEvent<HTMLElement>, card: BoardCard): void => {
    event.dataTransfer.setData("text/plain", card.id);
    event.dataTransfer.effectAllowed = "move";
    setDraggingCardId(card.id);
  };

  const handleDragEnd = (): void => {
    setDraggingCardId(null);
    setDragOverColumn(null);
    setDragOverCell(null);
  };

  const handleColumnDragOver = (event: DragEvent<HTMLElement>, column: BoardColumn): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverColumn !== column) {
      setDragOverColumn(column);
    }
  };

  const handleColumnDrop = (event: DragEvent<HTMLElement>, targetColumn: BoardColumn): void => {
    event.preventDefault();
    const cardId = event.dataTransfer.getData("text/plain") || draggingCardId;
    setDraggingCardId(null);
    setDragOverColumn(null);
    if (!cardId) return;
    const existing = cards.find((c) => c.id === cardId);
    if (existing === undefined || existing.column === targetColumn) return;
    moveCardMutation.mutate({ cardId, patch: { column: targetColumn } });
  };

  const handleSwimlaneCellDragOver = (
    event: DragEvent<HTMLElement>,
    laneId: string,
    column: BoardColumn,
  ): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverCell?.laneId !== laneId || dragOverCell?.column !== column) {
      setDragOverCell({ laneId, column });
    }
  };

  const handleSwimlaneCellDrop = (
    event: DragEvent<HTMLElement>,
    laneId: string,
    targetColumn: BoardColumn,
  ): void => {
    event.preventDefault();
    const cardId = event.dataTransfer.getData("text/plain") || draggingCardId;
    setDraggingCardId(null);
    setDragOverCell(null);
    if (!cardId) return;
    const existing = cards.find((c) => c.id === cardId);
    if (existing === undefined) return;
    const patch = buildSwimlaneDropPatch(existing, targetColumn, groupBy, laneId);
    if (patch === null) return;
    moveCardMutation.mutate({ cardId, patch });
  };

  const renderCard = (card: BoardCard) => {
    const lease = formatLeaseRemaining(card.leaseExpiresAt);
    const isBusy = busyCardId === card.id;
    const cardLane = getWorkflowLane(resolvedWorkflow, card.column);
    const isNeedsInput =
      cardLane?.role === "input_required" ||
      (cardLane === undefined && card.column === "needs_input");
    const isInProgress =
      cardLane?.role === "active" || (cardLane === undefined && card.column === "in_progress");
    const isInReview =
      cardLane?.role === "review" || (cardLane === undefined && card.column === "in_review");
    const isFocused = focusedCardId === card.id;
    const trimmedBlockedReason = card.blockedReason?.trim() ?? "";
    const firstBlockerId = card.blockedByCardIds[0];
    const firstBlockerLabel =
      firstBlockerId !== undefined ? (cardById.get(firstBlockerId)?.title ?? firstBlockerId) : null;
    const extraBlockerCount = Math.max(0, card.blockedByCardIds.length - 1);
    const blockedCalloutParts: string[] = [];
    if (trimmedBlockedReason.length > 0) {
      blockedCalloutParts.push(trimmedBlockedReason);
    }
    if (firstBlockerLabel !== null) {
      blockedCalloutParts.push(
        `Blocked by: ${firstBlockerLabel}${extraBlockerCount > 0 ? ` +${extraBlockerCount} more` : ""}`,
      );
    }
    const blockedCalloutText = blockedCalloutParts.join(" · ");

    return (
      <article
        key={card.id}
        data-board-card-id={card.id}
        draggable
        onDragStart={(e) => handleDragStart(e, card)}
        onDragEnd={handleDragEnd}
        className={cn(
          "group rounded-lg border bg-white p-3 text-left shadow-2xs transition-all hover:border-zinc-400 dark:bg-zinc-950 dark:hover:border-zinc-600",
          draggingCardId === card.id && "opacity-45",
          isFocused
            ? "border-amber-400 ring-2 ring-amber-400 dark:border-amber-400 dark:ring-amber-400/90 shadow-[0_0_0_4px_rgba(245,158,11,0.18)] transition-shadow duration-300"
            : isNeedsInput
              ? "border-amber-400/80 ring-1 ring-amber-400/30 dark:border-amber-500/60 dark:ring-amber-500/20"
              : card.blocked
                ? "border-red-300/90 dark:border-red-500/40"
                : "border-zinc-200 dark:border-zinc-800",
        )}
      >
        <button
          type="button"
          onClick={() => setSelectedCardId(card.id)}
          className="block w-full text-left cursor-pointer"
        >
          {/* Top metadata row: priority + blocked + tags + counts */}
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                  CARD_PRIORITY_META[card.priority].badgeClass,
                )}
              >
                {CARD_PRIORITY_META[card.priority].label}
              </span>
              {card.blocked && (
                <span className="inline-flex items-center gap-0.5 rounded border border-red-200 bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:border-red-900/70 dark:bg-red-950/70 dark:text-red-300">
                  <Ban className="h-2.5 w-2.5" />
                  <span>Blocked</span>
                </span>
              )}
              {card.tags.slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  className="max-w-[90px] truncate rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800/90 dark:text-zinc-400"
                >
                  {tag}
                </span>
              ))}
              {card.tags.length > 2 && (
                <span className="font-mono text-[10px] text-zinc-400">+{card.tags.length - 2}</span>
              )}
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
              {(card.attachmentCount ?? 0) > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 rounded bg-zinc-100 px-1 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  title={`${card.attachmentCount} attachment${card.attachmentCount === 1 ? "" : "s"}`}
                >
                  <Paperclip className="h-2.5 w-2.5" />
                  {card.attachmentCount}
                </span>
              )}
              {card.linkedArtifactIds.length > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 rounded bg-zinc-100 px-1 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  title={`${card.linkedArtifactIds.length} linked Arti artifact(s)`}
                >
                  <FileCode2 className="h-2.5 w-2.5" />
                  {card.linkedArtifactIds.length}
                </span>
              )}
              {card.externalLinks.length > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 rounded bg-zinc-100 px-1 py-0.5 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                  title={`${card.externalLinks.length} external link(s)`}
                >
                  <Link2 className="h-2.5 w-2.5" />
                  {card.externalLinks.length}
                </span>
              )}
            </div>
          </div>

          {/* Title */}
          <p className="text-sm font-medium leading-snug text-zinc-950 group-hover:underline dark:text-zinc-50">
            {card.title}
          </p>
        </button>

        {/* Blocked reason / dependency callout strip */}
        {card.blocked && blockedCalloutText.length > 0 && (
          <div
            title={blockedCalloutText}
            className="mt-2 flex items-center gap-1.5 rounded-md border border-red-200/90 bg-red-50/70 px-2 py-1 text-[11px] text-red-700 dark:border-red-900/50 dark:bg-red-950/35 dark:text-red-300"
          >
            <Ban className="h-3 w-3 shrink-0" />
            <span className="truncate">{blockedCalloutText}</span>
          </div>
        )}

        {/* In Progress agent claim & lease */}
        {isInProgress && (
          <div className="mt-2.5 space-y-1.5 rounded-md border border-zinc-200/80 bg-zinc-50/80 p-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/70">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-zinc-800 dark:text-zinc-200">
                <Loader2 className="h-3 w-3 animate-spin text-indigo-500" />
                <span className="truncate max-w-[130px]">{card.claimedBy ?? "Working"}</span>
              </span>

              {lease !== null && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium",
                    lease.isStale
                      ? "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                      : "text-zinc-500 dark:text-zinc-400",
                  )}
                >
                  <Clock className="h-2.5 w-2.5" />
                  <span>{lease.label}</span>
                </span>
              )}
            </div>

            {card.progressNote !== null && card.progressNote.length > 0 && (
              <p className="line-clamp-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                {card.progressNote}
              </p>
            )}

            {lease?.isStale && (
              <div className="pt-0.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={(e) => {
                    e.stopPropagation();
                    releaseCardMutation.mutate(card.id);
                  }}
                  className="h-6 border-amber-300 px-2 text-[11px] text-amber-800 hover:bg-amber-50 dark:border-amber-600/50 dark:text-amber-300 dark:hover:bg-amber-950/50"
                >
                  <Unlock className="h-3 w-3" />
                  <span>Release</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Needs Input inline resolver */}
        {isNeedsInput && card.inputRequest !== null && (
          <div className="mt-2.5 space-y-2 rounded-md border border-amber-200/90 bg-amber-50/70 p-2.5 dark:border-amber-500/30 dark:bg-amber-950/30">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {card.claimedBy !== null ? `${card.claimedBy} asks:` : "Needs Input"}
              </span>
            </div>
            <p className="text-xs leading-snug text-zinc-900 dark:text-zinc-100">
              {card.inputRequest.question}
            </p>
            <InlineInputResolver
              inputRequest={card.inputRequest}
              isSubmitting={isBusy}
              compact
              onFocusChange={handleInputFocusChange}
              onSubmit={(answer) => answerCardInputMutation.mutate({ cardId: card.id, answer })}
            />
          </div>
        )}

        {/* In Review deliverables & inline Approve / Request Changes */}
        {isInReview && (
          <div className="mt-2.5 space-y-2 border-t border-zinc-100 pt-2 dark:border-zinc-800/80">
            {(card.linkedArtifactIds.length > 0 || card.externalLinks.length > 0) && (
              <div className="flex flex-wrap gap-1">
                {card.linkedArtifactIds.map((artId) => {
                  const art = artifactMap.get(artId);
                  return (
                    <a
                      key={artId}
                      href={`/a/${encodeURIComponent(artId)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex max-w-full items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700 hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-500"
                    >
                      <FileCode2 className="h-3 w-3 shrink-0" />
                      <span className="truncate">{art?.title ?? artId}</span>
                      <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" />
                    </a>
                  );
                })}
                {card.externalLinks.map((link) => (
                  <a
                    key={`${link.label}:${link.url}`}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex max-w-full items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700 hover:border-zinc-400 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-500"
                  >
                    <Link2 className="h-3 w-3 shrink-0" />
                    <span className="truncate">{link.label}</span>
                    <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" />
                  </a>
                ))}
              </div>
            )}

            {feedbackCardId === card.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  reviewDecisionMutation.mutate({
                    cardId: card.id,
                    decision: "request_changes",
                    feedback: feedbackText,
                  });
                }}
                className="space-y-1.5"
              >
                <textarea
                  rows={2}
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  placeholder="What needs changes?"
                  aria-label="Review feedback"
                  className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-900 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      setFeedbackCardId(null);
                      setFeedbackText("");
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    disabled={isBusy}
                    className="h-6 px-2 text-[11px]"
                  >
                    Send to Ready
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  disabled={isBusy}
                  onClick={() =>
                    reviewDecisionMutation.mutate({
                      cardId: card.id,
                      decision: "approve",
                    })
                  }
                  className="h-7 flex-1 bg-emerald-600 px-2 text-[11px] text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:text-white dark:hover:bg-emerald-500"
                >
                  <Check className="h-3 w-3" />
                  <span>Approve</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => {
                    setFeedbackCardId(card.id);
                    setFeedbackText("");
                  }}
                  className="h-7 flex-1 px-2 text-[11px]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Changes</span>
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Subtle agent footer for non-in_progress claimed cards */}
        {!isInProgress && !isNeedsInput && card.claimedBy !== null && (
          <div className="mt-2 flex items-center gap-1 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
            <Bot className="h-3 w-3" />
            <span className="truncate">{card.claimedBy}</span>
          </div>
        )}
      </article>
    );
  };

  const renderQuickAddForm = (column: BoardColumn, laneId: string | null) => (
    <form
      onSubmit={(e) => handleQuickAddSubmit(e, column, laneId)}
      className="rounded-lg border border-zinc-300 bg-white p-2.5 shadow-xs dark:border-zinc-700 dark:bg-zinc-950"
    >
      <Input
        value={quickAddTitle}
        onChange={(e) => setQuickAddTitle(e.target.value)}
        placeholder="Card title…"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setQuickAddTarget(null);
            setQuickAddTitle("");
          }
        }}
        className="h-8 text-xs"
      />
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => {
            setQuickAddTarget(null);
            setQuickAddTitle("");
          }}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="h-7 px-2.5 text-xs"
          disabled={quickAddTitle.trim().length === 0 || createCardMutation.isPending}
        >
          Add
        </Button>
      </div>
    </form>
  );

  return (
    <AppShell fullBleed>
      {/* Board Header */}
      <div className="relative z-30 border-b border-zinc-200 bg-white/90 px-4 py-3 backdrop-blur-xs sm:px-6 dark:border-zinc-800 dark:bg-zinc-950/90">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Link
              to="/boards"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Boards</span>
            </Link>
            <span className="text-zinc-300 dark:text-zinc-700">/</span>

            {editingTitle ? (
              <form onSubmit={handleSaveBoardTitle} className="flex items-center gap-1.5">
                <Input
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="h-8 w-64 text-sm font-semibold"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={updateBoardTitleMutation.isPending}
                >
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingTitle(false)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (board !== null) {
                    setDraftTitle(board.title);
                    setEditingTitle(true);
                  }
                }}
                title="Click to rename board"
                className="group inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <h1 className="truncate text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {board?.title ?? (boardQuery.isLoading ? "Loading board…" : "Board")}
                </h1>
                <Pencil className="h-3.5 w-3.5 shrink-0 text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            )}

            {folderName !== null && (
              <Badge variant="outline" className="gap-1 text-[11px]">
                <FolderIcon className="h-3 w-3" />
                <span>{folderName}</span>
              </Badge>
            )}

            {workflowHeaderBadge !== null && (
              <Badge
                variant="outline"
                className="gap-1.5 border-indigo-200 bg-indigo-50/70 font-mono text-[10px] text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/40 dark:text-indigo-300"
                title="Board workflow & operational autonomy policy"
              >
                <ShieldCheck className="h-3 w-3" />
                <span>{workflowHeaderBadge}</span>
              </Badge>
            )}

            <Badge
              variant="secondary"
              className="gap-1.5 font-mono text-[11px]"
              title={
                isPollingPaused
                  ? "Live polling paused while editing or dragging"
                  : "Refreshing every 4 seconds"
              }
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  isPollingPaused ? "bg-zinc-400" : "animate-pulse bg-emerald-500",
                )}
              />
              <span>{isPollingPaused ? "Paused" : "Live"}</span>
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {board !== null &&
              (attentionItems.length > 0 ? (
                <fieldset
                  aria-label="Needs attention navigator"
                  className="m-0 inline-flex items-center overflow-hidden rounded-lg border border-amber-300/80 bg-amber-50/80 p-0 shadow-2xs dark:border-amber-500/35 dark:bg-amber-950/35"
                >
                  <div
                    title={attentionBreakdown}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200"
                  >
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
                    </span>
                    <span>Needs attention</span>
                    <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-amber-900 dark:bg-amber-500/25 dark:text-amber-200">
                      {attentionItems.length}
                    </span>
                  </div>

                  <div className="flex items-center border-l border-amber-300/70 dark:border-amber-500/30">
                    <button
                      type="button"
                      onClick={() => jumpToAttentionItem("prev")}
                      title="Previous item needing attention ([)"
                      aria-label="Previous item needing attention"
                      className="inline-flex h-7 w-6 items-center justify-center text-amber-800 transition-colors hover:bg-amber-200/60 dark:text-amber-200 dark:hover:bg-amber-500/20 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpToAttentionItem("next")}
                      title="Next item needing attention (])"
                      aria-label="Next item needing attention"
                      className="inline-flex h-7 items-center gap-1 bg-zinc-900 px-2.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 cursor-pointer"
                    >
                      <span>Next</span>
                      {attentionCursorIndex >= 0 && (
                        <span className="font-mono text-[10px] opacity-75">
                          {attentionCursorIndex + 1}/{attentionItems.length}
                        </span>
                      )}
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>
                </fieldset>
              ) : (
                <span
                  title="No cards waiting on input, review, or stale leases"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200/90 bg-emerald-50/80 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>All clear</span>
                </span>
              ))}

            <fieldset
              aria-label="Group cards by"
              className="m-0 inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-100/90 p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
            >
              {BOARD_GROUP_BY_OPTIONS.map((opt) => {
                const active = groupBy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleGroupByChange(opt.id)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                      active
                        ? "bg-white text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-zinc-50"
                        : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </fieldset>

            {groupBy !== "none" && swimlanes.length > 1 && (
              <Button
                variant="outline"
                size="sm"
                onClick={toggleAllLanesCollapsed}
                title={allLanesCollapsed ? "Expand all swimlanes" : "Collapse all swimlanes"}
              >
                {allLanesCollapsed ? (
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                )}
                <span>{allLanesCollapsed ? "Expand all" : "Collapse all"}</span>
              </Button>
            )}

            {activeLaneGroupBy !== null && deletedLaneItems.length > 0 && (
              <div ref={hiddenLanesRef} className="relative">
                <button
                  type="button"
                  aria-expanded={hiddenLanesOpen}
                  aria-haspopup="menu"
                  onClick={() => setHiddenLanesOpen((prev) => !prev)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors cursor-pointer",
                    hiddenLanesOpen
                      ? "border-zinc-400 bg-zinc-200/80 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                      : "border-zinc-200 bg-zinc-100/80 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-200/60 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200",
                  )}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  <span>Hidden lanes ({deletedLaneItems.length})</span>
                </button>

                {hiddenLanesOpen && (
                  <div
                    role="menu"
                    aria-label="Hidden lanes"
                    className="absolute right-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-zinc-200 bg-white p-1.5 shadow-lg dark:border-zinc-800 dark:bg-zinc-950"
                  >
                    <div className="border-b border-zinc-100 px-2.5 py-1.5 text-[11px] font-medium text-zinc-500 dark:border-zinc-800/80 dark:text-zinc-400">
                      Hidden lanes
                    </div>
                    <div className="max-h-64 divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800/70">
                      {deletedLaneItems.map((item) => {
                        const isRestoring = restoringLaneId === item.laneId;
                        return (
                          <div
                            key={item.laneId}
                            className="flex items-center justify-between gap-2 px-2.5 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-zinc-900 dark:text-zinc-100">
                                {item.label}
                              </p>
                              <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                {item.cardCount} {item.cardCount === 1 ? "card" : "cards"}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={isRestoring || restoreLaneMutation.isPending}
                              onClick={() =>
                                restoreLaneMutation.mutate({
                                  laneGroupBy: activeLaneGroupBy,
                                  laneId: item.laneId,
                                })
                              }
                              className="h-7 shrink-0 px-2 text-[11px]"
                            >
                              {isRestoring ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RotateCcw className="h-3 w-3" />
                              )}
                              <span>Restore</span>
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              disabled={board === null}
              onClick={() => setWorkflowModalOpen(true)}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Workflow</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={board === null || syncSpecMutation.isPending}
              onClick={handleSyncSpecClick}
            >
              {syncSpecMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{board?.specArtifactId ? "Sync from Spec" : "Link & Sync Spec"}</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setNewCardColumn(
                  resolvedWorkflow.defaults.queueLaneId ?? workflowLanes[0]?.id ?? "ready",
                );
                setNewCardPriority("p2");
                setNewCardTitle("");
                setNewCardDesc("");
                setNewCardTags("");
                setNewCardError(null);
                setNewCardModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Card</span>
            </Button>
          </div>
        </div>

        {syncBanner !== null && (
          <div
            className={cn(
              "mt-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs",
              syncBanner.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300",
            )}
          >
            <span>{syncBanner.message}</span>
            <button
              type="button"
              onClick={() => setSyncBanner(null)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Main Kanban Viewport */}
      {boardQuery.isLoading ? (
        <div className="flex flex-1 gap-3.5 overflow-x-auto px-4 py-4 sm:px-6">
          {BOARD_COLUMNS.map((col) => (
            <div
              key={col}
              className="h-96 min-w-[290px] w-[300px] shrink-0 animate-pulse rounded-xl border border-zinc-200 bg-zinc-100/70 dark:border-zinc-800 dark:bg-zinc-900/60"
            />
          ))}
        </div>
      ) : boardQuery.isError || board === null ? (
        <div className="mx-auto my-16 max-w-md text-center">
          <p className="text-sm font-medium text-red-600 dark:text-red-400">
            Could not load this board.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void boardQuery.refetch()}>
              Retry
            </Button>
            <Link to="/boards">
              <Button variant="ghost" size="sm">
                Back to Boards
              </Button>
            </Link>
          </div>
        </div>
      ) : groupBy === "none" ? (
        <div className="flex flex-1 gap-3.5 overflow-x-auto px-4 py-4 sm:px-6">
          {workflowLanes.map((lane) => {
            const col = lane.id;
            const meta = getWorkflowLaneMeta(lane);
            const roleBadge = formatLaneRoleBadge(lane.role);
            const colCards = cardsByColumn[col] ?? [];
            const isDropTarget = dragOverColumn === col;
            const isQuickAddOpen =
              quickAddTarget?.laneId === null && quickAddTarget?.column === col;

            return (
              <section
                key={col}
                aria-label={`${meta.label} column`}
                onDragOver={(e) => handleColumnDragOver(e, col)}
                onDragLeave={() => {
                  if (dragOverColumn === col) setDragOverColumn(null);
                }}
                onDrop={(e) => handleColumnDrop(e, col)}
                className={cn(
                  "flex min-w-[290px] w-[300px] shrink-0 flex-col rounded-xl border bg-zinc-100/70 transition-colors dark:bg-zinc-900/50",
                  isDropTarget
                    ? "border-zinc-900 bg-zinc-200/60 dark:border-zinc-200 dark:bg-zinc-800/70"
                    : "border-zinc-200/90 dark:border-zinc-800",
                )}
              >
                {/* Column Header */}
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", meta.dotClass)} />
                    <h2 className="truncate text-xs font-semibold tracking-wide text-zinc-800 dark:text-zinc-200">
                      {meta.label}
                    </h2>
                    {roleBadge !== null && (
                      <span className="shrink-0 rounded bg-zinc-200/70 px-1 py-0.5 font-mono text-[9px] font-medium uppercase text-zinc-500 dark:bg-zinc-800/90 dark:text-zinc-400">
                        {roleBadge}
                      </span>
                    )}
                    <span className="shrink-0 rounded-full bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {colCards.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Add card to ${meta.label}`}
                    title={`Add card to ${meta.label}`}
                    onClick={() => {
                      setQuickAddTarget({ column: col, laneId: null });
                      setQuickAddTitle("");
                    }}
                    className="rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-200/80 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Cards List */}
                <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto px-2.5 pb-2.5">
                  {colCards.length === 0 && !isQuickAddOpen && (
                    <div className="rounded-lg border border-dashed border-zinc-300/80 px-3 py-6 text-center text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-600">
                      {meta.emptyLabel}
                    </div>
                  )}

                  {colCards.map((card) => renderCard(card))}

                  {/* Inline quick-add composer */}
                  {isQuickAddOpen ? (
                    renderQuickAddForm(col, null)
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setQuickAddTarget({ column: col, laneId: null });
                        setQuickAddTitle("");
                      }}
                      className="mt-0.5 flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add card</span>
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-auto px-4 py-4 sm:px-6">
          <div style={{ minWidth: `${Math.max(1200, workflowLanes.length * 280)}px` }}>
            {/* Sticky Column Header Row */}
            <div
              className="sticky top-0 z-20 mb-3 grid gap-3 rounded-xl border border-zinc-200/90 bg-zinc-100/95 px-2.5 py-2 shadow-2xs backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-900/95"
              style={{
                gridTemplateColumns: `repeat(${workflowLanes.length}, minmax(260px, 1fr))`,
              }}
            >
              {workflowLanes.map((lane) => {
                const col = lane.id;
                const meta = getWorkflowLaneMeta(lane);
                const roleBadge = formatLaneRoleBadge(lane.role);
                return (
                  <div key={col} className="flex min-w-0 items-center gap-1.5 px-1">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", meta.dotClass)} />
                    <h2 className="truncate text-xs font-semibold tracking-wide text-zinc-800 dark:text-zinc-200">
                      {meta.label}
                    </h2>
                    {roleBadge !== null && (
                      <span className="shrink-0 rounded bg-zinc-200/70 px-1 py-0.5 font-mono text-[9px] font-medium uppercase text-zinc-500 dark:bg-zinc-800/90 dark:text-zinc-400">
                        {roleBadge}
                      </span>
                    )}
                    <span className="shrink-0 rounded-full bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                      {(cardsByColumn[col] ?? []).length}
                    </span>
                  </div>
                );
              })}
            </div>

            {swimlanes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 px-6 py-12 text-center dark:border-zinc-800 dark:bg-zinc-900/40">
                <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">
                  No cards on this board yet.
                </p>
                <p className="mt-1 text-xs text-zinc-400 dark:text-zinc-500">
                  Add a card to start organizing into swimlanes.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {swimlanes.map((lane) => {
                  const isCollapsed = collapsedLaneIds.has(lane.id);
                  const laneCardsByColumn = groupCardsByColumn(lane.cards, resolvedWorkflow);
                  const totalCount = lane.cards.length;
                  const progressPct =
                    totalCount > 0 ? Math.round((lane.doneCount / totalCount) * 100) : 0;
                  const isPriorityLane =
                    groupBy === "priority" &&
                    (CARD_PRIORITIES as readonly string[]).includes(lane.id);
                  const isUncategorized =
                    lane.id === UNCATEGORIZED_SWIMLANE_ID || lane.id === UNASSIGNED_SWIMLANE_ID;

                  return (
                    <section
                      key={lane.id}
                      aria-label={`${lane.label} swimlane`}
                      className="rounded-xl border border-zinc-200/90 bg-zinc-50/60 dark:border-zinc-800 dark:bg-zinc-900/35"
                    >
                      {/* Lane Header Bar */}
                      <div
                        className={cn(
                          "bg-zinc-100/85 dark:bg-zinc-900/85",
                          isCollapsed
                            ? "rounded-xl"
                            : "rounded-t-xl border-b border-zinc-200/80 dark:border-zinc-800",
                        )}
                      >
                        <div className="sticky left-0 inline-flex flex-wrap items-center gap-2.5 px-3 py-2">
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${lane.label} lane`}
                            onClick={() => toggleLaneCollapsed(lane.id)}
                            className="inline-flex items-center gap-1.5 rounded-md py-0.5 pr-1.5 text-left transition-colors hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                            )}

                            {isPriorityLane ? (
                              <span
                                className={cn(
                                  "rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold",
                                  CARD_PRIORITY_META[lane.id as CardPriority].badgeClass,
                                )}
                              >
                                {lane.label}
                              </span>
                            ) : groupBy === "agent" && !isUncategorized ? (
                              <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                                <Bot className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                                <span>{lane.label}</span>
                              </span>
                            ) : (
                              <span
                                className={cn(
                                  "text-xs font-semibold tracking-tight",
                                  isUncategorized
                                    ? "italic text-zinc-500 dark:text-zinc-400"
                                    : "text-zinc-900 dark:text-zinc-100",
                                )}
                              >
                                {lane.label}
                              </span>
                            )}
                          </button>

                          {/* Progress indicator */}
                          <div
                            className="inline-flex items-center gap-2"
                            title={`${lane.doneCount} of ${totalCount} done (${progressPct}%)`}
                          >
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all",
                                  progressPct === 100
                                    ? "bg-emerald-500"
                                    : "bg-zinc-700 dark:bg-zinc-300",
                                )}
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                              {lane.doneCount}/{totalCount}
                            </span>
                          </div>

                          {/* In Progress pill */}
                          {lane.inProgressCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100/80 px-2 py-0.5 font-mono text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
                              <span>{lane.inProgressCount} in progress</span>
                            </span>
                          )}

                          {/* Needs Input pill */}
                          {lane.needsInputCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/80 bg-amber-100/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/70 dark:text-amber-300">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              <span>{lane.needsInputCount} needs input</span>
                            </span>
                          )}

                          {/* Inline lane soft-delete trigger / confirmation */}
                          {confirmDeleteLaneId === lane.id ? (
                            <fieldset
                              aria-label={`Confirm delete ${lane.label} lane`}
                              className="m-0 inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50/90 px-2 py-0.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200"
                            >
                              <span className="font-medium">
                                Delete &quot;{lane.label}&quot; ({lane.cards.length})?
                              </span>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={softDeleteLaneMutation.isPending}
                                onClick={() => {
                                  if (activeLaneGroupBy === null) return;
                                  softDeleteLaneMutation.mutate({
                                    laneGroupBy: activeLaneGroupBy,
                                    laneId: lane.id,
                                    cardIds: new Set(lane.cards.map((c) => c.id)),
                                  });
                                }}
                                className="h-6 px-2 text-[11px]"
                              >
                                {softDeleteLaneMutation.isPending ? "Deleting…" : "Delete"}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={softDeleteLaneMutation.isPending}
                                onClick={() => setConfirmDeleteLaneId(null)}
                                className="h-6 px-2 text-[11px]"
                              >
                                Cancel
                              </Button>
                            </fieldset>
                          ) : (
                            <button
                              type="button"
                              title="Delete lane"
                              aria-label={`Delete lane ${lane.label}`}
                              onClick={() => setConfirmDeleteLaneId(lane.id)}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-950/50 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Lane dynamic-column Grid */}
                      {!isCollapsed && (
                        <div
                          className="grid gap-3 p-2.5"
                          style={{
                            gridTemplateColumns: `repeat(${workflowLanes.length}, minmax(260px, 1fr))`,
                          }}
                        >
                          {workflowLanes.map((wfLane) => {
                            const col = wfLane.id;
                            const meta = getWorkflowLaneMeta(wfLane);
                            const cellCards = laneCardsByColumn[col] ?? [];
                            const isCellDropTarget =
                              dragOverCell?.laneId === lane.id && dragOverCell?.column === col;
                            const isQuickAddOpen =
                              quickAddTarget?.laneId === lane.id && quickAddTarget?.column === col;

                            return (
                              <section
                                key={col}
                                aria-label={`${lane.label} — ${meta.label}`}
                                onDragOver={(e) => handleSwimlaneCellDragOver(e, lane.id, col)}
                                onDragLeave={() => {
                                  if (
                                    dragOverCell?.laneId === lane.id &&
                                    dragOverCell?.column === col
                                  ) {
                                    setDragOverCell(null);
                                  }
                                }}
                                onDrop={(e) => handleSwimlaneCellDrop(e, lane.id, col)}
                                className={cn(
                                  "flex min-h-[88px] flex-col gap-2 rounded-lg border p-2 transition-colors",
                                  isCellDropTarget
                                    ? "border-zinc-900 bg-zinc-200/60 dark:border-zinc-200 dark:bg-zinc-800/70"
                                    : "border-zinc-200/70 bg-zinc-100/45 dark:border-zinc-800/80 dark:bg-zinc-950/35",
                                )}
                              >
                                {cellCards.map((card) => renderCard(card))}

                                {isQuickAddOpen ? (
                                  renderQuickAddForm(col, lane.id)
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`Add card to ${lane.label} ${meta.label}`}
                                    onClick={() => {
                                      setQuickAddTarget({ column: col, laneId: lane.id });
                                      setQuickAddTitle("");
                                    }}
                                    className="mt-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-500 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 cursor-pointer"
                                  >
                                    <Plus className="h-3 w-3" />
                                    <span>Add</span>
                                  </button>
                                )}
                              </section>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Slide-Over Card Detail Drawer */}
      {selectedCardId !== null && (
        <CardDetailDrawer
          key={selectedCardId}
          boardId={boardId}
          cardId={selectedCardId}
          workflow={resolvedWorkflow}
          initialCard={selectedCard}
          boardCards={cards}
          workspaceArtifacts={workspaceArtifacts}
          onSelectCard={(id) => setSelectedCardId(id)}
          onClose={() => setSelectedCardId(null)}
          onDeleted={() => setSelectedCardId(null)}
        />
      )}

      {/* Board Workflow Editor Modal */}
      {board !== null && (
        <WorkflowEditorModal
          open={workflowModalOpen}
          boardId={boardId}
          workflow={resolvedWorkflow}
          cardCounts={board.cardCounts}
          onClose={() => setWorkflowModalOpen(false)}
          onSaved={() => {
            setSyncBanner({
              kind: "success",
              message: "Board workflow updated.",
            });
          }}
        />
      )}

      {/* New Card Modal */}
      <Modal
        open={newCardModalOpen}
        onClose={() => setNewCardModalOpen(false)}
        title="New Card"
        description="Add a task card to this board."
      >
        <form onSubmit={handleNewCardSubmit} className="space-y-4">
          {newCardError !== null && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {newCardError}
            </div>
          )}

          <div>
            <label
              htmlFor="new-card-title"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Title
            </label>
            <Input
              id="new-card-title"
              value={newCardTitle}
              onChange={(e) => setNewCardTitle(e.target.value)}
              placeholder="e.g. Implement OAuth token refresh"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="new-card-column"
                className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Column
              </label>
              <Select
                id="new-card-column"
                value={newCardColumn}
                onChange={(e) => setNewCardColumn(e.target.value as BoardColumn)}
              >
                {workflowLanes.map((lane) => (
                  <option key={lane.id} value={lane.id}>
                    {lane.label}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="new-card-priority"
                className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Priority
              </label>
              <Select
                id="new-card-priority"
                value={newCardPriority}
                onChange={(e) => setNewCardPriority(e.target.value as CardPriority)}
              >
                {CARD_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {CARD_PRIORITY_META[p].label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <label
              htmlFor="new-card-desc"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Description <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <Textarea
              id="new-card-desc"
              rows={3}
              value={newCardDesc}
              onChange={(e) => setNewCardDesc(e.target.value)}
              placeholder="Context, acceptance criteria, or files to touch…"
            />
          </div>

          <div>
            <label
              htmlFor="new-card-tags"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Tags <span className="font-normal text-zinc-400">(comma-separated)</span>
            </label>
            <Input
              id="new-card-tags"
              value={newCardTags}
              onChange={(e) => setNewCardTags(e.target.value)}
              placeholder="backend, api, auth"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setNewCardModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createCardMutation.isPending}>
              {createCardMutation.isPending ? "Creating…" : "Create Card"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Spec Picker Modal */}
      <Modal
        open={specModalOpen}
        onClose={() => setSpecModalOpen(false)}
        title="Link & Sync from Spec Artifact"
        description="Choose a workspace Spec artifact to link with this board and sync its phases into cards."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (selectedSpecId.length === 0) return;
            syncSpecMutation.mutate(selectedSpecId);
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="spec-picker-select"
              className="mb-1 flex items-center gap-1 text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              <Sparkles className="h-3 w-3 text-zinc-400" />
              <span>Spec Artifact</span>
            </label>
            <Select
              id="spec-picker-select"
              value={selectedSpecId}
              onChange={(e) => setSelectedSpecId(e.target.value)}
            >
              <option value="">Select an artifact…</option>
              {specPickerArtifacts.map((art) => (
                <option key={art.id} value={art.id}>
                  {isSpecArtifact(art) ? "[Spec] " : ""}
                  {art.title} ({art.id})
                </option>
              ))}
            </Select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setSpecModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={selectedSpecId.length === 0 || syncSpecMutation.isPending}
            >
              {syncSpecMutation.isPending ? "Syncing…" : "Link & Sync"}
            </Button>
          </div>
        </form>
      </Modal>
    </AppShell>
  );
}
