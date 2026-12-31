import {
  type Artifact,
  buildFolderTree,
  type FolderTreeNode,
  MIME_REGISTRY,
  type PublicFolderItem,
} from "@arti/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder as FolderIcon,
  FolderOpen,
  Globe,
  Link2,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ArtiLogoMark } from "../components/ArtiLogo";
import { Badge, Button, Card, cn } from "../components/ui";
import { apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
import {
  buildPublicFolderPreviewUrl,
  getAncestorFolderIds,
  getFolderBreadcrumb,
  publicFoldersToSummaries,
} from "../lib/folders";
import { previewSandbox } from "../lib/preview-isolation";
import { useTheme } from "../lib/theme";

export interface PublicFolderPageProps {
  readonly slug: string;
}

interface ReadOnlyTreeNodeProps {
  readonly node: FolderTreeNode;
  readonly depth: number;
  readonly activeFolderId: string;
  readonly expandedIds: ReadonlySet<string>;
  readonly onToggleExpand: (id: string) => void;
  readonly onSelectFolder: (id: string) => void;
}

function ReadOnlyTreeNode({
  node,
  depth,
  activeFolderId,
  expandedIds,
  onToggleExpand,
  onSelectFolder,
}: ReadOnlyTreeNodeProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds.has(node.id);
  const isSelected = activeFolderId === node.id;

  return (
    <div>
      <div
        className={cn(
          "flex items-center gap-1 rounded-[4px] py-1.5 pr-2 text-xs transition-colors",
          isSelected
            ? "bg-zinc-200/80 font-medium text-zinc-950 dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
            : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#111111] dark:hover:text-[#F5F5F5]",
        )}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
      >
        <button
          type="button"
          onClick={() => {
            if (hasChildren) {
              onToggleExpand(node.id);
            }
          }}
          aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded text-zinc-400 hover:text-zinc-900 dark:text-[#737373] dark:hover:text-[#F5F5F5]",
            hasChildren ? "cursor-pointer" : "pointer-events-none opacity-0",
          )}
        >
          {isExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectFolder(node.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
        >
          {isSelected || (isExpanded && hasChildren) ? (
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-[#F5F5F5]" />
          ) : (
            <FolderIcon className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-[#737373]" />
          )}
          <span className="truncate">{node.name}</span>
        </button>

        <span className="shrink-0 font-mono text-[10px] text-zinc-500 dark:text-[#737373]">
          {node.artifactCount}
        </span>
      </div>

      {hasChildren && isExpanded && (
        <div className="mt-0.5 space-y-0.5">
          {node.children.map((child) => (
            <ReadOnlyTreeNode
              key={child.id}
              node={child}
              depth={depth + 1}
              activeFolderId={activeFolderId}
              expandedIds={expandedIds}
              onToggleExpand={onToggleExpand}
              onSelectFolder={onSelectFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function PublicFolderPage({ slug }: PublicFolderPageProps) {
  const { theme, toggleTheme } = useTheme();
  const { config } = useAuth();
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [refreshNonce, setRefreshNonce] = useState(0);

  const folderQuery = useQuery({
    queryKey: ["public-folder", slug],
    queryFn: () => apiClient.getPublicFolder(slug),
  });

  const rootFolder = folderQuery.data?.folder ?? null;

  const normalizedFolders = useMemo((): PublicFolderItem[] => {
    const data = folderQuery.data;
    if (data === undefined) {
      return [];
    }
    const hasRoot = data.folders.some((f) => f.id === data.folder.id);
    const items: PublicFolderItem[] = data.folders.map((f) =>
      f.id === data.folder.id ? { ...f, parentId: null } : f,
    );
    if (!hasRoot) {
      const rootArtifactCount = data.artifacts.filter((a) => a.folderId === data.folder.id).length;
      items.unshift({
        id: data.folder.id,
        parentId: null,
        name: data.folder.name,
        slug: data.folder.slug,
        artifactCount: rootArtifactCount,
        createdAt: data.folder.createdAt,
        updatedAt: data.folder.updatedAt,
      });
    }
    return items;
  }, [folderQuery.data]);

  const folderSummaries = useMemo(() => {
    if (rootFolder === null) {
      return [];
    }
    return publicFoldersToSummaries(normalizedFolders, rootFolder.visibility);
  }, [normalizedFolders, rootFolder]);

  const folderTree = useMemo(() => buildFolderTree(folderSummaries), [folderSummaries]);

  const activeFolderId = currentFolderId ?? rootFolder?.id ?? null;

  useEffect(() => {
    if (rootFolder === null) {
      return;
    }
    setExpandedIds((prev) => {
      if (prev.has(rootFolder.id)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(rootFolder.id);
      return next;
    });
  }, [rootFolder]);

  useEffect(() => {
    if (activeFolderId === null) {
      return;
    }
    const ancestors = getAncestorFolderIds(activeFolderId, folderSummaries);
    if (ancestors.length === 0) {
      return;
    }
    setExpandedIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ancestors) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeFolderId, folderSummaries]);

  const allArtifacts = folderQuery.data?.artifacts ?? [];

  const selectedArtifact = useMemo((): Artifact | null => {
    if (selectedArtifactId === null) {
      return null;
    }
    return allArtifacts.find((a) => a.id === selectedArtifactId) ?? null;
  }, [allArtifacts, selectedArtifactId]);

  const breadcrumb = useMemo(() => {
    if (activeFolderId === null || rootFolder === null) {
      return [];
    }
    return getFolderBreadcrumb(activeFolderId, normalizedFolders, rootFolder.id);
  }, [activeFolderId, normalizedFolders, rootFolder]);

  const visibleSubfolders = useMemo(() => {
    if (activeFolderId === null) {
      return [];
    }
    return normalizedFolders
      .filter((f) => f.parentId === activeFolderId && f.id !== activeFolderId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeFolderId, normalizedFolders]);

  const visibleArtifacts = useMemo(() => {
    if (activeFolderId === null) {
      return [];
    }
    return allArtifacts.filter((a) => a.folderId === activeFolderId);
  }, [activeFolderId, allArtifacts]);

  const previewTokenQuery = useQuery({
    queryKey: ["public-folder-preview", slug, selectedArtifact?.id ?? null, refreshNonce],
    queryFn: () => {
      if (selectedArtifact === null) {
        throw new Error("No artifact selected");
      }
      return apiClient.mintPublicFolderPreviewToken(slug, selectedArtifact.id);
    },
    enabled: selectedArtifact !== null,
    staleTime: 60_000,
  });

  const iframeSrc = useMemo(() => {
    if (previewTokenQuery.data === undefined) {
      return null;
    }
    try {
      return buildPublicFolderPreviewUrl(previewTokenQuery.data.previewUrl, theme);
    } catch {
      return previewTokenQuery.data.previewUrl;
    }
  }, [previewTokenQuery.data, theme]);

  const handleToggleExpand = (id: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectFolder = (folderId: string): void => {
    setCurrentFolderId(folderId);
    setSelectedArtifactId(null);
  };

  const handleSelectArtifact = (artifact: Artifact): void => {
    if (artifact.folderId !== null) {
      setCurrentFolderId(artifact.folderId);
    }
    setSelectedArtifactId(artifact.id);
  };

  if (folderQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-[#000000] dark:text-[#A3A3A3]">
        Loading shared folder…
      </div>
    );
  }

  if (folderQuery.isError || rootFolder === null || activeFolderId === null) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-[#000000]">
        <Card className="max-w-md p-6 text-center dark:border-[#262626] dark:bg-[#0A0A0A]">
          <h1 className="text-lg font-semibold">Shared folder unavailable</h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-[#A3A3A3]">
            This folder does not exist, is private, or its share link is no longer active.
          </p>
          <Link to="/" className="mt-4 inline-block">
            <Button variant="primary">Go to Arti</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const activeFolderNode =
    normalizedFolders.find((f) => f.id === activeFolderId) ?? normalizedFolders[0];

  return (
    <div className="flex h-screen flex-col bg-zinc-50 text-zinc-950 dark:bg-[#000000] dark:text-[#F5F5F5]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 dark:border-[#262626] dark:bg-[#0A0A0A]">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            to="/"
            className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-zinc-950 dark:text-[#F5F5F5]"
          >
            <ArtiLogoMark className="h-6 w-6" />
            <span className="hidden sm:inline">arti</span>
          </Link>

          <span className="text-zinc-300 dark:text-[#262626]">/</span>

          <nav
            aria-label="Shared folder breadcrumb"
            className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs"
          >
            {breadcrumb.map((crumb, idx) => {
              const isLast = idx === breadcrumb.length - 1 && selectedArtifact === null;
              return (
                <div key={crumb.id} className="flex shrink-0 items-center gap-1">
                  {idx > 0 && (
                    <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-[#737373]" />
                  )}
                  <button
                    type="button"
                    onClick={() => handleSelectFolder(crumb.id)}
                    className={cn(
                      "rounded px-1.5 py-0.5 transition-colors cursor-pointer",
                      isLast
                        ? "font-semibold text-zinc-950 dark:text-[#F5F5F5]"
                        : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5]",
                    )}
                  >
                    {crumb.name}
                  </button>
                </div>
              );
            })}
            {selectedArtifact !== null && (
              <div className="flex shrink-0 items-center gap-1">
                <ChevronRight className="h-3.5 w-3.5 text-zinc-400 dark:text-[#737373]" />
                <span className="truncate font-semibold text-zinc-950 dark:text-[#F5F5F5]">
                  {selectedArtifact.title}
                </span>
              </div>
            )}
          </nav>

          <Badge
            variant="outline"
            className="hidden shrink-0 gap-1 font-mono text-[10px] uppercase sm:inline-flex dark:border-[#262626] dark:text-[#A3A3A3]"
          >
            {rootFolder.visibility === "public" ? (
              <Globe className="h-3 w-3" />
            ) : (
              <Link2 className="h-3 w-3" />
            )}
            <span>{rootFolder.visibility}</span>
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {selectedArtifact !== null && (
            <Button variant="outline" size="sm" onClick={() => setSelectedArtifactId(null)}>
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Folder Overview</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-200 bg-white md:flex dark:border-[#262626] dark:bg-[#0A0A0A]">
          <div className="flex-1 overflow-y-auto p-3">
            <div className="mb-2 px-1.5 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
              Folders
            </div>
            <div className="space-y-0.5">
              {folderTree.map((node) => (
                <ReadOnlyTreeNode
                  key={node.id}
                  node={node}
                  depth={0}
                  activeFolderId={activeFolderId}
                  expandedIds={expandedIds}
                  onToggleExpand={handleToggleExpand}
                  onSelectFolder={handleSelectFolder}
                />
              ))}
            </div>

            <div className="my-3 border-t border-zinc-200 dark:border-[#262626]" />

            <div className="mb-2 flex items-center justify-between px-1.5">
              <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
                Artifacts
              </span>
              <span className="font-mono text-[10px] text-zinc-500 dark:text-[#737373]">
                {visibleArtifacts.length}
              </span>
            </div>

            {visibleArtifacts.length === 0 ? (
              <p className="px-2 py-2 text-xs text-zinc-500 dark:text-[#737373]">
                No artifacts in this folder
              </p>
            ) : (
              <div className="space-y-0.5">
                {visibleArtifacts.map((artifact) => {
                  const isActive = selectedArtifact?.id === artifact.id;
                  return (
                    <button
                      key={artifact.id}
                      type="button"
                      onClick={() => handleSelectArtifact(artifact)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
                        isActive
                          ? "bg-zinc-200/80 font-medium text-zinc-950 dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
                          : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#111111] dark:hover:text-[#F5F5F5]",
                      )}
                    >
                      <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{artifact.title}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {selectedArtifact !== null ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-4 py-2 dark:border-[#262626] dark:bg-[#0A0A0A]">
                <div className="flex min-w-0 items-center gap-2">
                  <h2 className="truncate text-sm font-semibold">{selectedArtifact.title}</h2>
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {MIME_REGISTRY[selectedArtifact.mimeType].label}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    v{selectedArtifact.latestVersionNumber}
                  </Badge>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRefreshNonce((n) => n + 1)}
                    disabled={previewTokenQuery.isFetching}
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", previewTokenQuery.isFetching && "animate-spin")}
                    />
                    <span>Refresh preview</span>
                  </Button>
                </div>
              </div>

              <div className="relative flex-1 bg-white dark:bg-[#000000]">
                {previewTokenQuery.isLoading ? (
                  <div className="flex h-full items-center justify-center text-sm text-zinc-500 dark:text-[#A3A3A3]">
                    Preparing sandboxed preview…
                  </div>
                ) : previewTokenQuery.isError || iframeSrc === null ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="text-sm text-red-600 dark:text-red-400">
                      Unable to load artifact preview.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRefreshNonce((n) => n + 1)}
                    >
                      Retry
                    </Button>
                  </div>
                ) : (
                  <iframe
                    key={`${selectedArtifact.id}-${refreshNonce}`}
                    title={selectedArtifact.title}
                    src={iframeSrc}
                    sandbox={previewSandbox(
                      config,
                      "allow-scripts allow-forms allow-downloads allow-popups",
                    )}
                    className="h-full w-full border-0"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-5xl space-y-6">
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">
                    {activeFolderNode?.name ?? rootFolder.name}
                  </h1>
                  <p className="mt-1 text-xs text-zinc-500 dark:text-[#A3A3A3]">
                    Read-only shared folder · {visibleSubfolders.length}{" "}
                    {visibleSubfolders.length === 1 ? "subfolder" : "subfolders"} ·{" "}
                    {visibleArtifacts.length}{" "}
                    {visibleArtifacts.length === 1 ? "artifact" : "artifacts"}
                  </p>
                </div>

                {visibleSubfolders.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
                      Subfolders
                    </h2>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {visibleSubfolders.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => handleSelectFolder(sub.id)}
                          className="group flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-left transition-colors hover:border-zinc-400 hover:bg-zinc-50 dark:border-[#262626] dark:bg-[#0A0A0A] dark:hover:border-[#404040] dark:hover:bg-[#111111] cursor-pointer"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <FolderIcon className="h-4 w-4 shrink-0 text-zinc-500 group-hover:text-zinc-950 dark:text-[#A3A3A3] dark:group-hover:text-[#F5F5F5]" />
                            <span className="truncate text-sm font-medium">{sub.name}</span>
                          </div>
                          <span className="shrink-0 font-mono text-xs text-zinc-500 dark:text-[#737373]">
                            {sub.artifactCount}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                <section className="space-y-2.5">
                  <h2 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
                    Artifacts
                  </h2>

                  {visibleArtifacts.length === 0 ? (
                    <Card className="p-8 text-center dark:border-[#262626] dark:bg-[#0A0A0A]">
                      <p className="text-sm text-zinc-500 dark:text-[#A3A3A3]">
                        No artifacts directly inside this folder.
                      </p>
                    </Card>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {visibleArtifacts.map((artifact) => (
                        <button
                          key={artifact.id}
                          type="button"
                          onClick={() => handleSelectArtifact(artifact)}
                          className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 text-left transition-colors hover:border-zinc-400 hover:bg-zinc-50 dark:border-[#262626] dark:bg-[#0A0A0A] dark:hover:border-[#404040] dark:hover:bg-[#111111] cursor-pointer"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <Badge variant="secondary" className="font-mono text-[11px]">
                                {MIME_REGISTRY[artifact.mimeType].label}
                              </Badge>
                              <Badge variant="outline" className="font-mono text-[11px]">
                                v{artifact.latestVersionNumber}
                              </Badge>
                            </div>
                            <h3 className="mt-3 text-sm font-semibold text-zinc-950 group-hover:underline dark:text-[#F5F5F5]">
                              {artifact.title}
                            </h3>
                            <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-zinc-500 dark:text-[#A3A3A3]">
                              <FileCode2 className="h-3.5 w-3.5" />
                              <span className="truncate">{artifact.entrypoint}</span>
                            </p>
                          </div>

                          {artifact.tags.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-1">
                              {artifact.tags.slice(0, 3).map((tag) => (
                                <Badge key={tag} variant="outline" className="text-[10px]">
                                  #{tag}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
