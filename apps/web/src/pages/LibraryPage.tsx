import {
  ARTIFACT_MIME_TYPES,
  type Artifact,
  type ArtifactMimeType,
  type ArtifactSortField,
  MIME_REGISTRY,
  type SortOrder,
  VISIBILITIES,
  type Visibility,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Clock,
  ExternalLink,
  FileCode2,
  GitFork,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Button, Card, cn, Input, Modal, Select, Textarea } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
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
  const [newTags, setNewTags] = useState("");
  const [newContent, setNewContent] = useState(
    STARTER_TEMPLATES["application/vnd.arti.react"].content,
  );
  const [titleCustomized, setTitleCustomized] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Artifact | null>(null);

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

  const artifactsQuery = useQuery({
    queryKey: ["artifacts", searchQuery, mimeFilter, visibilityFilter, sortField, sortOrder],
    queryFn: () =>
      apiClient.listArtifacts({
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
        ...(parsedTags.length > 0 ? { tags: parsedTags } : {}),
        content: newContent,
      });
    },
    onSuccess: (created) => {
      setCreateOpen(false);
      setCreateError(null);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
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
      void navigate({ to: "/a/$id", params: { id: forked.artifact.id } });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (artifactId: string) => apiClient.deleteArtifact(artifactId),
    onSuccess: () => {
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
    },
  });

  const openCreateModalWithMime = (mimeType: ArtifactMimeType): void => {
    const template = STARTER_TEMPLATES[mimeType];
    setNewMimeType(mimeType);
    setNewTitle(template.title);
    setNewContent(template.content);
    setNewVisibility("private");
    setNewTags("");
    setTitleCustomized(false);
    setCreateError(null);
    setCreateOpen(true);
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

  const items = artifactsQuery.data?.items ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Artifact Library</h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Versioned apps, diagrams, documents, and datasets rendered in an isolated sandbox.
            </p>
          </div>
          <Button
            variant="primary"
            onClick={() => openCreateModalWithMime("application/vnd.arti.react")}
          >
            <Plus className="h-4 w-4" />
            <span>New Artifact</span>
          </Button>
        </div>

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
              className="flex h-9 w-full rounded-md border border-zinc-300 bg-white pr-14 pl-9 text-sm text-zinc-900 shadow-xs transition-colors placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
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

          <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
              className={cn(
                "rounded px-2 py-1.5 transition-colors cursor-pointer",
                viewMode === "grid"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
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
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
              )}
            >
              <List className="h-4 w-4" />
            </button>
          </div>
        </div>

        {artifactsQuery.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
          <Card className="p-8 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold">No artifacts found</h2>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((artifact) => (
              <Card
                key={artifact.id}
                className="group flex flex-col justify-between p-5 transition-shadow hover:shadow-md"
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
                    className="mt-3 block text-base font-semibold text-zinc-950 transition-colors hover:text-blue-600 dark:text-zinc-50 dark:hover:text-blue-400"
                  >
                    {artifact.title}
                  </Link>

                  <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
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

                <div className="mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <span className="flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400">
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
          <Card className="divide-y divide-zinc-200 overflow-hidden dark:divide-zinc-800">
            {items.map((artifact) => (
              <div
                key={artifact.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/a/$id"
                      params={{ id: artifact.id }}
                      className="truncate text-sm font-semibold hover:text-blue-600 dark:hover:text-blue-400"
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
                  <div className="mt-1 flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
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

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Artifact"
        description="Choose any of the 11 supported artifact types with a ready-to-run starter template."
        className="max-w-2xl"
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
                        ? "border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200"
                        : "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/60",
                    )}
                  >
                    <div className="font-medium">{MIME_REGISTRY[mime].label}</div>
                    <div className="truncate font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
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

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="new-artifact-content" className="block text-sm font-medium">
                Initial Content ({MIME_REGISTRY[newMimeType].defaultEntrypoint})
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">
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

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Artifact"
        description={
          deleteTarget !== null
            ? `Are you sure you want to delete "${deleteTarget.title}"? This action cannot be undone.`
            : ""
        }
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
    </AppShell>
  );
}
