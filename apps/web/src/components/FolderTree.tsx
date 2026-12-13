import { buildFolderTree, type FolderSummary, type FolderTreeNode } from "@arti/shared";
import {
  ChevronDown,
  ChevronRight,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  Inbox,
  Layers,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  Share2,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getAncestorFolderIds } from "../lib/folders";
import { cn } from "./ui";

export interface FolderTreeProps {
  readonly folders: readonly FolderSummary[];
  readonly selectedFolderId: string | null;
  readonly onSelectFolder: (folderId: string | null) => void;
  readonly onCreateFolder: (parentId: string | null) => void;
  readonly onRenameFolder: (folder: FolderSummary) => void;
  readonly onMoveFolder: (folder: FolderSummary) => void;
  readonly onShareFolder: (folder: FolderSummary) => void;
  readonly onDeleteFolder: (folder: FolderSummary) => void;
  readonly isLoading?: boolean;
  readonly className?: string;
}

interface FolderNodeRowProps {
  readonly node: FolderTreeNode;
  readonly depth: number;
  readonly selectedFolderId: string | null;
  readonly expandedIds: ReadonlySet<string>;
  readonly openMenuId: string | null;
  readonly onToggleExpand: (id: string) => void;
  readonly onSelectFolder: (id: string) => void;
  readonly onToggleMenu: (id: string | null) => void;
  readonly onCreateFolder: (parentId: string | null) => void;
  readonly onRenameFolder: (folder: FolderSummary) => void;
  readonly onMoveFolder: (folder: FolderSummary) => void;
  readonly onShareFolder: (folder: FolderSummary) => void;
  readonly onDeleteFolder: (folder: FolderSummary) => void;
}

function FolderNodeRow({
  node,
  depth,
  selectedFolderId,
  expandedIds,
  openMenuId,
  onToggleExpand,
  onSelectFolder,
  onToggleMenu,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onShareFolder,
  onDeleteFolder,
}: FolderNodeRowProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds.has(node.id);
  const isSelected = selectedFolderId === node.id;
  const isMenuOpen = openMenuId === node.id;

  return (
    <div>
      <div
        className={cn(
          "group relative flex items-center gap-1 rounded-[4px] py-1.5 pr-1.5 text-xs transition-colors",
          isSelected
            ? "bg-zinc-200/80 text-zinc-950 font-medium dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
            : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#111111] dark:hover:text-[#F5F5F5]",
        )}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) {
              onToggleExpand(node.id);
            }
          }}
          aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded text-zinc-400 transition-colors hover:text-zinc-900 dark:text-[#737373] dark:hover:text-[#F5F5F5]",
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

        <div className="flex shrink-0 items-center gap-1">
          {node.visibility === "public" && (
            <span title="Public folder" className="text-zinc-500 dark:text-[#A3A3A3]">
              <Globe className="h-3 w-3" />
            </span>
          )}
          {node.visibility === "unlisted" && (
            <span title="Unlisted folder" className="text-zinc-500 dark:text-[#A3A3A3]">
              <Link2 className="h-3 w-3" />
            </span>
          )}

          <span className="rounded px-1 font-mono text-[10px] text-zinc-500 dark:text-[#737373]">
            {node.artifactCount}
          </span>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMenu(isMenuOpen ? null : node.id);
            }}
            aria-label={`Folder actions for ${node.name}`}
            aria-expanded={isMenuOpen}
            className={cn(
              "flex h-5 w-5 items-center justify-center rounded text-zinc-500 transition-opacity hover:bg-zinc-200 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#262626] dark:hover:text-[#F5F5F5] cursor-pointer",
              isMenuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100",
            )}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>

        {isMenuOpen && (
          <div
            role="menu"
            className="absolute top-full right-1 z-30 mt-1 w-40 rounded-md border border-zinc-200 bg-white p-1 shadow-lg dark:border-[#262626] dark:bg-[#0A0A0A]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleMenu(null);
                onCreateFolder(node.id);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#D4D4D4] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>New Subfolder</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleMenu(null);
                onShareFolder(node);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#D4D4D4] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>Share</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleMenu(null);
                onRenameFolder(node);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#D4D4D4] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Rename</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleMenu(null);
                onMoveFolder(node);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#D4D4D4] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
            >
              <FolderInput className="h-3.5 w-3.5" />
              <span>Move</span>
            </button>
            <div className="my-1 border-t border-zinc-200 dark:border-[#262626]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleMenu(null);
                onDeleteFolder(node);
              }}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>

      {hasChildren && isExpanded && (
        <div className="mt-0.5 space-y-0.5">
          {node.children.map((child) => (
            <FolderNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedFolderId={selectedFolderId}
              expandedIds={expandedIds}
              openMenuId={openMenuId}
              onToggleExpand={onToggleExpand}
              onSelectFolder={onSelectFolder}
              onToggleMenu={onToggleMenu}
              onCreateFolder={onCreateFolder}
              onRenameFolder={onRenameFolder}
              onMoveFolder={onMoveFolder}
              onShareFolder={onShareFolder}
              onDeleteFolder={onDeleteFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FolderTree({
  folders,
  selectedFolderId,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onMoveFolder,
  onShareFolder,
  onDeleteFolder,
  isLoading = false,
  className,
}: FolderTreeProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const tree = useMemo(() => buildFolderTree(folders), [folders]);

  useEffect(() => {
    if (selectedFolderId === null || selectedFolderId === "root") {
      return;
    }
    const ancestors = getAncestorFolderIds(selectedFolderId, folders);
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
  }, [selectedFolderId, folders]);

  useEffect(() => {
    if (openMenuId === null) {
      return;
    }
    const handlePointerDown = (event: MouseEvent): void => {
      if (containerRef.current !== null && !containerRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setOpenMenuId(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuId]);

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

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex flex-col rounded-lg border border-zinc-200 bg-white p-2.5 dark:border-[#262626] dark:bg-[#0A0A0A]",
        className,
      )}
    >
      <div className="mb-2 flex items-center justify-between px-1.5">
        <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase dark:text-[#A3A3A3]">
          Folders
        </span>
        <button
          type="button"
          onClick={() => onCreateFolder(null)}
          aria-label="New root folder"
          title="New folder"
          className="flex h-6 w-6 items-center justify-center rounded-[4px] text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <nav aria-label="Folder navigation" className="space-y-0.5">
        <button
          type="button"
          onClick={() => onSelectFolder(null)}
          className={cn(
            "flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
            selectedFolderId === null
              ? "bg-zinc-200/80 font-medium text-zinc-950 dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
              : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#111111] dark:hover:text-[#F5F5F5]",
          )}
        >
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">All Artifacts</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectFolder("root")}
          className={cn(
            "flex w-full items-center gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs transition-colors cursor-pointer",
            selectedFolderId === "root"
              ? "bg-zinc-200/80 font-medium text-zinc-950 dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
              : "text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-[#A3A3A3] dark:hover:bg-[#111111] dark:hover:text-[#F5F5F5]",
          )}
        >
          <Inbox className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Unfiled</span>
        </button>

        <div className="my-2 border-t border-zinc-200 dark:border-[#262626]" />

        {isLoading ? (
          <div className="space-y-1.5 px-1.5 py-1">
            <div className="h-6 animate-pulse rounded bg-zinc-100 dark:bg-[#1A1A1A]" />
            <div className="h-6 animate-pulse rounded bg-zinc-100 dark:bg-[#1A1A1A]" />
            <div className="h-6 animate-pulse rounded bg-zinc-100 dark:bg-[#1A1A1A]" />
          </div>
        ) : tree.length === 0 ? (
          <div className="px-2 py-3 text-center">
            <p className="text-xs text-zinc-500 dark:text-[#737373]">No folders yet</p>
            <button
              type="button"
              onClick={() => onCreateFolder(null)}
              className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-[#F5F5F5] cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>Create first folder</span>
            </button>
          </div>
        ) : (
          <div className="space-y-0.5">
            {tree.map((node) => (
              <FolderNodeRow
                key={node.id}
                node={node}
                depth={0}
                selectedFolderId={selectedFolderId}
                expandedIds={expandedIds}
                openMenuId={openMenuId}
                onToggleExpand={handleToggleExpand}
                onSelectFolder={onSelectFolder}
                onToggleMenu={setOpenMenuId}
                onCreateFolder={onCreateFolder}
                onRenameFolder={onRenameFolder}
                onMoveFolder={onMoveFolder}
                onShareFolder={onShareFolder}
                onDeleteFolder={onDeleteFolder}
              />
            ))}
          </div>
        )}
      </nav>
    </div>
  );
}
