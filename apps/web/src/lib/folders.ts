import {
  buildFolderTree,
  type FolderSummary,
  type FolderTreeNode,
  type PublicFolderItem,
  wouldCreateFolderCycle,
} from "@arti/shared";

export interface FolderOption {
  readonly id: string;
  readonly label: string;
  readonly depth: number;
}

export function buildFolderParentMap(
  folders: readonly Pick<FolderSummary, "id" | "parentId">[],
): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const folder of folders) {
    map.set(folder.id, folder.parentId);
  }
  return map;
}

export function getFolderBreadcrumb<
  T extends { readonly id: string; readonly parentId: string | null; readonly name: string },
>(folderId: string | null, folders: readonly T[], rootFolderId?: string | null): T[] {
  if (folderId === null) {
    return [];
  }

  const byId = new Map<string, T>();
  for (const folder of folders) {
    byId.set(folder.id, folder);
  }

  const trail: T[] = [];
  const visited = new Set<string>();
  let currentId: string | null = folderId;

  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    const node = byId.get(currentId);
    if (node === undefined) {
      break;
    }
    trail.push(node);
    if (rootFolderId !== undefined && rootFolderId !== null && node.id === rootFolderId) {
      break;
    }
    currentId = node.parentId;
  }

  trail.reverse();
  return trail;
}

export function getAncestorFolderIds(
  folderId: string | null,
  folders: readonly Pick<FolderSummary, "id" | "parentId">[],
): string[] {
  if (folderId === null) {
    return [];
  }
  const parentById = buildFolderParentMap(folders);
  const ancestors: string[] = [];
  const visited = new Set<string>([folderId]);
  let current = parentById.get(folderId) ?? null;

  while (current !== null && !visited.has(current)) {
    visited.add(current);
    ancestors.push(current);
    current = parentById.get(current) ?? null;
  }

  return ancestors;
}

export function flattenFolderTreeOptions(
  nodes: readonly FolderTreeNode[],
  parentPath = "",
  depth = 0,
): FolderOption[] {
  const result: FolderOption[] = [];
  for (const node of nodes) {
    const label = parentPath.length > 0 ? `${parentPath} / ${node.name}` : node.name;
    result.push({ id: node.id, label, depth });
    if (node.children.length > 0) {
      result.push(...flattenFolderTreeOptions(node.children, label, depth + 1));
    }
  }
  return result;
}

export function getValidMoveTargets(
  folderId: string,
  folders: readonly FolderSummary[],
): FolderOption[] {
  const parentById = buildFolderParentMap(folders);
  const tree = buildFolderTree(folders);
  const allOptions = flattenFolderTreeOptions(tree);
  return allOptions.filter((opt) => !wouldCreateFolderCycle(folderId, opt.id, parentById));
}

export function publicFoldersToSummaries(
  items: readonly PublicFolderItem[],
  visibility: "public" | "unlisted",
): FolderSummary[] {
  return items.map((item) => ({
    id: item.id,
    workspaceId: "wks_local",
    parentId: item.parentId,
    name: item.name,
    slug: item.slug,
    visibility,
    createdBy: null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    artifactCount: item.artifactCount,
  }));
}

export function buildPublicFolderPreviewUrl(previewUrl: string, theme: "light" | "dark"): string {
  const url = new URL(previewUrl);
  url.searchParams.set("theme", theme);
  return url.toString();
}
