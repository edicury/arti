import { describe, expect, it } from "vitest";
import { createArtifactId, createShareLinkId, createVersionId, createWorkspaceId } from "../ids.js";
import {
  artifactDetailResponseSchema,
  artifactListResponseSchema,
  createArtifactRequestSchema,
  createShareRequestSchema,
  createVersionRequestSchema,
  diffQuerySchema,
  forkArtifactRequestSchema,
  healthResponseSchema,
  listArtifactsQuerySchema,
  listSharesResponseSchema,
  listVersionsResponseSchema,
  publicShareResponseSchema,
  readyResponseSchema,
  restoreVersionRequestSchema,
  updateArtifactRequestSchema,
  versionDetailResponseSchema,
  versionDiffResponseSchema,
} from "./index.js";

const VALID_SHA = "a".repeat(64);
const NOW = "2026-12-11T19:00:00.000Z";

function makeFixtureArtifact() {
  const artifactId = createArtifactId();
  const versionId = createVersionId();
  const workspaceId = createWorkspaceId();

  const artifact = {
    id: artifactId,
    workspaceId,
    ownerId: null,
    title: "Demo Artifact",
    description: "Sample description",
    mimeType: "text/markdown" as const,
    entrypoint: "README.md",
    visibility: "private" as const,
    tags: ["docs"],
    latestVersionNumber: 1,
    latestVersionId: versionId,
    forkedFromArtifactId: null,
    forkedFromVersionId: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  const version = {
    id: versionId,
    artifactId,
    versionNumber: 1,
    parentVersionId: null,
    treeHash: VALID_SHA,
    changeSummary: "Initial commit",
    totalBytes: 12,
    fileCount: 1,
    createdBy: null,
    createdAt: NOW,
  };

  const file = {
    versionId,
    path: "README.md",
    blobSha256: VALID_SHA,
    sizeBytes: 12,
    mimeType: "text/markdown",
  };

  return { artifact, version, file };
}

describe("health API DTOs", () => {
  it("parses valid health and ready responses", () => {
    expect(
      healthResponseSchema.parse({
        status: "ok",
        version: "0.1.0",
        authMode: "local",
      }),
    ).toEqual({
      status: "ok",
      version: "0.1.0",
      authMode: "local",
    });

    expect(
      readyResponseSchema.parse({
        status: "degraded",
        checks: {
          db: { ok: true },
          storage: { ok: false, detail: "disk full" },
        },
      }),
    ).toEqual({
      status: "degraded",
      checks: {
        db: { ok: true },
        storage: { ok: false, detail: "disk full" },
      },
    });
  });

  it("rejects invalid authMode or status", () => {
    expect(
      healthResponseSchema.safeParse({
        status: "error",
        version: "0.1.0",
        authMode: "local",
      }).success,
    ).toBe(false);

    expect(
      healthResponseSchema.safeParse({
        status: "ok",
        version: "0.1.0",
        authMode: "oauth",
      }).success,
    ).toBe(false);
  });
});

describe("artifact API DTOs", () => {
  it("accepts createArtifactRequest with single-file content and defaults visibility to private", () => {
    const parsed = createArtifactRequestSchema.parse({
      title: "Hello",
      mimeType: "text/markdown",
      content: "# Hello World",
    });

    expect(parsed.visibility).toBe("private");
    expect(parsed.content).toBe("# Hello World");
    expect(parsed.files).toBeUndefined();
  });

  it("accepts createArtifactRequest with multi-file VFS map", () => {
    const parsed = createArtifactRequestSchema.parse({
      title: "React App",
      mimeType: "application/vnd.arti.react",
      entrypoint: "src/App.tsx",
      files: {
        "src/App.tsx": "export default function App() { return null; }",
        "src/styles.css": "body { margin: 0; }",
      },
      tags: ["react", "demo"],
    });

    expect(parsed.files).toBeDefined();
    expect(Object.keys(parsed.files ?? {})).toHaveLength(2);
  });

  it("rejects createArtifactRequest with neither content nor files", () => {
    const result = createArtifactRequestSchema.safeParse({
      title: "Empty",
      mimeType: "text/markdown",
    });

    expect(result.success).toBe(false);
  });

  it("rejects createArtifactRequest with both content and files", () => {
    const result = createArtifactRequestSchema.safeParse({
      title: "Ambiguous",
      mimeType: "text/markdown",
      content: "# Hello",
      files: { "README.md": "# Hello" },
    });

    expect(result.success).toBe(false);
  });

  it("rejects createArtifactRequest with empty files map", () => {
    const result = createArtifactRequestSchema.safeParse({
      title: "Empty files",
      mimeType: "text/markdown",
      files: {},
    });

    expect(result.success).toBe(false);
  });

  it("enforces max 20 tags on createArtifactRequest", () => {
    const tooManyTags = Array.from({ length: 21 }, (_, i) => `tag-${i}`);
    const result = createArtifactRequestSchema.safeParse({
      title: "Too many tags",
      mimeType: "text/markdown",
      content: "hi",
      tags: tooManyTags,
    });

    expect(result.success).toBe(false);
  });

  it("accepts nullable description in updateArtifactRequest", () => {
    const parsed = updateArtifactRequestSchema.parse({
      title: "Updated",
      description: null,
      visibility: "unlisted",
    });

    expect(parsed.description).toBeNull();
    expect(parsed.visibility).toBe("unlisted");
  });

  it("applies defaults and coerces limit in listArtifactsQuery", () => {
    const defaults = listArtifactsQuerySchema.parse({});
    expect(defaults.sort).toBe("updatedAt");
    expect(defaults.order).toBe("desc");
    expect(defaults.limit).toBe(20);

    const coerced = listArtifactsQuerySchema.parse({
      q: "chart",
      limit: "50",
      sort: "title",
      order: "asc",
    });
    expect(coerced.limit).toBe(50);
    expect(coerced.sort).toBe("title");
    expect(coerced.order).toBe("asc");

    expect(listArtifactsQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(listArtifactsQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
  });

  it("parses artifactListResponse and artifactDetailResponse", () => {
    const { artifact, version, file } = makeFixtureArtifact();

    const list = artifactListResponseSchema.parse({
      items: [artifact],
      nextCursor: null,
      hasMore: false,
    });
    expect(list.items).toHaveLength(1);

    const detail = artifactDetailResponseSchema.parse({
      artifact,
      latestVersion: version,
      files: [file],
    });
    expect(detail.files).toHaveLength(1);
  });
});

describe("version API DTOs", () => {
  it("accepts full snapshot with content or files", () => {
    expect(
      createVersionRequestSchema.safeParse({
        baseVersion: 1,
        changeSummary: "Update doc",
        content: "# v2",
      }).success,
    ).toBe(true);

    expect(
      createVersionRequestSchema.safeParse({
        files: { "README.md": "# v2" },
      }).success,
    ).toBe(true);
  });

  it("accepts patch with upsertFiles, deleteFiles, or both", () => {
    expect(
      createVersionRequestSchema.safeParse({
        baseVersion: 2,
        upsertFiles: { "src/new.ts": "export const x = 1;" },
      }).success,
    ).toBe(true);

    expect(
      createVersionRequestSchema.safeParse({
        deleteFiles: ["src/old.ts"],
      }).success,
    ).toBe(true);

    expect(
      createVersionRequestSchema.safeParse({
        upsertFiles: { "src/a.ts": "export {};" },
        deleteFiles: ["src/b.ts"],
      }).success,
    ).toBe(true);
  });

  it("rejects empty version payload, empty patch, empty files, and mixed snapshot+patch", () => {
    expect(createVersionRequestSchema.safeParse({}).success).toBe(false);
    expect(createVersionRequestSchema.safeParse({ changeSummary: "No changes" }).success).toBe(
      false,
    );
    expect(createVersionRequestSchema.safeParse({ files: {} }).success).toBe(false);
    expect(createVersionRequestSchema.safeParse({ upsertFiles: {}, deleteFiles: [] }).success).toBe(
      false,
    );
    expect(
      createVersionRequestSchema.safeParse({
        content: "abc",
        files: { "a.txt": "abc" },
      }).success,
    ).toBe(false);
    expect(
      createVersionRequestSchema.safeParse({
        content: "abc",
        upsertFiles: { "a.txt": "def" },
      }).success,
    ).toBe(false);
    expect(
      createVersionRequestSchema.safeParse({
        files: { "a.txt": "abc" },
        deleteFiles: ["b.txt"],
      }).success,
    ).toBe(false);
    expect(
      createVersionRequestSchema.safeParse({
        baseVersion: 0,
        content: "abc",
      }).success,
    ).toBe(false);
  });

  it("parses version detail, list, diff, restore, and fork DTOs", () => {
    const { artifact, version, file } = makeFixtureArtifact();

    expect(versionDetailResponseSchema.parse({ version, files: [file] }).files).toHaveLength(1);
    expect(listVersionsResponseSchema.parse({ items: [version] }).items).toHaveLength(1);
    expect(diffQuerySchema.parse({ from: "v1", to: "v2" })).toEqual({ from: "v1", to: "v2" });

    const diff = versionDiffResponseSchema.parse({
      artifactId: artifact.id,
      fromVersion: 1,
      toVersion: 2,
      files: [
        {
          path: "README.md",
          status: "modified",
          oldSha256: VALID_SHA,
          newSha256: "b".repeat(64),
          patch: "@@ -1 +1 @@\n-old\n+new\n",
        },
      ],
    });
    expect(diff.files[0]?.status).toBe("modified");

    expect(
      restoreVersionRequestSchema.parse({ targetVersion: 1, changeSummary: "Rollback" }),
    ).toEqual({ targetVersion: 1, changeSummary: "Rollback" });
    expect(restoreVersionRequestSchema.parse({ targetVersion: "v1" }).targetVersion).toBe("v1");

    expect(
      forkArtifactRequestSchema.parse({ version: 2, title: "Forked", visibility: "public" }),
    ).toEqual({ version: 2, title: "Forked", visibility: "public" });
  });
});

describe("share API DTOs", () => {
  it("validates share slug regex boundaries", () => {
    expect(createShareRequestSchema.safeParse({ slug: "abc" }).success).toBe(true);
    expect(createShareRequestSchema.safeParse({ slug: "0-my-share-123" }).success).toBe(true);
    expect(createShareRequestSchema.safeParse({ slug: `a${"b".repeat(63)}` }).success).toBe(true);

    // Too short (< 3 chars)
    expect(createShareRequestSchema.safeParse({ slug: "ab" }).success).toBe(false);
    // Too long (> 64 chars)
    expect(createShareRequestSchema.safeParse({ slug: `a${"b".repeat(64)}` }).success).toBe(false);
    // Leading hyphen
    expect(createShareRequestSchema.safeParse({ slug: "-abc" }).success).toBe(false);
    // Uppercase or invalid chars
    expect(createShareRequestSchema.safeParse({ slug: "Abc" }).success).toBe(false);
    expect(createShareRequestSchema.safeParse({ slug: "abc_def" }).success).toBe(false);
  });

  it("parses createShareRequest, listSharesResponse, and publicShareResponse", () => {
    const req = createShareRequestSchema.parse({
      slug: "demo-share",
      pinnedVersion: 1,
      expiresAt: NOW,
    });
    expect(req.slug).toBe("demo-share");
    expect(req.pinnedVersion).toBe(1);

    const { artifact, version, file } = makeFixtureArtifact();
    const share = {
      id: createShareLinkId(),
      slug: "demo-share",
      artifactId: artifact.id,
      pinnedVersionId: version.id,
      expiresAt: NOW,
      revokedAt: null,
      createdAt: NOW,
    };

    expect(listSharesResponseSchema.parse({ items: [share] }).items).toHaveLength(1);
    expect(
      publicShareResponseSchema.parse({
        share,
        artifact,
        version,
        files: [file],
      }).share.slug,
    ).toBe("demo-share");
  });
});
