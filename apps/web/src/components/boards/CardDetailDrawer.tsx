import {
  type Artifact,
  type BoardCard,
  type BoardColumn,
  type BoardWorkflowConfig,
  CARD_PRIORITIES,
  type CardExternalLink,
  type CardPriority,
  type CardWorkflowEvidence,
  isTerminalLane,
  resolveBoardWorkflow,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitCommit,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
  Unlock,
  User,
  X,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ApiClientError, apiClient } from "../../lib/api-client";
import { useAuth } from "../../lib/auth";
import { Badge, Button, cn, Input, Select, Textarea } from "../ui";
import {
  CARD_PRIORITY_META,
  formatEventKindLabel,
  formatLeaseRemaining,
  formatRelativeTime,
  getColumnMeta,
} from "./board-helpers";
import { CardAttachmentsSection } from "./CardAttachmentsSection";
import { InlineInputResolver } from "./InlineInputResolver";

export interface CardDetailDrawerProps {
  readonly boardId: string;
  readonly cardId: string;
  readonly workflow?: BoardWorkflowConfig | undefined;
  readonly initialCard?: BoardCard | undefined;
  readonly boardCards: readonly BoardCard[];
  readonly workspaceArtifacts: readonly Artifact[];
  readonly onSelectCard?: (cardId: string) => void;
  readonly onClose: () => void;
  readonly onDeleted: () => void;
}

export function CardDetailDrawer({
  boardId,
  cardId,
  workflow,
  initialCard,
  boardCards,
  workspaceArtifacts,
  onSelectCard,
  onClose,
  onDeleted,
}: CardDetailDrawerProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const resolvedWorkflow = useMemo(() => resolveBoardWorkflow(workflow), [workflow]);

  const cardQuery = useQuery({
    queryKey: ["board-card", boardId, cardId],
    queryFn: () => apiClient.getBoardCard(boardId, cardId),
  });

  const card = cardQuery.data?.card ?? initialCard ?? null;
  const events = cardQuery.data?.events ?? [];
  const approvals = cardQuery.data?.approvals ?? [];
  const availableTransitions = cardQuery.data?.availableTransitions ?? [];

  const [title, setTitle] = useState(card?.title ?? "");
  const [description, setDescription] = useState(card?.description ?? "");
  const [column, setColumn] = useState<BoardColumn>(card?.column ?? "backlog");
  const [priority, setPriority] = useState<CardPriority>(card?.priority ?? "p2");
  const [tags, setTags] = useState<string[]>(card?.tags ?? []);
  const [newTag, setNewTag] = useState("");
  const [dirty, setDirty] = useState(false);

  const [linkArtifactId, setLinkArtifactId] = useState("");
  const [blockedReasonDraft, setBlockedReasonDraft] = useState(card?.blockedReason ?? "");
  const [linkBlockerCardId, setLinkBlockerCardId] = useState("");
  const [extLabel, setExtLabel] = useState("");
  const [extUrl, setExtUrl] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [activityFilter, setActivityFilter] = useState<"all" | "comments">("all");
  const [activityOrder, setActivityOrder] = useState<"newest" | "oldest">("newest");
  const [expandedEventIds, setExpandedEventIds] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [attachmentPreviewOpen, setAttachmentPreviewOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Workflow evidence inline editor state
  const [editingEvidence, setEditingEvidence] = useState(false);
  const [evCommitSha, setEvCommitSha] = useState(card?.workflowEvidence?.commitSha ?? "");
  const [evCiStatus, setEvCiStatus] = useState<NonNullable<CardWorkflowEvidence["ciStatus"]>>(
    card?.workflowEvidence?.ciStatus ?? "unknown",
  );
  const [evReviewStatus, setEvReviewStatus] = useState<
    NonNullable<CardWorkflowEvidence["reviewStatus"]>
  >(card?.workflowEvidence?.reviewStatus ?? "none");
  const [evPrUrl, setEvPrUrl] = useState(card?.workflowEvidence?.prUrl ?? "");
  const [evDeploymentUrl, setEvDeploymentUrl] = useState(
    card?.workflowEvidence?.deploymentUrl ?? "",
  );
  const [evDeploymentSha, setEvDeploymentSha] = useState(
    card?.workflowEvidence?.deploymentSha ?? "",
  );

  // Sync local form state when card loads or updates
  useEffect(() => {
    if (card !== null && !dirty) {
      setTitle(card.title);
      setDescription(card.description ?? "");
      setColumn(card.column);
      setPriority(card.priority);
      setTags(card.tags);
    }
  }, [card, dirty]);

  useEffect(() => {
    if (card !== null && !editingEvidence) {
      setEvCommitSha(card.workflowEvidence?.commitSha ?? "");
      setEvCiStatus(card.workflowEvidence?.ciStatus ?? "unknown");
      setEvReviewStatus(card.workflowEvidence?.reviewStatus ?? "none");
      setEvPrUrl(card.workflowEvidence?.prUrl ?? "");
      setEvDeploymentUrl(card.workflowEvidence?.deploymentUrl ?? "");
      setEvDeploymentSha(card.workflowEvidence?.deploymentSha ?? "");
    }
  }, [card, editingEvidence]);

  useEffect(() => {
    if (card !== null) {
      setBlockedReasonDraft(card.blockedReason ?? "");
    }
  }, [card?.blockedReason, card]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !attachmentPreviewOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, attachmentPreviewOpen]);

  const artifactMap = useMemo(() => {
    const map = new Map<string, Artifact>();
    for (const art of workspaceArtifacts) {
      map.set(art.id, art);
    }
    return map;
  }, [workspaceArtifacts]);

  const availableArtifactsToLink = useMemo(() => {
    const linked = new Set(card?.linkedArtifactIds ?? []);
    return workspaceArtifacts.filter((a) => !linked.has(a.id));
  }, [workspaceArtifacts, card?.linkedArtifactIds]);

  const boardCardMap = useMemo(() => {
    const map = new Map<string, BoardCard>();
    for (const boardCard of boardCards) {
      map.set(boardCard.id, boardCard);
    }
    return map;
  }, [boardCards]);

  const availableBlockerCards = useMemo(() => {
    const linked = new Set(card?.blockedByCardIds ?? []);
    return boardCards.filter((c) => c.id !== cardId && !linked.has(c.id));
  }, [boardCards, cardId, card?.blockedByCardIds]);

  const invalidateAll = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["board-card", boardId, cardId] });
    void queryClient.invalidateQueries({ queryKey: ["board", boardId] });
    void queryClient.invalidateQueries({ queryKey: ["boards"] });
    void queryClient.invalidateQueries({ queryKey: ["boards-inbox"] });
  };

  const updateCardMutation = useMutation({
    mutationFn: (payload: Parameters<typeof apiClient.updateBoardCard>[2]) =>
      apiClient.updateBoardCard(boardId, cardId, payload),
    onSuccess: () => {
      setDirty(false);
      setErrorMsg(null);
      invalidateAll();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to update card");
    },
  });

  const deleteCardMutation = useMutation({
    mutationFn: () => apiClient.deleteBoardCard(boardId, cardId),
    onSuccess: () => {
      invalidateAll();
      onDeleted();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to delete card");
    },
  });

  const releaseClaimMutation = useMutation({
    mutationFn: () =>
      apiClient.releaseBoardCard(boardId, cardId, {
        requeue: true,
        reason: "Released manually from Studio",
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidateAll();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to release claim");
    },
  });

  const answerInputMutation = useMutation({
    mutationFn: (answer: string) =>
      apiClient.answerBoardCardInput(boardId, cardId, {
        answer,
        answeredBy: user?.name || user?.email || "Human",
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidateAll();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to submit answer");
    },
  });

  const addCommentMutation = useMutation({
    mutationFn: (body: string) =>
      apiClient.addBoardCardComment(boardId, cardId, {
        actorType: "human",
        actorName: user?.name || user?.email || "Human",
        body,
      }),
    onSuccess: () => {
      setCommentBody("");
      setErrorMsg(null);
      void queryClient.invalidateQueries({ queryKey: ["board-card", boardId, cardId] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to post comment");
    },
  });

  const grantApprovalMutation = useMutation({
    mutationFn: (input: {
      readonly toLaneId: string;
      readonly scope: "transition" | "merge" | "deploy";
    }) =>
      apiClient.grantCardApproval(boardId, cardId, {
        toLaneId: input.toLaneId,
        scope: input.scope,
        decision: "approved",
        ...(card?.workflowEvidence?.commitSha
          ? { commitSha: card.workflowEvidence.commitSha }
          : {}),
        approverName: user?.name || user?.email || "Human",
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidateAll();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to grant approval");
    },
  });

  const revokeApprovalMutation = useMutation({
    mutationFn: (approvalId: string) =>
      apiClient.revokeCardApproval(boardId, cardId, approvalId, {
        reason: "Revoked from Studio",
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidateAll();
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiClientError ? err.message : "Failed to revoke approval");
    },
  });

  const handleSaveEvidence = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const nextEvidence: CardWorkflowEvidence = {
      commitSha: evCommitSha.trim().length > 0 ? evCommitSha.trim() : null,
      ciStatus: evCiStatus,
      reviewStatus: evReviewStatus,
      prUrl: evPrUrl.trim().length > 0 ? evPrUrl.trim() : null,
      deploymentUrl: evDeploymentUrl.trim().length > 0 ? evDeploymentUrl.trim() : null,
      deploymentSha: evDeploymentSha.trim().length > 0 ? evDeploymentSha.trim() : null,
    };
    updateCardMutation.mutate(
      { workflowEvidence: nextEvidence },
      {
        onSuccess: () => {
          setEditingEvidence(false);
        },
      },
    );
  };

  const handleSaveDetails = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (title.trim().length === 0) {
      setErrorMsg("Card title cannot be empty");
      return;
    }
    updateCardMutation.mutate({
      title: title.trim(),
      description: description.trim().length > 0 ? description : null,
      column,
      priority,
      tags,
    });
  };

  const handleAddTag = (): void => {
    const cleaned = newTag.trim();
    if (cleaned.length === 0 || tags.includes(cleaned)) {
      setNewTag("");
      return;
    }
    const nextTags = [...tags, cleaned];
    setTags(nextTags);
    setNewTag("");
    setDirty(true);
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
    setDirty(true);
  };

  const handleLinkArtifact = (): void => {
    if (card === null || linkArtifactId.length === 0) return;
    const nextIds = [...card.linkedArtifactIds, linkArtifactId];
    setLinkArtifactId("");
    updateCardMutation.mutate({ linkedArtifactIds: nextIds });
  };

  const handleUnlinkArtifact = (artifactId: string): void => {
    if (card === null) return;
    const nextIds = card.linkedArtifactIds.filter((id) => id !== artifactId);
    updateCardMutation.mutate({ linkedArtifactIds: nextIds });
  };

  const handleToggleBlocked = (): void => {
    if (card === null) return;
    updateCardMutation.mutate({ blocked: !card.blocked });
  };

  const handleSaveBlockedReason = (): void => {
    if (card === null) return;
    const trimmed = blockedReasonDraft.trim();
    const nextReason = trimmed.length > 0 ? trimmed : null;
    if (nextReason === card.blockedReason) return;
    updateCardMutation.mutate({ blockedReason: nextReason });
  };

  const handleLinkBlockerCard = (): void => {
    if (card === null || linkBlockerCardId.length === 0) return;
    if (card.blockedByCardIds.includes(linkBlockerCardId)) {
      setLinkBlockerCardId("");
      return;
    }
    const nextIds = [...card.blockedByCardIds, linkBlockerCardId];
    setLinkBlockerCardId("");
    updateCardMutation.mutate({
      blockedByCardIds: nextIds,
      ...(card.blocked ? {} : { blocked: true }),
    });
  };

  const handleUnlinkBlockerCard = (blockerId: string): void => {
    if (card === null) return;
    const nextIds = card.blockedByCardIds.filter((id) => id !== blockerId);
    updateCardMutation.mutate({ blockedByCardIds: nextIds });
  };

  const handleAddExternalLink = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (card === null) return;
    const label = extLabel.trim();
    const url = extUrl.trim();
    if (label.length === 0 || url.length === 0) return;
    const nextLinks: CardExternalLink[] = [...card.externalLinks, { label, url }];
    setExtLabel("");
    setExtUrl("");
    updateCardMutation.mutate({ externalLinks: nextLinks });
  };

  const handleRemoveExternalLink = (index: number): void => {
    if (card === null) return;
    const nextLinks = card.externalLinks.filter((_, idx) => idx !== index);
    updateCardMutation.mutate({ externalLinks: nextLinks });
  };

  const commentEventsCount = useMemo(
    () =>
      events.filter(
        (ev) =>
          ev.kind === "comment" ||
          ev.kind === "review_submitted" ||
          ev.kind === "review_decision" ||
          ev.kind === "input_requested" ||
          ev.kind === "input_answered",
      ).length,
    [events],
  );

  const displayedEvents = useMemo(() => {
    const filtered =
      activityFilter === "comments"
        ? events.filter(
            (ev) =>
              ev.kind === "comment" ||
              ev.kind === "review_submitted" ||
              ev.kind === "review_decision" ||
              ev.kind === "input_requested" ||
              ev.kind === "input_answered",
          )
        : events;
    return activityOrder === "newest" ? [...filtered].reverse() : filtered;
  }, [activityFilter, activityOrder, events]);

  const toggleEventExpanded = (eventId: string): void => {
    setExpandedEventIds((prev) => {
      const next = new Set(prev);
      if (next.has(eventId)) {
        next.delete(eventId);
      } else {
        next.add(eventId);
      }
      return next;
    });
  };

  const isLongEventBody = (body: string): boolean =>
    body.length > 360 || body.split("\n").length > 6;

  const submitComment = (): void => {
    const trimmed = commentBody.trim();
    if (trimmed.length === 0 || addCommentMutation.isPending) return;
    addCommentMutation.mutate(trimmed);
  };

  const handlePostComment = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submitComment();
  };

  const handleCommentKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submitComment();
    }
  };

  const leaseStatus = card !== null ? formatLeaseRemaining(card.leaseExpiresAt) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 lg:p-7">
      <button
        type="button"
        aria-label="Close card modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={card?.title ?? "Card details"}
        className="relative z-10 flex h-full w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-950 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50"
      >
        {/* Top bar */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-200 px-6 py-3.5 dark:border-zinc-800">
          <div className="flex min-w-0 items-center gap-2.5">
            {card !== null && (
              <>
                <span
                  className={cn(
                    "shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold",
                    CARD_PRIORITY_META[card.priority].badgeClass,
                  )}
                >
                  {CARD_PRIORITY_META[card.priority].label}
                </span>
                <Badge variant="outline" className="shrink-0 gap-1.5 text-[11px]">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      getColumnMeta(card.column, resolvedWorkflow).dotClass,
                    )}
                  />
                  <span>{getColumnMeta(card.column, resolvedWorkflow).label}</span>
                </Badge>
                {card.blocked && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-red-200 bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:border-red-900/70 dark:bg-red-950/70 dark:text-red-300">
                    <Ban className="h-3 w-3" />
                    <span>Blocked</span>
                  </span>
                )}
              </>
            )}
            <span className="truncate font-mono text-xs text-zinc-500 dark:text-zinc-400">
              {cardId}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {dirty && card !== null && (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setTitle(card.title);
                    setDescription(card.description ?? "");
                    setColumn(card.column);
                    setPriority(card.priority);
                    setTags(card.tags);
                    setDirty(false);
                  }}
                >
                  Reset
                </Button>
                <Button
                  type="submit"
                  form="card-detail-form"
                  size="sm"
                  variant="primary"
                  disabled={updateCardMutation.isPending}
                >
                  {updateCardMutation.isPending ? "Saving…" : "Save Changes"}
                </Button>
              </div>
            )}
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="danger"
                  disabled={deleteCardMutation.isPending}
                  onClick={() => deleteCardMutation.mutate()}
                >
                  {deleteCardMutation.isPending ? "Deleting…" : "Confirm delete"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                size="icon"
                variant="ghost"
                aria-label="Delete card"
                title="Delete card"
                className="text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
            <Button
              size="icon"
              variant="ghost"
              aria-label="Close"
              title="Close (Esc)"
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Body */}
        {card === null ? (
          <div className="flex flex-1 items-center justify-center py-12 text-sm text-zinc-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            <span>Loading card…</span>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_380px] lg:overflow-hidden">
            {/* Main left pane: Input banner, Title & Description, Activity & Comments */}
            <div className="space-y-6 px-6 py-6 lg:overflow-y-auto">
              {errorMsg !== null && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                  {errorMsg}
                </div>
              )}

              {/* Active input request banner */}
              {card.inputRequest !== null && card.inputRequest.answer === undefined && (
                <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-500/40 dark:bg-amber-950/30">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Needs Input</span>
                    {card.claimedBy !== null && (
                      <span className="font-normal text-amber-700/80 dark:text-amber-400/80">
                        · asked by {card.claimedBy}
                      </span>
                    )}
                  </div>
                  <p className="mb-3 text-sm text-zinc-900 dark:text-zinc-100">
                    {card.inputRequest.question}
                  </p>
                  <InlineInputResolver
                    inputRequest={card.inputRequest}
                    isSubmitting={answerInputMutation.isPending}
                    onSubmit={(answer) => answerInputMutation.mutate(answer)}
                  />
                </section>
              )}

              {/* Editable title & description form */}
              <form id="card-detail-form" onSubmit={handleSaveDetails} className="space-y-4">
                <div>
                  <label
                    htmlFor="drawer-card-title"
                    className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Title
                  </label>
                  <Input
                    id="drawer-card-title"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="Card title"
                    className="h-10 text-base font-semibold"
                  />
                </div>

                <div>
                  <label
                    htmlFor="drawer-card-desc"
                    className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Description
                  </label>
                  <Textarea
                    id="drawer-card-desc"
                    rows={8}
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="Acceptance criteria, context, or implementation notes…"
                    className="min-h-[180px]"
                  />
                </div>
              </form>

              {/* Attachments */}
              <CardAttachmentsSection
                boardId={boardId}
                cardId={cardId}
                initialAttachmentCount={card.attachmentCount}
                onPreviewOpenChange={setAttachmentPreviewOpen}
              />

              {/* Activity & Comments timeline (single-scroll, composer on top) */}
              <section className="space-y-3 border-t border-zinc-200 pt-5 dark:border-zinc-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Activity & Comments ({events.length})</span>
                  </h3>

                  {events.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <div className="inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-800 dark:bg-zinc-900/70">
                        <button
                          type="button"
                          onClick={() => setActivityFilter("all")}
                          className={cn(
                            "cursor-pointer rounded px-2 py-0.5 font-medium transition-colors",
                            activityFilter === "all"
                              ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100"
                              : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200",
                          )}
                        >
                          All ({events.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setActivityFilter("comments")}
                          className={cn(
                            "cursor-pointer rounded px-2 py-0.5 font-medium transition-colors",
                            activityFilter === "comments"
                              ? "bg-white text-zinc-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100"
                              : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200",
                          )}
                        >
                          Comments ({commentEventsCount})
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setActivityOrder((prev) => (prev === "newest" ? "oldest" : "newest"))
                        }
                        title="Toggle sort order"
                        className="cursor-pointer rounded-md border border-zinc-200 bg-white px-2 py-1 font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        {activityOrder === "newest" ? "Newest first" : "Oldest first"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Unified comment composer placed at top so it's always reachable without scrolling */}
                <form onSubmit={handlePostComment}>
                  <div className="overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50/50 transition-colors focus-within:border-zinc-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-zinc-900/10 dark:border-zinc-800 dark:bg-zinc-900/50 dark:focus-within:border-zinc-600 dark:focus-within:bg-zinc-900 dark:focus-within:ring-zinc-100/10">
                    <textarea
                      rows={2}
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      onKeyDown={handleCommentKeyDown}
                      placeholder="Add a comment or guidance for agents…"
                      aria-label="Add comment"
                      className="block min-h-[60px] w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1.5 text-xs leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
                    />
                    <div className="flex items-center justify-between gap-2 border-t border-zinc-200/70 px-3 py-1.5 dark:border-zinc-800/80">
                      <span className="hidden text-[11px] text-zinc-400 sm:inline dark:text-zinc-500">
                        ⌘↵ to post
                      </span>
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        disabled={commentBody.trim().length === 0 || addCommentMutation.isPending}
                        className="ml-auto h-7 rounded-md px-3 text-xs font-medium"
                      >
                        {addCommentMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>Post</span>
                      </Button>
                    </div>
                  </div>
                </form>

                {cardQuery.isLoading ? (
                  <p className="py-2 text-xs text-zinc-500">Loading activity…</p>
                ) : displayedEvents.length === 0 ? (
                  <p className="py-2 text-xs text-zinc-500 dark:text-zinc-400">
                    {activityFilter === "comments"
                      ? "No comments or review notes yet."
                      : "No activity yet."}
                  </p>
                ) : (
                  <ol className="space-y-2.5">
                    {displayedEvents.map((ev) => {
                      const body = ev.body;
                      const hasBody = body !== null && body.length > 0;
                      const isLong = hasBody && isLongEventBody(body);
                      const isExpanded = expandedEventIds.has(ev.id);

                      return (
                        <li
                          key={ev.id}
                          className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {ev.actorType === "agent" ? (
                                <Bot className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                              ) : (
                                <User className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                              )}
                              <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {ev.actorName}
                              </span>
                              <span className="truncate text-zinc-500 dark:text-zinc-400">
                                {formatEventKindLabel(ev.kind)}
                              </span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-zinc-400">
                              {formatRelativeTime(ev.createdAt)}
                            </span>
                          </div>
                          {hasBody && (
                            <div className="mt-1.5">
                              <p
                                className={cn(
                                  "whitespace-pre-wrap break-words leading-relaxed text-zinc-700 dark:text-zinc-300",
                                  isLong && !isExpanded && "line-clamp-6",
                                )}
                              >
                                {ev.body}
                              </p>
                              {isLong && (
                                <button
                                  type="button"
                                  onClick={() => toggleEventExpanded(ev.id)}
                                  className="mt-1.5 cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300"
                                >
                                  {isExpanded ? "Show less" : "Show more"}
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </div>

            {/* Right metadata rail */}
            <aside className="space-y-6 border-t border-zinc-200 bg-zinc-50/50 px-5 py-6 lg:overflow-y-auto lg:border-t-0 lg:border-l dark:border-zinc-800 dark:bg-zinc-900/30">
              {/* Column & Priority */}
              <section className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="drawer-card-column"
                    className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Column
                  </label>
                  <Select
                    id="drawer-card-column"
                    value={column}
                    onChange={(e) => {
                      setColumn(e.target.value as BoardColumn);
                      setDirty(true);
                    }}
                  >
                    {resolvedWorkflow.lanes.map((lane) => (
                      <option key={lane.id} value={lane.id}>
                        {lane.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div>
                  <label
                    htmlFor="drawer-card-priority"
                    className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    Priority
                  </label>
                  <Select
                    id="drawer-card-priority"
                    value={priority}
                    onChange={(e) => {
                      setPriority(e.target.value as CardPriority);
                      setDirty(true);
                    }}
                  >
                    {CARD_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {CARD_PRIORITY_META[p].label}
                      </option>
                    ))}
                  </Select>
                </div>
              </section>

              {/* Available Transitions */}
              {availableTransitions.length > 0 && (
                <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    <ArrowRight className="h-3.5 w-3.5" />
                    <span>Available Transitions ({availableTransitions.length})</span>
                  </h3>
                  <div className="space-y-1.5">
                    {availableTransitions.map((opt) => {
                      const targetMeta = getColumnMeta(opt.toLaneId, resolvedWorkflow);
                      return (
                        <div
                          key={opt.toLaneId}
                          className="rounded-lg border border-zinc-200/80 bg-zinc-50/60 p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn("h-2 w-2 shrink-0 rounded-full", targetMeta.dotClass)}
                              />
                              <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {opt.label ?? opt.toLaneLabel}
                              </span>
                              <span className="text-[10px] text-zinc-400">({opt.toLaneLabel})</span>
                            </div>
                            <Button
                              size="sm"
                              variant={opt.canActAsHuman ? "outline" : "ghost"}
                              disabled={!opt.canActAsHuman || updateCardMutation.isPending}
                              onClick={() => updateCardMutation.mutate({ column: opt.toLaneId })}
                              className="h-6 shrink-0 px-2 text-[11px]"
                            >
                              Move
                            </Button>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {opt.actorPolicy === "human_only" && (
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                human_only
                              </Badge>
                            )}
                            {opt.actorPolicy === "agent_autonomous" && (
                              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                agent autonomous
                              </Badge>
                            )}
                            {opt.operationalAction !== "none" && (
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                {opt.operationalAction}
                              </Badge>
                            )}
                            {opt.approvalStatus === "missing" && (
                              <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                                approval required
                              </Badge>
                            )}
                            {opt.approvalStatus === "stale" && (
                              <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">
                                stale approval
                              </Badge>
                            )}
                            {opt.approvalStatus === "approved" && (
                              <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                                approved
                              </Badge>
                            )}
                          </div>

                          {!opt.canActAsHuman && opt.humanBlockedReasons.length > 0 && (
                            <p className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">
                              {opt.humanBlockedReasons[0]}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Human Approvals */}
              {(approvals.length > 0 ||
                availableTransitions.some(
                  (t) => t.requiresApproval || t.approvalStatus !== "not_required",
                )) && (
                <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Human Approvals ({approvals.length})</span>
                    </h3>
                    <span className="font-mono text-[10px] text-zinc-400">
                      rev #{card.revision ?? 1}
                    </span>
                  </div>

                  {/* Quick-approve buttons for transitions needing approval */}
                  <div className="flex flex-wrap gap-1.5">
                    {availableTransitions
                      .filter(
                        (t) =>
                          (t.requiresApproval || t.approvalStatus !== "not_required") &&
                          t.approvalStatus !== "approved",
                      )
                      .map((t) => (
                        <Button
                          key={t.toLaneId}
                          size="sm"
                          variant="primary"
                          disabled={grantApprovalMutation.isPending}
                          onClick={() =>
                            grantApprovalMutation.mutate({
                              toLaneId: t.toLaneId,
                              scope:
                                t.operationalAction === "merge"
                                  ? "merge"
                                  : t.operationalAction === "deploy"
                                    ? "deploy"
                                    : "transition",
                            })
                          }
                          className="h-7 px-2.5 text-[11px]"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Approve for {t.toLaneLabel}</span>
                        </Button>
                      ))}
                  </div>

                  {approvals.length === 0 ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      No human approvals recorded for this card yet.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {approvals.map((app) => {
                        const isRevoked = app.decision === "revoked";
                        const isRejected = app.decision === "rejected";
                        const isActive = app.decision === "approved" && !app.stale;
                        return (
                          <li
                            key={app.id}
                            className="rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/50"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                    {app.approverName}
                                  </span>
                                  {isActive ? (
                                    <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                                      Active
                                    </Badge>
                                  ) : isRevoked ? (
                                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                      Revoked
                                    </Badge>
                                  ) : isRejected ? (
                                    <Badge
                                      variant="destructive"
                                      className="px-1.5 py-0 text-[10px]"
                                    >
                                      Rejected
                                    </Badge>
                                  ) : (
                                    <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                                      Stale
                                    </Badge>
                                  )}
                                  <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                    {app.scope}
                                  </Badge>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                  <span>
                                    {getColumnMeta(app.fromLaneId, resolvedWorkflow).label} →{" "}
                                    {getColumnMeta(app.toLaneId, resolvedWorkflow).label}
                                  </span>
                                  <span>·</span>
                                  <span>rev #{app.cardRevision}</span>
                                  {app.commitSha !== null && (
                                    <>
                                      <span>·</span>
                                      <span>{app.commitSha.slice(0, 8)}</span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span>{formatRelativeTime(app.createdAt)}</span>
                                </div>
                                {app.staleReason !== null && app.staleReason.length > 0 && (
                                  <p className="flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400">
                                    <ShieldAlert className="h-3 w-3 shrink-0" />
                                    <span>{app.staleReason}</span>
                                  </p>
                                )}
                              </div>

                              {isActive && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={revokeApprovalMutation.isPending}
                                  onClick={() => revokeApprovalMutation.mutate(app.id)}
                                  className="h-6 shrink-0 px-2 text-[11px] text-zinc-500 hover:text-red-600 dark:hover:text-red-400"
                                >
                                  Revoke
                                </Button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {/* Workflow Evidence */}
              <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    <GitCommit className="h-3.5 w-3.5" />
                    <span>Workflow Evidence</span>
                  </h3>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setEditingEvidence((prev) => !prev)}
                  >
                    {editingEvidence ? "Cancel" : "Edit"}
                  </Button>
                </div>

                {editingEvidence ? (
                  <form onSubmit={handleSaveEvidence} className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label
                          htmlFor="ev-ci-status"
                          className="mb-1 block text-[11px] text-zinc-500"
                        >
                          CI Status
                        </label>
                        <Select
                          id="ev-ci-status"
                          value={evCiStatus}
                          onChange={(e) =>
                            setEvCiStatus(
                              e.target.value as NonNullable<CardWorkflowEvidence["ciStatus"]>,
                            )
                          }
                        >
                          <option value="unknown">Unknown</option>
                          <option value="pending">Pending</option>
                          <option value="passed">Passed</option>
                          <option value="failed">Failed</option>
                        </Select>
                      </div>
                      <div>
                        <label
                          htmlFor="ev-review-status"
                          className="mb-1 block text-[11px] text-zinc-500"
                        >
                          Review Status
                        </label>
                        <Select
                          id="ev-review-status"
                          value={evReviewStatus}
                          onChange={(e) =>
                            setEvReviewStatus(
                              e.target.value as NonNullable<CardWorkflowEvidence["reviewStatus"]>,
                            )
                          }
                        >
                          <option value="none">None</option>
                          <option value="pending">Pending</option>
                          <option value="approved">Approved</option>
                          <option value="changes_requested">Changes Requested</option>
                        </Select>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="ev-commit" className="mb-1 block text-[11px] text-zinc-500">
                        Commit SHA
                      </label>
                      <Input
                        id="ev-commit"
                        value={evCommitSha}
                        onChange={(e) => setEvCommitSha(e.target.value)}
                        placeholder="e.g. a1b2c3d4"
                        className="h-7 font-mono text-xs"
                      />
                    </div>

                    <div>
                      <label htmlFor="ev-pr" className="mb-1 block text-[11px] text-zinc-500">
                        PR URL
                      </label>
                      <Input
                        id="ev-pr"
                        value={evPrUrl}
                        onChange={(e) => setEvPrUrl(e.target.value)}
                        placeholder="https://github.com/org/repo/pull/42"
                        className="h-7 text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label
                          htmlFor="ev-deploy-url"
                          className="mb-1 block text-[11px] text-zinc-500"
                        >
                          Deploy URL
                        </label>
                        <Input
                          id="ev-deploy-url"
                          value={evDeploymentUrl}
                          onChange={(e) => setEvDeploymentUrl(e.target.value)}
                          placeholder="https://app.example.com"
                          className="h-7 text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="ev-deploy-sha"
                          className="mb-1 block text-[11px] text-zinc-500"
                        >
                          Deploy SHA
                        </label>
                        <Input
                          id="ev-deploy-sha"
                          value={evDeploymentSha}
                          onChange={(e) => setEvDeploymentSha(e.target.value)}
                          placeholder="a1b2c3d4"
                          className="h-7 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        disabled={updateCardMutation.isPending}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {updateCardMutation.isPending ? "Saving…" : "Save Evidence"}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          card.workflowEvidence?.ciStatus === "passed"
                            ? "success"
                            : card.workflowEvidence?.ciStatus === "failed"
                              ? "destructive"
                              : "outline"
                        }
                        className="font-mono text-[10px]"
                      >
                        CI: {card.workflowEvidence?.ciStatus ?? "unknown"}
                      </Badge>
                      <Badge
                        variant={
                          card.workflowEvidence?.reviewStatus === "approved"
                            ? "success"
                            : card.workflowEvidence?.reviewStatus === "changes_requested"
                              ? "warning"
                              : "outline"
                        }
                        className="font-mono text-[10px]"
                      >
                        Review: {card.workflowEvidence?.reviewStatus ?? "none"}
                      </Badge>
                      {card.workflowEvidence?.commitSha && (
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {card.workflowEvidence.commitSha.slice(0, 8)}
                        </Badge>
                      )}
                    </div>
                    {card.workflowEvidence?.prUrl && (
                      <a
                        href={card.workflowEvidence.prUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 truncate text-[11px] text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">PR: {card.workflowEvidence.prUrl}</span>
                      </a>
                    )}
                    {(card.workflowEvidence?.deploymentUrl ||
                      card.workflowEvidence?.deploymentSha) && (
                      <div className="text-[11px] text-zinc-600 dark:text-zinc-400">
                        Deploy:{" "}
                        {card.workflowEvidence.deploymentUrl ? (
                          <a
                            href={card.workflowEvidence.deploymentUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            {card.workflowEvidence.deploymentUrl}
                          </a>
                        ) : (
                          <span className="font-mono">{card.workflowEvidence.deploymentSha}</span>
                        )}
                      </div>
                    )}
                    {!card.workflowEvidence && (
                      <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                        No CI, review, or deployment evidence recorded yet.
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* Tags editor */}
              <section>
                <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <Tag className="h-3 w-3" />
                  <span>Tags (first tag = Topic lane)</span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {tags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="gap-1 pr-1.5">
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        aria-label={`Remove tag ${tag}`}
                        className="cursor-pointer rounded-full p-0.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </Badge>
                  ))}
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddTag();
                        }
                      }}
                      placeholder="Add tag…"
                      aria-label="Add tag"
                      className="h-7 w-28 rounded-md border border-zinc-300 bg-white px-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    />
                    <Button size="sm" variant="outline" className="h-7 px-2" onClick={handleAddTag}>
                      <Plus className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              </section>

              {/* Blocked & Dependencies section */}
              <section
                className={cn(
                  "space-y-3 rounded-xl border p-4",
                  card.blocked
                    ? "border-red-200 bg-red-50/40 dark:border-red-900/60 dark:bg-red-950/20"
                    : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950/60",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    <Ban
                      className={cn(
                        "h-3.5 w-3.5",
                        card.blocked && "text-red-600 dark:text-red-400",
                      )}
                    />
                    <span>Blocked & Dependencies</span>
                  </h3>
                  <Button
                    size="sm"
                    variant={card.blocked ? "danger" : "outline"}
                    disabled={updateCardMutation.isPending}
                    onClick={handleToggleBlocked}
                    className={cn(
                      "h-7 px-2.5 text-[11px]",
                      card.blocked &&
                        "bg-red-600 text-white hover:bg-red-700 dark:bg-red-600 dark:text-white dark:hover:bg-red-500",
                    )}
                  >
                    <Ban className="h-3 w-3" />
                    <span>{card.blocked ? "Blocked" : "Mark blocked"}</span>
                  </Button>
                </div>

                {(card.blocked ||
                  (card.blockedReason !== null && card.blockedReason.length > 0)) && (
                  <div className="space-y-1">
                    <label
                      htmlFor="drawer-blocked-reason"
                      className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                    >
                      Blocked reason
                    </label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id="drawer-blocked-reason"
                        value={blockedReasonDraft}
                        onChange={(e) => setBlockedReasonDraft(e.target.value)}
                        onBlur={handleSaveBlockedReason}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleSaveBlockedReason();
                          }
                        }}
                        placeholder="Why is this card blocked?"
                        className="h-8 flex-1 text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          updateCardMutation.isPending ||
                          (blockedReasonDraft.trim() || null) === card.blockedReason
                        }
                        onClick={handleSaveBlockedReason}
                        className="h-8 px-2.5 text-xs"
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                    Blocked by cards ({card.blockedByCardIds.length})
                  </div>

                  {card.blockedByCardIds.length > 0 && (
                    <ul className="space-y-1.5">
                      {card.blockedByCardIds.map((blockerId) => {
                        const blocker = boardCardMap.get(blockerId);
                        const isBlockerDone =
                          blocker !== undefined && isTerminalLane(resolvedWorkflow, blocker.column);
                        return (
                          <li
                            key={blockerId}
                            className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                          >
                            <button
                              type="button"
                              disabled={onSelectCard === undefined}
                              onClick={() => onSelectCard?.(blockerId)}
                              className={cn(
                                "flex min-w-0 flex-1 items-center gap-2 text-left",
                                onSelectCard !== undefined &&
                                  "cursor-pointer hover:text-zinc-950 hover:underline dark:hover:text-zinc-50",
                              )}
                            >
                              <span
                                className={cn(
                                  "h-2 w-2 shrink-0 rounded-full",
                                  blocker !== undefined
                                    ? getColumnMeta(blocker.column, resolvedWorkflow).dotClass
                                    : "bg-zinc-400",
                                )}
                                title={
                                  blocker !== undefined
                                    ? getColumnMeta(blocker.column, resolvedWorkflow).label
                                    : undefined
                                }
                              />
                              <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                                {blocker?.title ?? blockerId}
                              </span>
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              {isBlockerDone && (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                                  Done
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleUnlinkBlockerCard(blockerId)}
                                aria-label={`Unlink blocker ${blocker?.title ?? blockerId}`}
                                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  <div className="flex items-center gap-2">
                    <Select
                      aria-label="Select blocking card to link"
                      value={linkBlockerCardId}
                      onChange={(e) => setLinkBlockerCardId(e.target.value)}
                      className="min-w-0 flex-1"
                    >
                      <option value="">Select blocking card…</option>
                      {availableBlockerCards.map((other) => (
                        <option key={other.id} value={other.id}>
                          [{getColumnMeta(other.column, resolvedWorkflow).label}] {other.title}
                        </option>
                      ))}
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={linkBlockerCardId.length === 0 || updateCardMutation.isPending}
                      onClick={handleLinkBlockerCard}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Link</span>
                    </Button>
                  </div>
                </div>
              </section>

              {/* Claim status section */}
              <section className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                    <Bot className="h-3.5 w-3.5" />
                    <span>Agent Claim & Lease</span>
                  </h3>
                  {card.claimedBy !== null && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={releaseClaimMutation.isPending}
                      onClick={() => releaseClaimMutation.mutate()}
                    >
                      <Unlock className="h-3 w-3" />
                      <span>{releaseClaimMutation.isPending ? "Releasing…" : "Release"}</span>
                    </Button>
                  )}
                </div>

                {card.claimedBy === null ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Unclaimed ({card.agentStatus}). Move to Ready for an agent to claim.
                  </p>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="gap-1 font-mono text-[11px]">
                        <Bot className="h-3 w-3" />
                        <span>{card.claimedBy}</span>
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {card.agentStatus}
                      </Badge>
                      {leaseStatus !== null && (
                        <Badge
                          variant={leaseStatus.isStale ? "warning" : "secondary"}
                          className="gap-1 font-mono text-[11px]"
                        >
                          <Clock className="h-3 w-3" />
                          <span>{leaseStatus.label}</span>
                        </Badge>
                      )}
                    </div>
                    {card.progressNote !== null && card.progressNote.length > 0 && (
                      <p className="text-zinc-700 dark:text-zinc-300">{card.progressNote}</p>
                    )}
                    {card.leaseExpiresAt !== null && (
                      <p className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        Lease expires: {new Date(card.leaseExpiresAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                )}
              </section>

              {/* Linked Arti Artifacts */}
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Linked Artifacts ({card.linkedArtifactIds.length})</span>
                </h3>

                {card.linkedArtifactIds.length > 0 && (
                  <ul className="space-y-1.5">
                    {card.linkedArtifactIds.map((artId) => {
                      const art = artifactMap.get(artId);
                      return (
                        <li
                          key={artId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                              {art?.title ?? artId}
                            </p>
                            {art !== undefined && (
                              <p className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                                {art.id} · v{art.latestVersionNumber}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <a
                              href={`/a/${encodeURIComponent(artId)}`}
                              target="_blank"
                              rel="noreferrer"
                              title="Open in Studio"
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              <span>Open</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleUnlinkArtifact(artId)}
                              aria-label={`Unlink ${art?.title ?? artId}`}
                              className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="flex items-center gap-2">
                  <Select
                    aria-label="Select artifact to link"
                    value={linkArtifactId}
                    onChange={(e) => setLinkArtifactId(e.target.value)}
                    className="min-w-0 flex-1"
                  >
                    <option value="">Link workspace artifact…</option>
                    {availableArtifactsToLink.map((art) => (
                      <option key={art.id} value={art.id}>
                        {art.title}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={linkArtifactId.length === 0 || updateCardMutation.isPending}
                    onClick={handleLinkArtifact}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Link</span>
                  </Button>
                </div>
              </section>

              {/* External Links */}
              <section className="space-y-2.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
                  <Link2 className="h-3.5 w-3.5" />
                  <span>External Links ({card.externalLinks.length})</span>
                </h3>

                {card.externalLinks.length > 0 && (
                  <ul className="space-y-1.5">
                    {card.externalLinks.map((link, idx) => (
                      <li
                        key={`${link.label}:${link.url}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                      >
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-w-0 items-center gap-1.5 font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          <span className="truncate">{link.label}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => handleRemoveExternalLink(idx)}
                          aria-label={`Remove link ${link.label}`}
                          className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800 dark:hover:text-red-400"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={handleAddExternalLink} className="space-y-2">
                  <Input
                    value={extLabel}
                    onChange={(e) => setExtLabel(e.target.value)}
                    placeholder="Label (e.g. GitHub PR #42)"
                    aria-label="External link label"
                    className="h-8 text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <Input
                      type="url"
                      value={extUrl}
                      onChange={(e) => setExtUrl(e.target.value)}
                      placeholder="https://…"
                      aria-label="External link URL"
                      className="h-8 flex-1 text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={
                        extLabel.trim().length === 0 ||
                        extUrl.trim().length === 0 ||
                        updateCardMutation.isPending
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </Button>
                  </div>
                </form>
              </section>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
