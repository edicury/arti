import { buildFolderTree, type FolderSummary, type PublicFolderItem } from "@arti/shared";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./lib/api-client";
import {
  buildPublicFolderPreviewUrl,
  flattenFolderTreeOptions,
  getAncestorFolderIds,
  getFolderBreadcrumb,
  getValidMoveTargets,
  publicFoldersToSummaries,
} from "./lib/folders";

const NOW = "2026-12-01T00:00:00.000Z";

function makeFolder(
  overrides: Partial<FolderSummary> & { readonly id: string; readonly name: string },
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

describe("folder helpers", () => {
  const rootA = makeFolder({ id: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAA", name: "Design" });
  const childB = makeFolder({
    id: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAB",
    name: "Components",
    parentId: rootA.id,
  });
  const grandChildC = makeFolder({
    id: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAC",
    name: "Buttons",
    parentId: childB.id,
  });
  const rootD = makeFolder({ id: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAD", name: "Engineering" });

  const allFolders = [rootA, childB, grandChildC, rootD];

  it("computes folder breadcrumb trails from root or relative shared root", () => {
    const fullTrail = getFolderBreadcrumb(grandChildC.id, allFolders);
    expect(fullTrail.map((f) => f.name)).toEqual(["Design", "Components", "Buttons"]);

    const relativeTrail = getFolderBreadcrumb(grandChildC.id, allFolders, childB.id);
    expect(relativeTrail.map((f) => f.name)).toEqual(["Components", "Buttons"]);

    expect(getFolderBreadcrumb(null, allFolders)).toEqual([]);
  });

  it("computes ancestor folder IDs without including self", () => {
    expect(getAncestorFolderIds(grandChildC.id, allFolders)).toEqual([childB.id, rootA.id]);
    expect(getAncestorFolderIds(rootA.id, allFolders)).toEqual([]);
    expect(getAncestorFolderIds(null, allFolders)).toEqual([]);
  });

  it("flattens nested folder tree options with readable Parent / Child paths", () => {
    const tree = buildFolderTree(allFolders);
    const options = flattenFolderTreeOptions(tree);
    expect(options).toEqual([
      { id: rootA.id, label: "Design", depth: 0 },
      { id: childB.id, label: "Design / Components", depth: 1 },
      { id: grandChildC.id, label: "Design / Components / Buttons", depth: 2 },
      { id: rootD.id, label: "Engineering", depth: 0 },
    ]);
  });

  it("filters out self and descendants from valid move targets to prevent cycles", () => {
    const targetsForRootA = getValidMoveTargets(rootA.id, allFolders);
    expect(targetsForRootA.map((t) => t.id)).toEqual([rootD.id]);

    const targetsForChildB = getValidMoveTargets(childB.id, allFolders);
    expect(targetsForChildB.map((t) => t.id)).toEqual([rootA.id, rootD.id]);
  });

  it("converts public folder items to summaries and builds theme-aware preview URLs", () => {
    const publicItems: PublicFolderItem[] = [
      {
        id: rootA.id,
        parentId: null,
        name: "Design",
        slug: "design",
        artifactCount: 2,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: childB.id,
        parentId: rootA.id,
        name: "Components",
        slug: null,
        artifactCount: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    const summaries = publicFoldersToSummaries(publicItems, "unlisted");
    const tree = buildFolderTree(summaries);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.children[0]?.name).toBe("Components");

    const previewUrl = buildPublicFolderPreviewUrl(
      "https://preview.arti.local/p/tok_123?foo=bar",
      "dark",
    );
    expect(previewUrl).toBe("https://preview.arti.local/p/tok_123?foo=bar&theme=dark");
  });
});

describe("ArtiApiClient folder endpoints", () => {
  it("calls authenticated folder CRUD, move, publish, and listArtifacts(folderId) endpoints", async () => {
    const calls: Array<{ url: string; method: string; body: unknown; auth: string | null }> = [];

    const folderId = "fld_01ARZ3NDEKTSV4RRFFQ69G5FAA";
    const parentId = "fld_01ARZ3NDEKTSV4RRFFQ69G5FAD";

    const sampleFolder = {
      id: folderId,
      workspaceId: "wks_local",
      parentId: null,
      name: "Design",
      slug: "design",
      visibility: "unlisted",
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
    };

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const auth = headers.get("Authorization");
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body, auth });

      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }

      if (url.endsWith("/v1/folders") && method === "GET") {
        return new Response(JSON.stringify({ items: [{ ...sampleFolder, artifactCount: 3 }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith(`/v1/folders/${folderId}`) && method === "GET") {
        return new Response(
          JSON.stringify({
            folder: { ...sampleFolder, artifactCount: 3 },
            ancestors: [],
            children: [],
            artifacts: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith(`/v1/folders/${folderId}/publish`) && method === "POST") {
        return new Response(
          JSON.stringify({
            folder: sampleFolder,
            slug: "design",
            publicUrl: "http://localhost:5173/f/design",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/v1/artifacts?")) {
        return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify(sampleFolder), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const client = createApiClient({
      baseUrl: "http://localhost:4000",
      fetch: mockFetch,
      accessToken: "test-token",
    });

    const listed = await client.listFolders();
    expect(listed.items).toHaveLength(1);

    const detail = await client.getFolder(folderId);
    expect(detail.folder.id).toBe(folderId);

    await client.createFolder({ name: "Design", parentId: null });
    await client.updateFolder(folderId, { name: "Design System" });
    await client.moveFolder(folderId, { parentId });
    const published = await client.publishFolder(folderId, {
      visibility: "unlisted",
      slug: "design",
    });
    expect(published.slug).toBe("design");

    await client.listArtifacts({ folderId: "root" });
    await client.deleteFolder(folderId);

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "GET http://localhost:4000/v1/folders",
      `GET http://localhost:4000/v1/folders/${folderId}`,
      "POST http://localhost:4000/v1/folders",
      `PATCH http://localhost:4000/v1/folders/${folderId}`,
      `POST http://localhost:4000/v1/folders/${folderId}/move`,
      `POST http://localhost:4000/v1/folders/${folderId}/publish`,
      "GET http://localhost:4000/v1/artifacts?folderId=root",
      `DELETE http://localhost:4000/v1/folders/${folderId}`,
    ]);
    expect(calls.every((c) => c.auth === "Bearer test-token")).toBe(true);
  });

  it("calls public folder endpoints without Authorization header", async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    const artifactId = "art_01ARZ3NDEKTSV4RRFFQ69G5FAA";

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      calls.push({ url, method, auth: headers.get("Authorization") });

      if (url.endsWith("/preview-token")) {
        return new Response(
          JSON.stringify({
            token: "ptok_123",
            previewUrl: "http://localhost:4001/p/ptok_123",
            expiresAt: NOW,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith(`/artifacts/${artifactId}`)) {
        return new Response(
          JSON.stringify({
            artifact: { id: artifactId, title: "Demo" },
            version: { versionNumber: 1 },
            files: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          folder: {
            id: "fld_01ARZ3NDEKTSV4RRFFQ69G5FAA",
            parentId: null,
            name: "Design",
            slug: "design",
            visibility: "public",
            createdAt: NOW,
            updatedAt: NOW,
          },
          folders: [],
          artifacts: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = createApiClient({
      baseUrl: "http://localhost:4000",
      fetch: mockFetch,
      accessToken: "should-not-be-sent",
    });

    const pub = await client.getPublicFolder("design");
    expect(pub.folder.slug).toBe("design");

    const preview = await client.mintPublicFolderPreviewToken("design", artifactId);
    expect(preview.previewUrl).toBe("http://localhost:4001/p/ptok_123");

    const pubArtifact = await client.getPublicFolderArtifact("design", artifactId);
    expect(pubArtifact.artifact.id).toBe(artifactId);

    expect(calls).toEqual([
      { url: "http://localhost:4000/v1/public/folders/design", method: "GET", auth: null },
      {
        url: `http://localhost:4000/v1/public/folders/design/artifacts/${artifactId}/preview-token`,
        method: "POST",
        auth: null,
      },
      {
        url: `http://localhost:4000/v1/public/folders/design/artifacts/${artifactId}`,
        method: "GET",
        auth: null,
      },
    ]);
  });
});
