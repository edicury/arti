import { describe, expect, it } from "vitest";
import {
  artifactSchema,
  buildFolderTree,
  createArtifactId,
  createArtifactRequestSchema,
  createFolderId,
  createFolderRequestSchema,
  createVersionId,
  createWorkspaceId,
  type FolderSummary,
  folderIdSchema,
  folderSchema,
  folderSummarySchema,
  getFolderResponseSchema,
  listArtifactsQuerySchema,
  listFoldersResponseSchema,
  MCP_TOOL_ANNOTATIONS,
  MCP_TOOL_NAMES,
  moveFolderRequestSchema,
  publicFolderResponseSchema,
  publishFolderRequestSchema,
  publishFolderResponseSchema,
  updateArtifactRequestSchema,
  updateFolderRequestSchema,
  wouldCreateFolderCycle,
} from "./index.js";

const NOW = "2026-01-15T12:00:00.000Z";

function makeFolderSummary(
  overrides: Partial<FolderSummary> & { id: string; name: string },
): FolderSummary {
  return {
    workspaceId: "wks_local",
    parentId: null,
    slug: null,
    visibility: "private",
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    artifactCount: 0,
    ...overrides,
  };
}

describe("folder IDs", () => {
  it("generates and validates prefixed fld_ ULIDs", () => {
    const id = createFolderId();
    expect(id.startsWith("fld_")).toBe(true);
    expect(folderIdSchema.parse(id)).toBe(id);

    const earlier = createFolderId(1_700_000_000_000);
    const later = createFolderId(1_700_000_001_000);
    expect(earlier < later).toBe(true);
  });

  it("rejects non-folder IDs and malformed strings", () => {
    expect(folderIdSchema.safeParse(createArtifactId()).success).toBe(false);
    expect(folderIdSchema.safeParse("fld_short").success).toBe(false);
    expect(folderIdSchema.safeParse("").success).toBe(false);
  });
});

describe("wouldCreateFolderCycle", () => {
  it("returns false when moving a folder to root (null)", () => {
    const parents = new Map<string, string | null>([
      ["a", null],
      ["b", "a"],
    ]);
    expect(wouldCreateFolderCycle("b", null, parents)).toBe(false);
  });

  it("detects direct self-parenting", () => {
    const parents = new Map<string, string | null>([["a", null]]);
    expect(wouldCreateFolderCycle("a", "a", parents)).toBe(true);
  });

  it("detects multi-level descendant cycles", () => {
    const parents = new Map<string, string | null>([
      ["a", null],
      ["b", "a"],
      ["c", "b"],
      ["d", "c"],
    ]);
    expect(wouldCreateFolderCycle("a", "b", parents)).toBe(true);
    expect(wouldCreateFolderCycle("a", "d", parents)).toBe(true);
    expect(wouldCreateFolderCycle("b", "d", parents)).toBe(true);
    expect(wouldCreateFolderCycle("d", "a", parents)).toBe(false);
    expect(wouldCreateFolderCycle("c", "a", parents)).toBe(false);
  });

  it("terminates safely if parentById already contains an unrelated cycle", () => {
    const parents = new Map<string, string | null>([
      ["x", "y"],
      ["y", "x"],
      ["z", null],
    ]);
    expect(wouldCreateFolderCycle("z", "x", parents)).toBe(false);
    expect(wouldCreateFolderCycle("x", "y", parents)).toBe(true);
  });
});

describe("buildFolderTree", () => {
  it("builds a sorted N-level tree and promotes orphans to roots", () => {
    const fRootB = createFolderId();
    const fRootA = createFolderId();
    const fChildB = createFolderId();
    const fChildA = createFolderId();
    const fGrandchild = createFolderId();
    const fOrphan = createFolderId();
    const fMissingParent = createFolderId();

    const items: FolderSummary[] = [
      makeFolderSummary({ id: fRootB, name: "Zebra", artifactCount: 2 }),
      makeFolderSummary({ id: fGrandchild, parentId: fChildA, name: "Deep", artifactCount: 1 }),
      makeFolderSummary({ id: fChildB, parentId: fRootA, name: "Beta" }),
      makeFolderSummary({ id: fRootA, name: "Alpha", artifactCount: 3 }),
      makeFolderSummary({ id: fChildA, parentId: fRootA, name: "Aardvark" }),
      makeFolderSummary({ id: fOrphan, parentId: fMissingParent, name: "Middle" }),
    ];

    const tree = buildFolderTree(items);
    expect(tree.map((node) => node.name)).toEqual(["Alpha", "Middle", "Zebra"]);

    const alpha = tree[0];
    expect(alpha?.children.map((node) => node.name)).toEqual(["Aardvark", "Beta"]);
    expect(alpha?.children[0]?.children.map((node) => node.name)).toEqual(["Deep"]);
    expect(alpha?.children[0]?.children[0]?.artifactCount).toBe(1);
  });

  it("returns an empty array for empty input", () => {
    expect(buildFolderTree([])).toEqual([]);
  });
});

describe("folder Zod schemas", () => {
  const workspaceId = createWorkspaceId();
  const folderId = createFolderId();
  const parentId = createFolderId();
  const artifactId = createArtifactId();
  const versionId = createVersionId();

  const sampleFolder = {
    id: folderId,
    workspaceId,
    parentId: null,
    name: "Design Systems",
    slug: "design-systems",
    visibility: "unlisted" as const,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const sampleArtifact = {
    id: artifactId,
    workspaceId,
    ownerId: null,
    title: "Button Kit",
    description: null,
    mimeType: "application/vnd.arti.react" as const,
    entrypoint: "App.tsx",
    visibility: "private" as const,
    tags: ["ui"],
    folderId,
    latestVersionNumber: 1,
    latestVersionId: versionId,
    forkedFromArtifactId: null,
    forkedFromVersionId: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("validates folderSchema, folderSummarySchema, and artifactSchema.folderId", () => {
    expect(folderSchema.parse(sampleFolder).name).toBe("Design Systems");
    expect(folderSummarySchema.parse({ ...sampleFolder, artifactCount: 4 }).artifactCount).toBe(4);
    expect(artifactSchema.parse(sampleArtifact).folderId).toBe(folderId);
    expect(artifactSchema.parse({ ...sampleArtifact, folderId: null }).folderId).toBeNull();
  });

  it("validates create, update, move, and publish folder requests", () => {
    const created = createFolderRequestSchema.parse({
      name: "  My Folder  ",
      parentId,
      visibility: "private",
      slug: "my-folder",
    });
    expect(created.name).toBe("My Folder");
    expect(created.parentId).toBe(parentId);

    expect(createFolderRequestSchema.safeParse({ name: "   " }).success).toBe(false);
    expect(createFolderRequestSchema.safeParse({ name: "Ok", slug: "api" }).success).toBe(false);

    const updated = updateFolderRequestSchema.parse({
      name: "Renamed",
      parentId: null,
      slug: null,
    });
    expect(updated.parentId).toBeNull();
    expect(updated.slug).toBeNull();

    expect(moveFolderRequestSchema.parse({ parentId }).parentId).toBe(parentId);
    expect(moveFolderRequestSchema.parse({ parentId: null }).parentId).toBeNull();

    const pubDefault = publishFolderRequestSchema.parse({});
    expect(pubDefault.visibility).toBe("unlisted");

    const pubCustom = publishFolderRequestSchema.parse({
      visibility: "public",
      slug: "shared-docs",
    });
    expect(pubCustom.visibility).toBe("public");
    expect(pubCustom.slug).toBe("shared-docs");
  });

  it("validates folder response schemas", () => {
    const pubResp = publishFolderResponseSchema.parse({
      folder: sampleFolder,
      slug: "design-systems",
      publicUrl: "https://arti.example/f/design-systems",
    });
    expect(pubResp.slug).toBe("design-systems");

    const listResp = listFoldersResponseSchema.parse({
      items: [{ ...sampleFolder, artifactCount: 1 }],
    });
    expect(listResp.items).toHaveLength(1);

    const getResp = getFolderResponseSchema.parse({
      folder: { ...sampleFolder, artifactCount: 1 },
      ancestors: [{ id: parentId, name: "Root", slug: null }],
      children: [],
      artifacts: [sampleArtifact],
    });
    expect(getResp.ancestors).toHaveLength(1);
    expect(getResp.artifacts).toHaveLength(1);

    const publicResp = publicFolderResponseSchema.parse({
      folder: {
        id: folderId,
        parentId: null,
        name: "Design Systems",
        slug: "design-systems",
        visibility: "public",
        createdAt: NOW,
        updatedAt: NOW,
      },
      folders: [
        {
          id: parentId,
          parentId: folderId,
          name: "Tokens",
          slug: null,
          artifactCount: 2,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      artifacts: [sampleArtifact],
    });
    expect(publicResp.folder.visibility).toBe("public");
    expect(publicResp.folders).toHaveLength(1);
  });

  it("validates folderId in artifact request and list query schemas", () => {
    const createReq = createArtifactRequestSchema.parse({
      title: "Card",
      mimeType: "text/html",
      content: "<div>Hi</div>",
      folderId,
    });
    expect(createReq.folderId).toBe(folderId);

    const updateReq = updateArtifactRequestSchema.parse({ folderId: null });
    expect(updateReq.folderId).toBeNull();

    expect(listArtifactsQuerySchema.parse({ folderId: "root" }).folderId).toBe("root");
    expect(listArtifactsQuerySchema.parse({ folderId }).folderId).toBe(folderId);
    expect(listArtifactsQuerySchema.safeParse({ folderId: "invalid" }).success).toBe(false);
  });

  it("registers all folder MCP tools and annotations", () => {
    const folderTools = [
      "create_folder",
      "list_folders",
      "update_folder",
      "delete_folder",
      "publish_folder",
    ] as const;

    for (const tool of folderTools) {
      expect(MCP_TOOL_NAMES).toContain(tool);
      expect(MCP_TOOL_ANNOTATIONS[tool]).toBeDefined();
    }
    expect(MCP_TOOL_ANNOTATIONS.list_folders.readOnlyHint).toBe(true);
    expect(MCP_TOOL_ANNOTATIONS.delete_folder.destructiveHint).toBe(true);
    expect(MCP_TOOL_ANNOTATIONS.publish_folder.openWorldHint).toBe(true);
  });
});
