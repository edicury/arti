import { describe, expect, it } from "vitest";
import {
  artifactFileSchema,
  artifactIdSchema,
  artifactSchema,
  artifactVersionSchema,
  auditEventIdSchema,
  blobMetaSchema,
  computeVersionTreeHash,
  createArtifactId,
  createAuditEventId,
  createCursorPageSchema,
  createShareLinkId,
  createVersionId,
  createWorkspaceId,
  generateUlid,
  sha256Hex,
  shareLinkIdSchema,
  shareLinkSchema,
  VfsPathError,
  versionIdSchema,
  visibilitySchema,
  workspaceIdSchema,
  workspaceSchema,
} from "./index.js";

describe("SHA-256 and computeVersionTreeHash", () => {
  it("matches NIST FIPS 180-4 SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("produces identical hashes for string and UTF-8 Uint8Array inputs", () => {
    const text = "hello arti — 🚀";
    const bytes = new TextEncoder().encode(text);
    expect(sha256Hex(bytes)).toBe(sha256Hex(text));
  });

  it("computes order-independent deterministic version tree hashes", () => {
    const hashA = sha256Hex("file-a");
    const hashB = sha256Hex("file-b");
    const hashC = sha256Hex("file-c");

    const tree1 = computeVersionTreeHash([
      { path: "src/b.ts", blobSha256: hashB },
      { path: "App.tsx", blobSha256: hashA },
      { path: "src//a.ts", blobSha256: hashC },
    ]);

    const tree2 = computeVersionTreeHash([
      { path: "src/a.ts", blobSha256: hashC },
      { path: "App.tsx", blobSha256: hashA },
      { path: "src/b.ts", blobSha256: hashB },
    ]);

    expect(tree1).toBe(tree2);
    expect(tree1).toMatch(/^[0-9a-f]{64}$/);

    // Matches exact canonical `${path}\0${blobSha256}\n` specification
    const expected = sha256Hex(`App.tsx\0${hashA}\nsrc/a.ts\0${hashC}\nsrc/b.ts\0${hashB}\n`);
    expect(tree1).toBe(expected);
  });

  it("changes tree hash when any path or blob digest changes", () => {
    const hashA = sha256Hex("v1");
    const hashB = sha256Hex("v2");

    const t1 = computeVersionTreeHash([{ path: "App.tsx", blobSha256: hashA }]);
    const t2 = computeVersionTreeHash([{ path: "App.tsx", blobSha256: hashB }]);
    const t3 = computeVersionTreeHash([{ path: "index.tsx", blobSha256: hashA }]);

    expect(t1).not.toBe(t2);
    expect(t1).not.toBe(t3);
  });

  it("rejects invalid paths, case-insensitive collisions, and invalid blob digests", () => {
    const validHash = sha256Hex("ok");

    expect(() =>
      computeVersionTreeHash([
        { path: "App.tsx", blobSha256: validHash },
        { path: "app.tsx", blobSha256: validHash },
      ]),
    ).toThrow(VfsPathError);

    expect(() => computeVersionTreeHash([{ path: "../escape.ts", blobSha256: validHash }])).toThrow(
      VfsPathError,
    );

    expect(() => computeVersionTreeHash([{ path: "App.tsx", blobSha256: "not-a-sha256" }])).toThrow(
      /Invalid blob SHA-256/,
    );
  });
});

describe("prefixed ULID IDs", () => {
  it("generates valid prefixed IDs that match their schemas", () => {
    const artId = createArtifactId();
    const verId = createVersionId();
    const wksId = createWorkspaceId();
    const shrId = createShareLinkId();
    const audId = createAuditEventId();

    expect(artifactIdSchema.parse(artId)).toBe(artId);
    expect(versionIdSchema.parse(verId)).toBe(verId);
    expect(workspaceIdSchema.parse(wksId)).toBe(wksId);
    expect(shareLinkIdSchema.parse(shrId)).toBe(shrId);
    expect(auditEventIdSchema.parse(audId)).toBe(audId);

    // Default seeded local workspace ID is also accepted
    expect(workspaceIdSchema.parse("wks_local")).toBe("wks_local");

    // Cross-prefix rejection
    expect(artifactIdSchema.safeParse(verId).success).toBe(false);
    expect(versionIdSchema.safeParse(artId).success).toBe(false);
    expect(shareLinkIdSchema.safeParse(audId).success).toBe(false);
  });

  it("generates lexicographically sortable ULIDs by timestamp", () => {
    const earlier = createArtifactId(1_700_000_000_000);
    const later = createArtifactId(1_700_000_001_000);
    expect(earlier < later).toBe(true);
    expect(generateUlid(1_700_000_000_000)).toHaveLength(26);
  });
});

describe("domain Zod schemas", () => {
  const now = "2026-01-15T12:00:00.000Z";
  const workspaceId = createWorkspaceId();
  const artifactId = createArtifactId();
  const versionId = createVersionId();
  const shareLinkId = createShareLinkId();
  const sampleHash = sha256Hex("sample");

  it("validates visibility values", () => {
    expect(visibilitySchema.parse("private")).toBe("private");
    expect(visibilitySchema.parse("unlisted")).toBe("unlisted");
    expect(visibilitySchema.parse("public")).toBe("public");
    expect(visibilitySchema.safeParse("internal").success).toBe(false);
  });

  it("parses workspace, artifact, version, file, share link, blob meta, and cursor page", () => {
    const workspace = workspaceSchema.parse({
      id: workspaceId,
      slug: "local-dev",
      name: "Local Workspace",
      ownerId: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(workspace.slug).toBe("local-dev");

    const artifact = artifactSchema.parse({
      id: artifactId,
      workspaceId,
      ownerId: null,
      title: "Interactive Chart",
      description: "Revenue overview",
      mimeType: "application/vnd.arti.react",
      entrypoint: "App.tsx",
      visibility: "unlisted",
      tags: ["charts", "finance"],
      latestVersionNumber: 1,
      latestVersionId: versionId,
      forkedFromArtifactId: null,
      forkedFromVersionId: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    expect(artifact.title).toBe("Interactive Chart");

    const version = artifactVersionSchema.parse({
      id: versionId,
      artifactId,
      versionNumber: 1,
      parentVersionId: null,
      treeHash: sampleHash,
      changeSummary: "Initial version",
      totalBytes: 128,
      fileCount: 1,
      createdBy: null,
      createdAt: now,
    });
    expect(version.versionNumber).toBe(1);

    const file = artifactFileSchema.parse({
      versionId,
      path: "src//App.tsx",
      blobSha256: sampleHash,
      sizeBytes: 128,
      mimeType: "text/typescript",
    });
    expect(file.path).toBe("src/App.tsx");

    const shareLink = shareLinkSchema.parse({
      id: shareLinkId,
      slug: "chart_2026-v1",
      artifactId,
      pinnedVersionId: versionId,
      expiresAt: null,
      revokedAt: null,
      createdAt: now,
    });
    expect(shareLink.slug).toBe("chart_2026-v1");

    const blobMeta = blobMetaSchema.parse({
      sha256: sampleHash,
      sizeBytes: 128,
      contentType: "text/typescript",
      createdAt: now,
    });
    expect(blobMeta.sha256).toBe(sampleHash);

    const artifactPageSchema = createCursorPageSchema(artifactSchema);
    const page = artifactPageSchema.parse({
      items: [artifact],
      nextCursor: "cur_abc123",
      hasMore: true,
    });
    expect(page.items).toHaveLength(1);
    expect(page.hasMore).toBe(true);
  });

  it("rejects invalid domain payloads", () => {
    expect(
      artifactFileSchema.safeParse({
        versionId,
        path: "../evil.ts",
        blobSha256: sampleHash,
        sizeBytes: 10,
        mimeType: "text/plain",
      }).success,
    ).toBe(false);

    expect(
      blobMetaSchema.safeParse({
        sha256: "short",
        sizeBytes: 10,
        contentType: null,
        createdAt: now,
      }).success,
    ).toBe(false);
  });
});
