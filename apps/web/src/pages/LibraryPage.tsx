import {
  ARTIFACT_MIME_TYPES,
  type Artifact,
  type ArtifactMimeType,
  type ArtifactSortField,
  buildFolderTree,
  type FolderSummary,
  MIME_REGISTRY,
  type SortOrder,
  VISIBILITIES,
  type Visibility,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronRight,
  Clock,
  ExternalLink,
  FileCode2,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  GitFork,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "../components/AppShell";
import { FolderShareModal } from "../components/FolderShareModal";
import { FolderTree } from "../components/FolderTree";
import { Badge, Button, Card, cn, Input, Modal, Select, Textarea } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
import { flattenFolderTreeOptions, getFolderBreadcrumb, getValidMoveTargets } from "../lib/folders";
import { STARTER_TEMPLATES } from "../lib/starter-templates";

function formatRelativeTime(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return iso;
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function VisibilityBadge({ visibility }: { readonly visibility: Visibility }) {
  if (visibility === "public") {
    return (
      <Badge variant="success" className="gap-1">
        <Globe className="h-3 w-3" />
        <span>Public</span>
      </Badge>
    );
  }
  if (visibility === "unlisted") {
    return (
      <Badge variant="warning" className="gap-1">
        <Link2 className="h-3 w-3" />
        <span>Unlisted</span>
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1">
      <Lock className="h-3 w-3" />
      <span>Private</span>
    </Badge>
  );
}

type SortOption = `${ArtifactSortField}:${SortOrder}`;

export function LibraryPage() {
  const { authMode, isLoading: authLoading, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [mimeFilter, setMimeFilter] = useState<ArtifactMimeType | "">("");
  const [visibilityFilter, setVisibilityFilter] = useState<Visibility | "">("");
  const [sortOption, setSortOption] = useState<SortOption>("updatedAt:desc");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");

  // New Artifact modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newMimeType, setNewMimeType] = useState<ArtifactMimeType>("application/vnd.arti.react");
  const [newTitle, setNewTitle] = useState(STARTER_TEMPLATES["application/vnd.arti.react"].title);
  const [newVisibility, setNewVisibility] = useState<Visibility>("private");
  const [newArtifactFolderId, setNewArtifactFolderId] = useState<string>("");
  const [newTags, setNewTags] = useState("");
  const [newContent, setNewContent] = useState(
    STARTER_TEMPLATES["application/vnd.arti.react"].content,
  );
  const [titleCustomized, setTitleCustomized] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Artifact | null>(null);

  // Folder modals state
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderParentId, setNewFolderParentId] = useState<string>("");
  const [folderFormError, setFolderFormError] = useState<string | null>(null);

  const [renameFolderTarget, setRenameFolderTarget] = useState<FolderSummary | null>(null);
  const [renameFolderName, setRenameFolderName] = useState("");

  const [moveFolderTarget, setMoveFolderTarget] = useState<FolderSummary | null>(null);
  const [moveFolderParentId, setMoveFolderParentId] = useState<string>("");

  const [deleteFolderTarget, setDeleteFolderTarget] = useState<FolderSummary | null>(null);
  const [shareFolderTarget, setShareFolderTarget] = useState<FolderSummary | null>(null);

  const [moveArtifactTarget, setMoveArtifactTarget] = useState<Artifact | null>(null);
  const [moveArtifactFolderId, setMoveArtifactFolderId] = useState<string>("");

  useEffect(() => {
    if (!authLoading && authMode === "multi-user" && !isAuthenticated) {
      void navigate({ to: "/login", replace: true });
    }
  }, [authLoading, authMode, isAuthenticated, navigate]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const [sortField, sortOrder] = sortOption.split(":") as [ArtifactSortField, SortOrder];

  const foldersQuery = useQuery({
    queryKey: ["folders"],
    queryFn: () => apiClient.listFolders(),
    enabled: !authLoading && isAuthenticated,
  });

  const folders = foldersQuery.data?.items ?? [];

  const folderOptions = useMemo(() => {
    const tree = buildFolderTree(folders);
    return flattenFolderTreeOptions(tree);
  }, [folders]);

  const activeFolder = useMemo((): FolderSummary | null => {
    if (selectedFolderId === null || selectedFolderId === "root") {
      return null;
    }
    return folders.find((f) => f.id === selectedFolderId) ?? null;
  }, [folders, selectedFolderId]);

  const breadcrumb = useMemo(
    () => (activeFolder !== null ? getFolderBreadcrumb(activeFolder.id, folders) : []),
    [activeFolder, folders],
  );

  const directSubfolders = useMemo(() => {
    if (activeFolder === null) {
      return [];
    }
    return folders
      .filter((f) => f.parentId === activeFolder.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeFolder, folders]);

  const validMoveFolderTargets = useMemo(() => {
    if (moveFolderTarget === null) {
      return [];
    }
    return getValidMoveTargets(moveFolderTarget.id, folders);
  }, [moveFolderTarget, folders]);

  // Keep share modal folder synced with latest query data
  const liveShareFolder = useMemo((): FolderSummary | null => {
    if (shareFolderTarget === null) return null;
    return folders.find((f) => f.id === shareFolderTarget.id) ?? shareFolderTarget;
  }, [folders, shareFolderTarget]);

  const artifactsQuery = useQuery({
    queryKey: [
      "artifacts",
      selectedFolderId,
      searchQuery,
      mimeFilter,
      visibilityFilter,
      sortField,
      sortOrder,
    ],
    queryFn: () =>
      apiClient.listArtifacts({
        ...(selectedFolderId !== null ? { folderId: selectedFolderId } : {}),
        ...(searchQuery.trim().length > 0 ? { q: searchQuery.trim() } : {}),
        ...(mimeFilter !== "" ? { mimeType: mimeFilter } : {}),
        ...(visibilityFilter !== "" ? { visibility: visibilityFilter } : {}),
        sort: sortField,
        order: sortOrder,
        limit: 50,
      }),
    enabled: !authLoading && isAuthenticated,
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const parsedTags = newTags
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      return apiClient.createArtifact({
        title: newTitle.trim(),
        mimeType: newMimeType,
        visibility: newVisibility,
        ...(newArtifactFolderId.length > 0 ? { folderId: newArtifactFolderId } : {}),
        ...(parsedTags.length > 0 ? { tags: parsedTags } : {}),
        content: newContent,
      });
    },
    onSuccess: (created) => {
      setCreateOpen(false);
      setCreateError(null);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
      void navigate({ to: "/a/$id", params: { id: created.artifact.id } });
    },
    onError: (err) => {
      setCreateError(err instanceof ApiClientError ? err.message : "Failed to create artifact");
    },
  });

  const forkMutation = useMutation({
    mutationFn: (artifactId: string) => apiClient.forkArtifact(artifactId),
    onSuccess: (forked) => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
      void navigate({ to: "/a/$id", params: { id: forked.artifact.id } });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (artifactId: string) => apiClient.deleteArtifact(artifactId),
    onSuccess: () => {
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
  });

  const createFolderMutation = useMutation({
    mutationFn: () =>
      apiClient.createFolder({
        name: newFolderName.trim(),
        parentId: newFolderParentId.length > 0 ? newFolderParentId : null,
      }),
    onSuccess: (created) => {
      setCreateFolderOpen(false);
      setNewFolderName("");
      setFolderFormError(null);
      setSelectedFolderId(created.id);
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (err) => {
      setFolderFormError(err instanceof ApiClientError ? err.message : "Failed to create folder");
    },
  });

  const renameFolderMutation = useMutation({
    mutationFn: () => {
      if (renameFolderTarget === null) {
        throw new Error("No folder selected");
      }
      return apiClient.updateFolder(renameFolderTarget.id, { name: renameFolderName.trim() });
    },
    onSuccess: () => {
      setRenameFolderTarget(null);
      setFolderFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (err) => {
      setFolderFormError(err instanceof ApiClientError ? err.message : "Failed to rename folder");
    },
  });

  const moveFolderMutation = useMutation({
    mutationFn: () => {
      if (moveFolderTarget === null) {
        throw new Error("No folder selected");
      }
      return apiClient.moveFolder(moveFolderTarget.id, {
        parentId: moveFolderParentId.length > 0 ? moveFolderParentId : null,
      });
    },
    onSuccess: () => {
      setMoveFolderTarget(null);
      setFolderFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (err) => {
      setFolderFormError(err instanceof ApiClientError ? err.message : "Failed to move folder");
    },
  });

  const deleteFolderMutation = useMutation({
    mutationFn: (folderId: string) => apiClient.deleteFolder(folderId),
    onSuccess: (_data, deletedId) => {
      if (selectedFolderId === deletedId) {
        setSelectedFolderId(null);
      }
      setDeleteFolderTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
    },
  });

  const moveArtifactMutation = useMutation({
    mutationFn: () => {
      if (moveArtifactTarget === null) {
        throw new Error("No artifact selected");
      }
      return apiClient.updateArtifact(moveArtifactTarget.id, {
        folderId: moveArtifactFolderId.length > 0 ? moveArtifactFolderId : null,
      });
    },
    onSuccess: () => {
      setMoveArtifactTarget(null);
      setFolderFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (err) => {
      setFolderFormError(err instanceof ApiClientError ? err.message : "Failed to move artifact");
    },
  });

  const openCreateModalWithMime = (mimeType: ArtifactMimeType): void => {
    const template = STARTER_TEMPLATES[mimeType];
    setNewMimeType(mimeType);
    setNewTitle(template.title);
    setNewContent(template.content);
    setNewVisibility("private");
    setNewArtifactFolderId(activeFolder !== null ? activeFolder.id : "");
    setNewTags("");
    setTitleCustomized(false);
    setCreateError(null);
    setCreateOpen(true);
  };

  const openCreateFolderModal = (defaultParentId: string | null): void => {
    setNewFolderName("");
    setNewFolderParentId(defaultParentId ?? "");
    setFolderFormError(null);
    setCreateFolderOpen(true);
  };

  const openRenameFolderModal = (folder: FolderSummary): void => {
    setRenameFolderTarget(folder);
    setRenameFolderName(folder.name);
    setFolderFormError(null);
  };

  const openMoveFolderModal = (folder: FolderSummary): void => {
    setMoveFolderTarget(folder);
    setMoveFolderParentId(folder.parentId ?? "");
    setFolderFormError(null);
  };

  const openMoveArtifactModal = (artifact: Artifact): void => {
    setMoveArtifactTarget(artifact);
    setMoveArtifactFolderId(artifact.folderId ?? "");
    setFolderFormError(null);
  };

  const handleSelectTemplateMime = (mimeType: ArtifactMimeType): void => {
    const template = STARTER_TEMPLATES[mimeType];
    setNewMimeType(mimeType);
    if (!titleCustomized) {
      setNewTitle(template.title);
    }
    setNewContent(template.content);
  };

  const handleUploadFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    const text = await file.text();
    setNewContent(text);
    if (!titleCustomized) {
      setNewTitle(file.name.replace(/\.[^.]+$/, "") || file.name);
    }
    event.target.value = "";
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (newTitle.trim().length === 0) {
      setCreateError("Title is required");
      return;
    }
    if (newContent.length === 0) {
      setCreateError("Content cannot be empty");
      return;
    }
    setCreateError(null);
    createMutation.mutate();
  };

  const handleCreateFolderSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (newFolderName.trim().length === 0) {
      setFolderFormError("Folder name is required");
      return;
    }
    setFolderFormError(null);
    createFolderMutation.mutate();
  };

  const handleRenameFolderSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (renameFolderName.trim().length === 0) {
      setFolderFormError("Folder name is required");
      return;
    }
    setFolderFormError(null);
    renameFolderMutation.mutate();
  };

  const handleMoveFolderSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFolderFormError(null);
    moveFolderMutation.mutate();
  };

  const handleMoveArtifactSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setFolderFormError(null);
    moveArtifactMutation.mutate();
  };

  const items = artifactsQuery.data?.items ?? [];

  return (
    <AppShell>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {sidebarOpen && (
          <aside className="w-full shrink-0 lg:sticky lg:top-20 lg:w-64">
            <FolderTree
              folders={folders}
              selectedFolderId={selectedFolderId}
              onSelectFolder={setSelectedFolderId}
              onCreateFolder={(parentId) =>
                openCreateFolderModal(
                  parentId !== null ? parentId : activeFolder !== null ? activeFolder.id : null,
                )
              }
              onRenameFolder={openRenameFolderModal}
              onMoveFolder={openMoveFolderModal}
              onShareFolder={setShareFolderTarget}
              onDeleteFolder={setDeleteFolderTarget}
              isLoading={foldersQuery.isLoading}
            />
          </aside>
        )}

        <div className="min-w-0 flex-1 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Button
                variant="outline"
                size="icon"
                className="mt-0.5 h-8 w-8 shrink-0"
                onClick={() => setSidebarOpen((prev) => !prev)}
                aria-label={sidebarOpen ? "Hide folder sidebar" : "Show folder sidebar"}
                title={sidebarOpen ? "Hide folders" : "Show folders"}
              >
                {sidebarOpen ? (
                  <PanelLeftClose className="h-4 w-4" />
                ) : (
                  <PanelLeftOpen className="h-4 w-4" />
                )}
              </Button>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  {activeFolder !== null
                    ? activeFolder.name
                    : selectedFolderId === "root"
                      ? "Unfiled Artifacts"
                      : "Artifact Library"}
                </h1>
                <p className="mt-0.5 text-sm text-zinc-500 dark:text-[#A3A3A3]">
                  {activeFolder !== null
                    ? "Nested folder workspace with read-only link sharing."
                    : selectedFolderId === "root"
                      ? "Artifacts not assigned to any folder."
                      : "Versioned apps, diagrams, documents, and datasets rendered in an isolated sandbox."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  openCreateFolderModal(activeFolder !== null ? activeFolder.id : null)
                }
              >
                <FolderPlus className="h-4 w-4" />
                <span>New Folder</span>
              </Button>
              <Button
                variant="primary"
                onClick={() => openCreateModalWithMime("application/vnd.arti.react")}
              >
                <Plus className="h-4 w-4" />
                <span>New Artifact</span>
              </Button>
            </div>
          </div>

          {activeFolder !== null && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 dark:border-[#262626] dark:bg-[#0A0A0A]">
              <nav
                aria-label="Folder breadcrumb"
                className="flex min-w-0 flex-wrap items-center gap-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setSelectedFolderId(null)}
                  className="rounded px-1.5 py-0.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
                >
                  All Artifacts
                </button>
                {breadcrumb.map((crumb, idx) => {
                  const isLast = idx === breadcrumb.length - 1;
                  return (
                    <div key={crumb.id} className="flex items-center gap-1">
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-[#737373]" />
                      <button
                        type="button"
                        onClick={() => setSelectedFolderId(crumb.id)}
                        className={cn(
                          "rounded px-1.5 py-0.5 transition-colors cursor-pointer",
                          isLast
                            ? "font-medium text-zinc-950 dark:text-[#F5F5F5]"
                            : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5]",
                        )}
                      >
                        {crumb.name}
                      </button>
                    </div>
                  );
                })}
                <div className="ml-2">
                  <VisibilityBadge visibility={activeFolder.visibility} />
                </div>
              </nav>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openCreateFolderModal(activeFolder.id)}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>Subfolder</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShareFolderTarget(activeFolder)}
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>Share</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openRenameFolderModal(activeFolder)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Rename</span>
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openMoveFolderModal(activeFolder)}>
                  <FolderInput className="h-3.5 w-3.5" />
                  <span>Move</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-500 hover:text-red-600 dark:text-red-400"
                  onClick={() => setDeleteFolderTarget(activeFolder)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </Button>
              </div>
            </div>
          )}

          {directSubfolders.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
                Subfolders ({directSubfolders.length})
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {directSubfolders.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSelectedFolderId(sub.id)}
                    className="group flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 text-left transition-colors hover:border-zinc-400 hover:bg-zinc-50 dark:border-[#262626] dark:bg-[#0A0A0A] dark:hover:border-[#404040] dark:hover:bg-[#111111] cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FolderIcon className="h-4 w-4 shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-950 dark:text-[#A3A3A3] dark:group-hover:text-[#F5F5F5]" />
                      <span className="truncate text-sm font-medium text-zinc-900 dark:text-[#F5F5F5]">
                        {sub.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {sub.visibility === "public" && (
                        <Globe className="h-3.5 w-3.5 text-zinc-500 dark:text-[#A3A3A3]" />
                      )}
                      {sub.visibility === "unlisted" && (
                        <Link2 className="h-3.5 w-3.5 text-zinc-500 dark:text-[#A3A3A3]" />
                      )}
                      <span className="font-mono text-xs text-zinc-500 dark:text-[#737373]">
                        {sub.artifactCount}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search artifacts…"
                aria-label="Search artifacts"
                className="flex h-9 w-full rounded-md border border-zinc-300 bg-white pr-14 pl-9 text-sm text-zinc-900 shadow-xs transition-colors placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-900 dark:border-[#262626] dark:bg-[#111111] dark:text-[#F5F5F5] dark:placeholder:text-[#737373] dark:focus-visible:ring-[#F5F5F5]"
              />
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-[#262626] dark:bg-[#1A1A1A] dark:text-[#A3A3A3]">
                ⌘K
              </kbd>
            </div>

            <Select
              aria-label="Filter by MIME type"
              value={mimeFilter}
              onChange={(e) => setMimeFilter(e.target.value as ArtifactMimeType | "")}
              className="w-44"
            >
              <option value="">All types</option>
              {ARTIFACT_MIME_TYPES.map((mime) => (
                <option key={mime} value={mime}>
                  {MIME_REGISTRY[mime].label}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by visibility"
              value={visibilityFilter}
              onChange={(e) => setVisibilityFilter(e.target.value as Visibility | "")}
              className="w-36"
            >
              <option value="">All visibility</option>
              {VISIBILITIES.map((vis) => (
                <option key={vis} value={vis}>
                  {vis.charAt(0).toUpperCase() + vis.slice(1)}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Sort artifacts"
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
              className="w-44"
            >
              <option value="updatedAt:desc">Recently updated</option>
              <option value="createdAt:desc">Newest created</option>
              <option value="title:asc">Title (A–Z)</option>
              <option value="title:desc">Title (Z–A)</option>
            </Select>

            <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-[#262626]">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                className={cn(
                  "rounded px-2 py-1.5 transition-colors cursor-pointer",
                  viewMode === "grid"
                    ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-[#A3A3A3] dark:hover:text-[#F5F5F5]",
                )}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                className={cn(
                  "rounded px-2 py-1.5 transition-colors cursor-pointer",
                  viewMode === "list"
                    ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-[#A3A3A3] dark:hover:text-[#F5F5F5]",
                )}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>

          {artifactsQuery.isLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((idx) => (
                <Card key={idx} className="h-44 animate-pulse p-5" />
              ))}
            </div>
          ) : artifactsQuery.isError ? (
            <Card className="p-8 text-center">
              <p className="text-sm font-medium text-red-600 dark:text-red-400">
                Failed to load artifacts.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => void artifactsQuery.refetch()}
              >
                Retry
              </Button>
            </Card>
          ) : items.length === 0 ? (
            <Card className="p-8 text-center dark:border-[#262626] dark:bg-[#0A0A0A]">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-[#262626] dark:bg-[#111111] dark:text-[#F5F5F5]">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-base font-semibold">
                {activeFolder !== null
                  ? `No artifacts in "${activeFolder.name}"`
                  : "No artifacts found"}
              </h2>
              <p className="mt-1 text-sm text-zinc-500 dark:text-[#A3A3A3]">
                Start from a built-in template or connect an MCP agent in Settings.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {(
                  [
                    "application/vnd.arti.react",
                    "text/html",
                    "text/vnd.mermaid",
                    "text/markdown",
                    "application/vnd.arti.vega-lite",
                    "text/vnd.slides",
                  ] as const
                ).map((mime) => (
                  <Button
                    key={mime}
                    variant="outline"
                    size="sm"
                    onClick={() => openCreateModalWithMime(mime)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{MIME_REGISTRY[mime].label}</span>
                  </Button>
                ))}
              </div>
            </Card>
          ) : viewMode === "grid" ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((artifact) => (
                <Card
                  key={artifact.id}
                  className="group flex flex-col justify-between p-5 transition-colors hover:border-zinc-400 dark:border-[#262626] dark:bg-[#0A0A0A] dark:hover:border-[#404040]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {MIME_REGISTRY[artifact.mimeType].label}
                      </Badge>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-[11px]">
                          v{artifact.latestVersionNumber}
                        </Badge>
                        <VisibilityBadge visibility={artifact.visibility} />
                      </div>
                    </div>

                    <Link
                      to="/a/$id"
                      params={{ id: artifact.id }}
                      className="mt-3 block text-base font-semibold text-zinc-950 transition-colors hover:underline dark:text-[#F5F5F5]"
                    >
                      {artifact.title}
                    </Link>

                    <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-zinc-500 dark:text-[#A3A3A3]">
                      <FileCode2 className="h-3.5 w-3.5" />
                      <span>{artifact.entrypoint}</span>
                    </p>

                    {artifact.tags.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1">
                        {artifact.tags.slice(0, 4).map((tag) => (
                          <Badge key={tag} variant="outline" className="text-[11px]">
                            #{tag}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-[#1A1A1A]">
                    <span className="flex items-center gap-1 text-xs text-zinc-500 dark:text-[#A3A3A3]">
                      <Clock className="h-3 w-3" />
                      <span>{formatRelativeTime(artifact.updatedAt)}</span>
                    </span>
                    <div className="flex items-center gap-1">
                      <Link to="/a/$id" params={{ id: artifact.id }}>
                        <Button variant="ghost" size="sm" aria-label={`Open ${artifact.title}`}>
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Open</span>
                        </Button>
                      </Link>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => openMoveArtifactModal(artifact)}
                        aria-label={`Move ${artifact.title} to folder`}
                        title="Move to folder"
                      >
                        <FolderInput className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => forkMutation.mutate(artifact.id)}
                        aria-label={`Fork ${artifact.title}`}
                        title="Fork artifact"
                      >
                        <GitFork className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-red-500 hover:text-red-600"
                        onClick={() => setDeleteTarget(artifact)}
                        aria-label={`Delete ${artifact.title}`}
                        title="Delete artifact"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <Card className="divide-y divide-zinc-200 overflow-hidden dark:divide-[#1A1A1A] dark:border-[#262626] dark:bg-[#0A0A0A]">
              {items.map((artifact) => (
                <div
                  key={artifact.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-zinc-50 dark:hover:bg-[#111111]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to="/a/$id"
                        params={{ id: artifact.id }}
                        className="truncate text-sm font-semibold hover:underline"
                      >
                        {artifact.title}
                      </Link>
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {MIME_REGISTRY[artifact.mimeType].label}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        v{artifact.latestVersionNumber}
                      </Badge>
                      <VisibilityBadge visibility={artifact.visibility} />
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-zinc-500 dark:text-[#A3A3A3]">
                      <span className="font-mono">{artifact.entrypoint}</span>
                      <span>Updated {formatRelativeTime(artifact.updatedAt)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Link to="/a/$id" params={{ id: artifact.id }}>
                      <Button variant="outline" size="sm">
                        Open Studio
                      </Button>
                    </Link>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => openMoveArtifactModal(artifact)}
                      aria-label={`Move ${artifact.title} to folder`}
                      title="Move to folder"
                    >
                      <FolderInput className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => forkMutation.mutate(artifact.id)}
                      aria-label={`Fork ${artifact.title}`}
                    >
                      <GitFork className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-red-500 hover:text-red-600"
                      onClick={() => setDeleteTarget(artifact)}
                      aria-label={`Delete ${artifact.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      </div>

      {/* New Artifact Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Artifact"
        description="Choose any of the 11 supported artifact types with a ready-to-run starter template."
        className="max-w-2xl dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {createError !== null && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {createError}
            </p>
          )}

          <div className="space-y-1.5">
            <span className="block text-sm font-medium">Artifact Type (11 templates)</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {ARTIFACT_MIME_TYPES.map((mime) => {
                const selected = mime === newMimeType;
                return (
                  <button
                    key={mime}
                    type="button"
                    onClick={() => handleSelectTemplateMime(mime)}
                    className={cn(
                      "rounded-md border px-2.5 py-2 text-left text-xs transition-colors cursor-pointer",
                      selected
                        ? "border-zinc-900 bg-zinc-100 text-zinc-950 dark:border-[#F5F5F5] dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
                        : "border-zinc-200 hover:bg-zinc-50 dark:border-[#262626] dark:hover:bg-[#111111]",
                    )}
                  >
                    <div className="font-medium">{MIME_REGISTRY[mime].label}</div>
                    <div className="truncate font-mono text-[10px] text-zinc-500 dark:text-[#A3A3A3]">
                      {MIME_REGISTRY[mime].defaultEntrypoint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="new-artifact-title" className="block text-sm font-medium">
                Title
              </label>
              <Input
                id="new-artifact-title"
                required
                value={newTitle}
                onChange={(e) => {
                  setNewTitle(e.target.value);
                  setTitleCustomized(true);
                }}
                placeholder="My Artifact"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="new-artifact-visibility" className="block text-sm font-medium">
                Visibility
              </label>
              <Select
                id="new-artifact-visibility"
                value={newVisibility}
                onChange={(e) => setNewVisibility(e.target.value as Visibility)}
              >
                {VISIBILITIES.map((vis) => (
                  <option key={vis} value={vis}>
                    {vis.charAt(0).toUpperCase() + vis.slice(1)}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="new-artifact-folder" className="block text-sm font-medium">
                Folder (optional)
              </label>
              <Select
                id="new-artifact-folder"
                value={newArtifactFolderId}
                onChange={(e) => setNewArtifactFolderId(e.target.value)}
              >
                <option value="">Unfiled (Root)</option>
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="new-artifact-tags" className="block text-sm font-medium">
                Tags (comma-separated)
              </label>
              <Input
                id="new-artifact-tags"
                value={newTags}
                onChange={(e) => setNewTags(e.target.value)}
                placeholder="dashboard, analytics, q1"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="new-artifact-content" className="block text-sm font-medium">
                Initial Content ({MIME_REGISTRY[newMimeType].defaultEntrypoint})
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-zinc-700 hover:underline dark:text-[#D4D4D4]">
                <Upload className="h-3.5 w-3.5" />
                <span>Load from file</span>
                <input type="file" className="hidden" onChange={(e) => void handleUploadFile(e)} />
              </label>
            </div>
            <Textarea
              id="new-artifact-content"
              rows={8}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createMutation.isPending}>
              {createMutation.isPending ? "Creating…" : "Create Artifact"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Artifact Modal */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Artifact"
        description={
          deleteTarget !== null
            ? `Are you sure you want to delete "${deleteTarget.title}"? This action cannot be undone.`
            : ""
        }
        className="dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={deleteMutation.isPending}
            onClick={() => {
              if (deleteTarget !== null) {
                deleteMutation.mutate(deleteTarget.id);
              }
            }}
          >
            {deleteMutation.isPending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </Modal>

      {/* Create Folder Modal */}
      <Modal
        open={createFolderOpen}
        onClose={() => setCreateFolderOpen(false)}
        title="New Folder"
        description="Organize artifacts into nested folders."
        className="max-w-md dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <form onSubmit={handleCreateFolderSubmit} className="space-y-4">
          {folderFormError !== null && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {folderFormError}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="create-folder-name" className="block text-sm font-medium">
              Name
            </label>
            <Input
              id="create-folder-name"
              required
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g. Design Systems"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="create-folder-parent" className="block text-sm font-medium">
              Parent Folder
            </label>
            <Select
              id="create-folder-parent"
              value={newFolderParentId}
              onChange={(e) => setNewFolderParentId(e.target.value)}
            >
              <option value="">None (Top-level)</option>
              {folderOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setCreateFolderOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createFolderMutation.isPending}>
              {createFolderMutation.isPending ? "Creating…" : "Create Folder"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename Folder Modal */}
      <Modal
        open={renameFolderTarget !== null}
        onClose={() => setRenameFolderTarget(null)}
        title="Rename Folder"
        className="max-w-md dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <form onSubmit={handleRenameFolderSubmit} className="space-y-4">
          {folderFormError !== null && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {folderFormError}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="rename-folder-name" className="block text-sm font-medium">
              Folder Name
            </label>
            <Input
              id="rename-folder-name"
              required
              autoFocus
              value={renameFolderName}
              onChange={(e) => setRenameFolderName(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setRenameFolderTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={renameFolderMutation.isPending}>
              {renameFolderMutation.isPending ? "Saving…" : "Save Name"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Move Folder Modal */}
      <Modal
        open={moveFolderTarget !== null}
        onClose={() => setMoveFolderTarget(null)}
        title={moveFolderTarget !== null ? `Move "${moveFolderTarget.name}"` : "Move Folder"}
        description="Choose a new parent folder. Descendant folders are hidden to prevent cycles."
        className="max-w-md dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <form onSubmit={handleMoveFolderSubmit} className="space-y-4">
          {folderFormError !== null && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {folderFormError}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="move-folder-parent" className="block text-sm font-medium">
              Destination Parent
            </label>
            <Select
              id="move-folder-parent"
              value={moveFolderParentId}
              onChange={(e) => setMoveFolderParentId(e.target.value)}
            >
              <option value="">None (Top-level)</option>
              {validMoveFolderTargets.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setMoveFolderTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={moveFolderMutation.isPending}>
              {moveFolderMutation.isPending ? "Moving…" : "Move Folder"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Folder Modal */}
      <Modal
        open={deleteFolderTarget !== null}
        onClose={() => setDeleteFolderTarget(null)}
        title="Delete Folder"
        description={
          deleteFolderTarget !== null
            ? `Delete "${deleteFolderTarget.name}"? All nested subfolders will be removed, and any artifacts inside will be moved to Unfiled (Root).`
            : ""
        }
        className="max-w-md dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleteFolderTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={deleteFolderMutation.isPending}
            onClick={() => {
              if (deleteFolderTarget !== null) {
                deleteFolderMutation.mutate(deleteFolderTarget.id);
              }
            }}
          >
            {deleteFolderMutation.isPending ? "Deleting…" : "Delete Folder"}
          </Button>
        </div>
      </Modal>

      {/* Move Artifact to Folder Modal */}
      <Modal
        open={moveArtifactTarget !== null}
        onClose={() => setMoveArtifactTarget(null)}
        title={
          moveArtifactTarget !== null
            ? `Move "${moveArtifactTarget.title}"`
            : "Move Artifact to Folder"
        }
        description="Assign this artifact to any folder or move it back to Unfiled (Root)."
        className="max-w-md dark:border-[#262626] dark:bg-[#0A0A0A]"
      >
        <form onSubmit={handleMoveArtifactSubmit} className="space-y-4">
          {folderFormError !== null && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {folderFormError}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="move-artifact-folder" className="block text-sm font-medium">
              Destination Folder
            </label>
            <Select
              id="move-artifact-folder"
              value={moveArtifactFolderId}
              onChange={(e) => setMoveArtifactFolderId(e.target.value)}
            >
              <option value="">Unfiled (Root)</option>
              {folderOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setMoveArtifactTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={moveArtifactMutation.isPending}>
              {moveArtifactMutation.isPending ? "Moving…" : "Move Artifact"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Share Folder Modal */}
      <FolderShareModal
        open={liveShareFolder !== null}
        folder={liveShareFolder}
        onClose={() => setShareFolderTarget(null)}
      />
    </AppShell>
  );
}
