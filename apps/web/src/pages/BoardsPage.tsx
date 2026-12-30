import {
  type BoardInboxItem,
  type BoardSummary,
  buildFolderTree,
  listWorkflowPresets,
  resolveBoardWorkflow,
  type WorkflowPresetId,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  Bot,
  FileText,
  Folder as FolderIcon,
  Kanban,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { AppShell } from "../components/AppShell";
import {
  CARD_PRIORITY_META,
  formatRelativeTime,
  getWorkflowLaneMeta,
  isSpecArtifact,
  sortArtifactsForSpecPicker,
} from "../components/boards/board-helpers";
import { InlineInputResolver } from "../components/boards/InlineInputResolver";
import { Badge, Button, Card, cn, Input, Modal, Select, Textarea } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
import { flattenFolderTreeOptions } from "../lib/folders";

export function BoardsPage() {
  const { authMode, isLoading: authLoading, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [selectedFolderId, setSelectedFolderId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [answeringCardId, setAnsweringCardId] = useState<string | null>(null);

  // New Board Modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newFolderId, setNewFolderId] = useState("");
  const [newSpecArtifactId, setNewSpecArtifactId] = useState("");
  const [newWorkflowPresetId, setNewWorkflowPresetId] = useState<WorkflowPresetId>("default");
  const [createError, setCreateError] = useState<string | null>(null);

  const workflowPresets = useMemo(() => listWorkflowPresets(), []);

  // Delete Board confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<BoardSummary | null>(null);

  useEffect(() => {
    if (!authLoading && authMode === "multi-user" && !isAuthenticated) {
      void navigate({ to: "/login", replace: true });
    }
  }, [authLoading, authMode, isAuthenticated, navigate]);

  const queryEnabled = !authLoading && (authMode === "local" || isAuthenticated);

  const foldersQuery = useQuery({
    queryKey: ["folders"],
    queryFn: () => apiClient.listFolders(),
    enabled: queryEnabled,
  });

  const boardsQuery = useQuery({
    queryKey: ["boards", selectedFolderId],
    queryFn: () => apiClient.listBoards(selectedFolderId.length > 0 ? selectedFolderId : undefined),
    enabled: queryEnabled,
  });

  const inboxQuery = useQuery({
    queryKey: ["boards-inbox"],
    queryFn: () => apiClient.getBoardsInbox(),
    enabled: queryEnabled,
    refetchInterval: 15_000,
  });

  const artifactsQuery = useQuery({
    queryKey: ["artifacts", "spec-picker"],
    queryFn: () => apiClient.listArtifacts({ limit: 100, sort: "updatedAt", order: "desc" }),
    enabled: queryEnabled && createOpen,
  });

  const folders = foldersQuery.data?.items ?? [];
  const folderMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const folder of folders) {
      map.set(folder.id, folder.name);
    }
    return map;
  }, [folders]);

  const folderOptions = useMemo(() => {
    const tree = buildFolderTree(folders);
    return flattenFolderTreeOptions(tree);
  }, [folders]);

  const specPickerArtifacts = useMemo(
    () => sortArtifactsForSpecPicker(artifactsQuery.data?.items ?? []),
    [artifactsQuery.data?.items],
  );

  const boards = boardsQuery.data?.items ?? [];
  const filteredBoards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length === 0) return boards;
    return boards.filter(
      (b) => b.title.toLowerCase().includes(q) || Boolean(b.description?.toLowerCase().includes(q)),
    );
  }, [boards, searchQuery]);

  const inboxItems = inboxQuery.data?.items ?? [];

  const createBoardMutation = useMutation({
    mutationFn: () =>
      apiClient.createBoard({
        title: newTitle.trim(),
        ...(newDescription.trim().length > 0 ? { description: newDescription.trim() } : {}),
        ...(newFolderId.length > 0 ? { folderId: newFolderId } : {}),
        ...(newSpecArtifactId.length > 0 ? { specArtifactId: newSpecArtifactId } : {}),
        workflowPresetId: newWorkflowPresetId,
      }),
    onSuccess: (created) => {
      setCreateOpen(false);
      setNewTitle("");
      setNewDescription("");
      setNewFolderId("");
      setNewSpecArtifactId("");
      setNewWorkflowPresetId("default");
      setCreateError(null);
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      void navigate({ to: "/b/$boardId", params: { boardId: created.id } });
    },
    onError: (err) => {
      setCreateError(err instanceof ApiClientError ? err.message : "Failed to create board");
    },
  });

  const deleteBoardMutation = useMutation({
    mutationFn: (boardId: string) => apiClient.deleteBoard(boardId),
    onSuccess: () => {
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      void queryClient.invalidateQueries({ queryKey: ["boards-inbox"] });
    },
  });

  const answerInboxMutation = useMutation({
    mutationFn: ({ item, answer }: { readonly item: BoardInboxItem; readonly answer: string }) => {
      setAnsweringCardId(item.card.id);
      return apiClient.answerBoardCardInput(item.boardId, item.card.id, {
        answer,
        answeredBy: user?.name || user?.email || "Human",
      });
    },
    onSuccess: (_card, variables) => {
      // Optimistically remove from inbox immediately
      queryClient.setQueryData<{ items: BoardInboxItem[]; totalNeedsInput: number }>(
        ["boards-inbox"],
        (prev) => {
          if (prev === undefined) return prev;
          const nextItems = prev.items.filter((i) => i.card.id !== variables.item.card.id);
          return {
            items: nextItems,
            totalNeedsInput: Math.max(0, nextItems.length),
          };
        },
      );
      void queryClient.invalidateQueries({ queryKey: ["boards-inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      void queryClient.invalidateQueries({ queryKey: ["board", variables.item.boardId] });
    },
    onSettled: () => {
      setAnsweringCardId(null);
    },
  });

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (newTitle.trim().length === 0) {
      setCreateError("Board title is required");
      return;
    }
    setCreateError(null);
    createBoardMutation.mutate();
  };

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Boards</h1>
            <p className="mt-0.5 text-sm text-zinc-500 dark:text-[#A3A3A3]">
              Agent-native Kanban workspaces with live leases, spec sync, and human-in-the-loop
              unblocking.
            </p>
          </div>
          <Button
            variant="primary"
            onClick={() => {
              setNewTitle("");
              setNewDescription("");
              setNewFolderId(selectedFolderId);
              setNewSpecArtifactId("");
              setNewWorkflowPresetId("default");
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            <span>New Board</span>
          </Button>
        </div>

        {/* Needs Your Input Inbox strip */}
        {inboxItems.length > 0 && (
          <section
            aria-label="Needs Your Input Inbox"
            className="rounded-xl border border-amber-300/80 bg-amber-50/60 p-4 dark:border-amber-500/40 dark:bg-amber-950/20"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Needs Your Input
                </h2>
                <Badge variant="warning" className="font-mono text-[11px]">
                  {inboxItems.length}
                </Badge>
              </div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Answer inline to immediately unblock waiting agents
              </span>
            </div>

            <div className="space-y-2.5">
              {inboxItems.map((item) => {
                const isSubmitting = answeringCardId === item.card.id;
                return (
                  <div
                    key={item.card.id}
                    className="flex flex-col gap-2.5 rounded-lg border border-amber-200/80 bg-white p-3.5 shadow-2xs dark:border-amber-500/30 dark:bg-zinc-900/90"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Link
                          to="/b/$boardId"
                          params={{ boardId: item.boardId }}
                          className="inline-flex items-center gap-1 rounded bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700 transition-colors hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                        >
                          <Kanban className="h-3 w-3" />
                          <span className="truncate max-w-[180px]">{item.boardTitle}</span>
                        </Link>
                        <span
                          className={cn(
                            "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                            CARD_PRIORITY_META[item.card.priority].badgeClass,
                          )}
                        >
                          {CARD_PRIORITY_META[item.card.priority].label}
                        </span>
                        <Link
                          to="/b/$boardId"
                          params={{ boardId: item.boardId }}
                          className="truncate text-sm font-medium text-zinc-950 hover:underline dark:text-zinc-50"
                        >
                          {item.card.title}
                        </Link>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                        {item.card.claimedBy !== null && (
                          <Badge variant="outline" className="gap-1 font-mono text-[11px]">
                            <Bot className="h-3 w-3" />
                            <span>{item.card.claimedBy}</span>
                          </Badge>
                        )}
                        <span className="font-mono text-[11px]">
                          {formatRelativeTime(item.card.updatedAt)}
                        </span>
                      </div>
                    </div>

                    {item.card.inputRequest !== null && (
                      <>
                        <p className="text-sm text-zinc-800 dark:text-zinc-200">
                          {item.card.inputRequest.question}
                        </p>
                        <InlineInputResolver
                          inputRequest={item.card.inputRequest}
                          isSubmitting={isSubmitting}
                          onSubmit={(answer) => answerInboxMutation.mutate({ item, answer })}
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Toolbar & Folder Filter Pills */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] max-w-md flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search boards…"
                aria-label="Search boards"
                className="flex h-9 w-full rounded-md border border-zinc-300 bg-white pr-3 pl-9 text-sm text-zinc-900 shadow-xs transition-colors placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 dark:border-[#262626] dark:bg-[#111111] dark:text-[#F5F5F5] dark:placeholder:text-[#737373] dark:focus-visible:ring-[#F5F5F5]"
              />
            </div>
          </div>

          {folders.length > 0 && (
            <fieldset
              aria-label="Filter by folder"
              className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
            >
              <button
                type="button"
                onClick={() => setSelectedFolderId("")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                  selectedFolderId === ""
                    ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                    : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100",
                )}
              >
                <span>All Folders</span>
              </button>
              {folders.map((folder) => {
                const active = selectedFolderId === folder.id;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => setSelectedFolderId(active ? "" : folder.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors cursor-pointer",
                      active
                        ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950"
                        : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100",
                    )}
                  >
                    <FolderIcon className="h-3 w-3" />
                    <span>{folder.name}</span>
                  </button>
                );
              })}
            </fieldset>
          )}
        </div>

        {/* Boards Grid */}
        {boardsQuery.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((idx) => (
              <Card key={idx} className="h-44 animate-pulse p-5" />
            ))}
          </div>
        ) : boardsQuery.isError ? (
          <Card className="p-8 text-center">
            <p className="text-sm font-medium text-red-600 dark:text-red-400">
              Failed to load boards.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void boardsQuery.refetch()}
            >
              Retry
            </Button>
          </Card>
        ) : filteredBoards.length === 0 ? (
          <Card className="p-10 text-center dark:border-[#262626] dark:bg-[#0A0A0A]">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-[#262626] dark:bg-[#111111] dark:text-[#F5F5F5]">
              <Kanban className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold">
              {searchQuery.trim().length > 0 || selectedFolderId.length > 0
                ? "No matching boards"
                : "No boards yet"}
            </h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-[#A3A3A3]">
              Create a Kanban board from scratch or seed one directly from an Arti Spec artifact.
            </p>
            <div className="mt-5">
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                <span>New Board</span>
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredBoards.map((board) => {
              const folderName = board.folderId !== null ? folderMap.get(board.folderId) : null;
              return (
                <Card
                  key={board.id}
                  onClick={() =>
                    void navigate({ to: "/b/$boardId", params: { boardId: board.id } })
                  }
                  className="group relative flex cursor-pointer flex-col justify-between p-5 transition-colors hover:border-zinc-400 dark:border-[#262626] dark:bg-[#0A0A0A] dark:hover:border-[#404040]"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-base font-semibold text-zinc-950 group-hover:underline dark:text-zinc-50">
                          {board.title}
                        </h3>
                        {board.description !== null && board.description.length > 0 && (
                          <p className="mt-1 line-clamp-2 text-xs text-zinc-500 dark:text-[#A3A3A3]">
                            {board.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete board ${board.title}`}
                        title="Delete board"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(board);
                        }}
                        className="rounded-md p-1.5 text-zinc-400 opacity-0 transition-opacity hover:bg-zinc-100 hover:text-red-600 group-hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-zinc-800 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {board.needsInputCount > 0 && (
                        <Badge variant="warning" className="gap-1 font-mono text-[11px]">
                          <AlertTriangle className="h-3 w-3" />
                          <span>{board.needsInputCount} Needs Input</span>
                        </Badge>
                      )}
                      {folderName !== null && folderName !== undefined && (
                        <Badge variant="outline" className="gap-1 text-[11px]">
                          <FolderIcon className="h-3 w-3" />
                          <span>{folderName}</span>
                        </Badge>
                      )}
                      {board.specArtifactId !== null && (
                        <Badge variant="secondary" className="gap-1 text-[11px]">
                          <FileText className="h-3 w-3" />
                          <span>Spec linked</span>
                        </Badge>
                      )}
                    </div>
                  </div>

                  {/* Mini column counts summary */}
                  <div className="mt-5 border-t border-zinc-100 pt-3 dark:border-zinc-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono">
                        {resolveBoardWorkflow(board.workflow)
                          .lanes.filter(
                            (lane) =>
                              lane.role !== "backlog" || (board.cardCounts[lane.id] ?? 0) > 0,
                          )
                          .slice(0, 5)
                          .map((lane) => {
                            const meta = getWorkflowLaneMeta(lane);
                            const count = board.cardCounts[lane.id] ?? 0;
                            return (
                              <span
                                key={lane.id}
                                title={`${lane.label}: ${count}`}
                                className="inline-flex items-center gap-1 rounded bg-zinc-100/90 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:bg-zinc-800/80 dark:text-zinc-400"
                              >
                                <span className={cn("h-1.5 w-1.5 rounded-full", meta.dotClass)} />
                                <span className="font-semibold text-zinc-900 dark:text-zinc-200">
                                  {count}
                                </span>
                                <span className="max-w-[72px] truncate">{lane.label}</span>
                              </span>
                            );
                          })}
                        {resolveBoardWorkflow(board.workflow).lanes.length > 5 && (
                          <span className="text-[10px] text-zinc-400">
                            +{resolveBoardWorkflow(board.workflow).lanes.length - 5}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[10px]">
                        {formatRelativeTime(board.updatedAt)}
                      </span>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* New Board Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Board"
        description="Create a Kanban board and optionally seed cards from an Arti Spec artifact."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {createError !== null && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
              {createError}
            </div>
          )}

          <div>
            <label
              htmlFor="new-board-title"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Title
            </label>
            <Input
              id="new-board-title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Arti Boards Phase 2"
              autoFocus
            />
          </div>

          <div>
            <label
              htmlFor="new-board-description"
              className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Description <span className="font-normal text-zinc-400">(optional)</span>
            </label>
            <Textarea
              id="new-board-description"
              rows={3}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Goals, scope, or agent instructions for this board…"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="new-board-folder"
                className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                Folder <span className="font-normal text-zinc-400">(optional)</span>
              </label>
              <Select
                id="new-board-folder"
                value={newFolderId}
                onChange={(e) => setNewFolderId(e.target.value)}
              >
                <option value="">No folder</option>
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="new-board-spec"
                className="mb-1 flex items-center gap-1 text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                <Sparkles className="h-3 w-3 text-zinc-400" />
                <span>Seed from Spec Artifact</span>
              </label>
              <Select
                id="new-board-spec"
                value={newSpecArtifactId}
                onChange={(e) => setNewSpecArtifactId(e.target.value)}
              >
                <option value="">None (empty board)</option>
                {specPickerArtifacts.map((art) => (
                  <option key={art.id} value={art.id}>
                    {isSpecArtifact(art) ? "[Spec] " : ""}
                    {art.title}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Workflow Preset
            </span>
            <div className="space-y-1.5">
              {workflowPresets.map((preset) => {
                const selected = newWorkflowPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setNewWorkflowPresetId(preset.id)}
                    className={cn(
                      "flex w-full flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer",
                      selected
                        ? "border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900/10 dark:border-zinc-200 dark:bg-zinc-800/70 dark:ring-zinc-200/10"
                        : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {preset.name}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                        {preset.workflow.lanes.length} lanes
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createBoardMutation.isPending}>
              {createBoardMutation.isPending ? "Creating…" : "Create Board"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Board Confirmation Modal */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Board"
        {...(deleteTarget !== null
          ? {
              description: `Are you sure you want to delete "${deleteTarget.title}"? This removes the board from your workspace.`,
            }
          : {})}
      >
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={deleteBoardMutation.isPending}
            onClick={() => {
              if (deleteTarget !== null) {
                deleteBoardMutation.mutate(deleteTarget.id);
              }
            }}
          >
            {deleteBoardMutation.isPending ? "Deleting…" : "Delete Board"}
          </Button>
        </div>
      </Modal>
    </AppShell>
  );
}
