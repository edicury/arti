import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDbClient, type DbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import {
  ARTIFACT_ASSET_MIME_TYPES,
  type ArtifactAssetUploadResponse,
  type ArtifactAssetUploadTicketResponse,
  type ArtifactDetailResponse,
  type BackupImportResponse,
  type BackupManifest,
  type ListVersionsResponse,
  type VersionDetailResponse,
} from "@arti/shared";
import { computeSha256Hex, LocalFsStorageAdapter } from "@arti/storage";
import { unzipSync } from "fflate";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApiLogger, createApp } from "./app.js";
import {
  ARTIFACT_ASSET_UPLOAD_TICKET_PURPOSE,
  mintArtifactAssetUploadTicket,
} from "./auth/artifact-asset-upload-ticket.js";
import { mintAttachmentUploadTicket } from "./auth/attachment-upload-ticket.js";
import { type ApiConfig, parseApiConfig } from "./config.js";

const silentLogger: ApiLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** `fill` makes distinct files; the tail is deliberately not valid UTF-8. */
function png(fill = 1, length = 64): Uint8Array {
  const bytes = new Uint8Array(length).fill(0x80 + fill);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes;
}

function avif(fill = 1): Uint8Array {
  const bytes = new Uint8Array(96).fill(0x80 + fill);
  bytes.set([0, 0, 0, 24, ...encode("ftypavif"), 0, 0, 0, 0, ...encode("mif1miaf")]);
  return bytes;
}

type App = ReturnType<typeof createApp>;
type Headers = Record<string, string>;

interface TestHarness {
  readonly dbClient: DbClient;
  readonly storageDir: string;
  readonly config: ApiConfig;
  readonly app: App;
}

const harnesses: TestHarness[] = [];

async function createTestHarness(configOverrides?: Partial<ApiConfig>): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), "arti-artifact-assets-test-"));
  const dbClient = createDbClient({ databaseUrl: "memory://" });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);
  const config: ApiConfig = {
    ...parseApiConfig({
      DATABASE_URL: "memory://",
      STORAGE_DRIVER: "local",
      STORAGE_LOCAL_DIR: storageDir,
      LOG_LEVEL: "silent",
    }),
    ...configOverrides,
  };
  const app = createApp({
    db: dbClient.db,
    storage: new LocalFsStorageAdapter(storageDir),
    config,
    logger: silentLogger,
  });
  const harness = { dbClient, storageDir, config, app };
  harnesses.push(harness);
  return harness;
}

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    await harness.dbClient.close();
    await rm(harness.storageDir, { recursive: true, force: true });
  }
});

function jsonRequest(path: string, body?: unknown, headers: Headers = {}): Request {
  return new Request(`http://localhost${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

type Part = readonly [field: string, value: Uint8Array | string];

function uploadRequest(path: string, parts: readonly Part[], headers: Headers = {}): Request {
  const form = new FormData();
  for (const [field, value] of parts) {
    if (typeof value === "string") {
      form.append(field, value);
    } else {
      form.append(field, new File([new Uint8Array(value)], "local-name.bin"));
    }
  }
  return new Request(`http://localhost${path}`, { method: "POST", headers, body: form });
}

async function createArtifact(
  app: App,
  headers?: Headers,
  body: Record<string, unknown> = {},
): Promise<string> {
  const res = await app.request(
    jsonRequest(
      "/v1/artifacts",
      { title: "Page", mimeType: "text/html", content: "<h1>v1</h1>", ...body },
      headers,
    ),
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as ArtifactDetailResponse).artifact.id;
}

async function mintTicket(
  app: App,
  id: string,
  body: Record<string, unknown>,
  headers?: Headers,
): Promise<ArtifactAssetUploadTicketResponse> {
  const res = await app.request(
    jsonRequest(`/v1/artifacts/${id}/assets/upload-ticket`, body, headers),
  );
  expect(res.status).toBe(201);
  expect(res.headers.get("cache-control")).toBe("no-store");
  return (await res.json()) as ArtifactAssetUploadTicketResponse;
}

function pathOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

async function uploadDirect(app: App, id: string, parts: readonly Part[]) {
  const res = await app.request(uploadRequest(`/v1/artifacts/${id}/assets`, parts));
  expect(res.status).toBe(201);
  return (await res.json()) as ArtifactAssetUploadResponse;
}

async function createVersion(app: App, id: string, body: unknown): Promise<VersionDetailResponse> {
  const res = await app.request(jsonRequest(`/v1/artifacts/${id}/versions`, body));
  expect(res.status).toBe(201);
  return (await res.json()) as VersionDetailResponse;
}

async function versionCount(app: App, id: string, headers?: Headers): Promise<number> {
  const res = await app.request(jsonRequest(`/v1/artifacts/${id}/versions`, undefined, headers));
  return ((await res.json()) as ListVersionsResponse).items.length;
}

async function expectFile(app: App, path: string, bytes: Uint8Array, mimeType: string) {
  const res = await app.request(jsonRequest(path));
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe(mimeType);
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
}

const paths = (detail: { files: ReadonlyArray<{ path: string }> }) =>
  detail.files.map((file) => file.path);

describe("Artifact asset uploads", () => {
  let app: App;
  let config: ApiConfig;
  let id: string;

  beforeEach(async () => {
    ({ app, config } = await createTestHarness({ jwtSecret: "asset-test-secret-32-bytes-long!!" }));
    id = await createArtifact(app);
  });

  describe("direct uploads", () => {
    it("commits several files as one version and serves identical bytes", async () => {
      const result = await uploadDirect(app, id, [
        ["assets/hero.avif", avif()],
        ["assets//logo.png", png()],
        ["changeSummary", "Add art"],
      ]);

      expect(result.artifactId).toBe(id);
      expect(result.version.versionNumber).toBe(2);
      expect(result.version.changeSummary).toBe("Add art");
      expect(result.version.fileCount).toBe(3);
      expect(result.version.totalBytes).toBe("<h1>v1</h1>".length + 96 + 64);
      expect(result.assets.map((file) => [file.path, file.mimeType, file.blobSha256])).toEqual([
        ["assets/hero.avif", "image/avif", computeSha256Hex(avif())],
        ["assets/logo.png", "image/png", computeSha256Hex(png())],
      ]);
      expect(await versionCount(app, id)).toBe(2);

      const base = `/v1/artifacts/${id}/versions/2/files`;
      await expectFile(app, `${base}/assets/hero.avif`, avif(), "image/avif");
      await expectFile(app, `${base}/assets/logo.png`, png(), "image/png");
    });

    it("replaces an asset at the same path and leaves the old version alone", async () => {
      const first = await uploadDirect(app, id, [["hero.png", png(1)]]);
      expect(first.version.changeSummary).toBe("Uploaded hero.png");
      const second = await uploadDirect(app, id, [["hero.png", png(2)]]);
      expect(second.version.fileCount).toBe(2);
      await expectFile(app, `/v1/artifacts/${id}/versions/2/files/hero.png`, png(1), "image/png");
      await expectFile(app, `/v1/artifacts/${id}/versions/3/files/hero.png`, png(2), "image/png");
    });

    it("ignores Idempotency-Key instead of reading the binary body as text", async () => {
      const res = await app.request(
        uploadRequest(`/v1/artifacts/${id}/assets`, [["hero.png", png()]], {
          "Idempotency-Key": "same-key",
        }),
      );
      expect(res.status).toBe(201);
      await expectFile(app, `/v1/artifacts/${id}/versions/2/files/hero.png`, png(), "image/png");
    });

    it.each<[string, number, readonly Part[]]>([
      ["no files", 400, [["changeSummary", "x"]]],
      ["an empty file", 400, [["a.png", new Uint8Array(0)]]],
      [
        "an unknown text field",
        400,
        [
          ["a.png", png()],
          ["note", "x"],
        ],
      ],
      [
        "a duplicate field",
        400,
        [
          ["a.png", png(1)],
          ["a.png", png(2)],
        ],
      ],
      [
        "paths equal ignoring case",
        400,
        [
          ["a.png", png(1)],
          ["A.png", png(2)],
        ],
      ],
      ["path traversal", 400, [["../a.png", png()]]],
      ["a binary file that is not an image", 415, [["font.woff2", new Uint8Array([0xff, 0xfe])]]],
      ["text containing NUL", 415, [["a.ts", encode("a\0b")]]],
      ["an image named as code", 415, [["App.tsx", png()]]],
      [
        "a long changeSummary",
        400,
        [
          ["a.png", png()],
          ["changeSummary", "x".repeat(501)],
        ],
      ],
      ["png bytes named .avif", 415, [["a.avif", png()]]],
      ["svg disguised as png", 415, [["a.png", encode("<svg onload='alert(1)'/>")]]],
      ["html disguised as png", 415, [["a.png", encode("<html><script>1</script></html>")]]],
      [
        "one bad file among good ones",
        415,
        [
          ["a.png", png()],
          ["b.png", encode("nope")],
        ],
      ],
    ])("rejects %s without creating a version", async (_name, status, parts) => {
      const res = await app.request(uploadRequest(`/v1/artifacts/${id}/assets`, parts));
      expect(res.status).toBe(status);
      expect(await versionCount(app, id)).toBe(1);
    });

    it("rejects non-multipart bodies and unknown artifacts", async () => {
      const notMultipart = await app.request(jsonRequest(`/v1/artifacts/${id}/assets`, {}));
      expect(notMultipart.status).toBe(400);
      const unknown = await app.request(
        uploadRequest(`/v1/artifacts/${id.slice(0, -4)}0000/assets`, [["a.png", png()]]),
      );
      expect(unknown.status).toBe(404);
    });

    it("rejects collisions with existing files and the entrypoint", async () => {
      const mixed = await createArtifact(app, undefined, {
        content: undefined,
        entrypoint: "main.png",
        files: { "main.png": "text", "notes.png": "text" },
      });
      await uploadDirect(app, mixed, [["assets/a.png", png()]]);
      for (const path of ["main.png", "MAIN.png", "notes.png", "Notes.png", "assets/A.png"]) {
        const res = await app.request(
          uploadRequest(`/v1/artifacts/${mixed}/assets`, [[path, png()]]),
        );
        expect([path, res.status]).toEqual([path, 400]);
      }
    });
  });

  describe("text files", () => {
    it("commits code, the entrypoint, and an image together, byte for byte", async () => {
      const html = encode('\uFEFF<link href="css/a.css"><img src="a.png">');
      const result = await uploadDirect(app, id, [
        ["index.html", html],
        ["css/a.css", encode("body{color:red}")],
        ["logo.svg", encode("<svg/>")],
        ["a.png", png()],
      ]);
      expect(result.version.versionNumber).toBe(2);
      expect(result.assets.map((file) => [file.path, file.mimeType])).toEqual([
        ["a.png", "image/png"],
        ["css/a.css", "text/css"],
        ["index.html", "text/html"],
        ["logo.svg", "image/svg+xml"],
      ]);
      await expectFile(app, `/v1/artifacts/${id}/versions/2/files/index.html`, html, "text/html");
    });

    it("keeps files it does not mention and stays within the text limit", async () => {
      await uploadDirect(app, id, [["b.js", encode("1")]]);
      const result = await uploadDirect(app, id, [["c.js", encode("2")]]);
      expect(result.version.fileCount).toBe(3);

      const limited = await createTestHarness({ maxArtifactBytes: 50 });
      const artifactId = await createArtifact(limited.app);
      const res = await limited.app.request(
        uploadRequest(`/v1/artifacts/${artifactId}/assets`, [["b.js", encode("x".repeat(60))]]),
      );
      expect(res.status).toBe(413);
    });

    it("honours a ticket's baseVersion and leaves the ticket usable", async () => {
      const ticket = await mintTicket(app, id, { paths: ["index.html"], baseVersion: 2 });
      const redeem = () =>
        app.request(uploadRequest(pathOf(ticket.uploadUrl), [["index.html", encode("new")]]));
      expect((await redeem()).status).toBe(409);
      await createVersion(app, id, { content: "<h1>v2</h1>" });
      expect((await redeem()).status).toBe(201);
      const stale = await mintTicket(app, id, { paths: ["index.html"], baseVersion: 2 });
      const late = await app.request(
        uploadRequest(pathOf(stale.uploadUrl), [["index.html", encode("lost")]]),
      );
      expect(late.status).toBe(409);
      expect(await versionCount(app, id)).toBe(3);
    });
  });

  describe("limits", () => {
    it("enforces the per-file and per-version limits, separately from text", async () => {
      const limited = await createTestHarness({
        maxArtifactAssetBytes: 100,
        maxArtifactAssetsTotalBytes: 250,
        maxArtifactBytes: 50,
      });
      const artifactId = await createArtifact(limited.app);
      const upload = async (...parts: Part[]) =>
        (await limited.app.request(uploadRequest(`/v1/artifacts/${artifactId}/assets`, parts)))
          .status;

      expect(await upload(["a.png", png(1, 101)])).toBe(413);
      // More than maxArtifactBytes, which covers only text.
      expect(await upload(["a.png", png(1, 100)], ["b.png", png(2, 100)])).toBe(201);
      expect(await upload(["c.png", png(3, 51)])).toBe(413);
      expect(await upload(["a.png", png(3, 60)])).toBe(201);

      await createVersion(limited.app, artifactId, { content: "x".repeat(50) });
      const text = await limited.app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/versions`, { content: "x".repeat(51) }),
      );
      expect(text.status).toBe(413);
    });

    it("stops reading an oversize body that declares no length", async () => {
      const ticket = await mintTicket(app, id, { paths: ["a.png"], maxBytes: 1000 });
      let pulled = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          if (pulled > 1000) {
            controller.close();
          } else {
            controller.enqueue(new Uint8Array(16 * 1024));
          }
        },
      });
      const init: RequestInit & { duplex: "half" } = {
        method: "POST",
        headers: { "Content-Type": "multipart/form-data; boundary=x" },
        body,
        duplex: "half",
      };
      const res = await app.request(new Request(ticket.uploadUrl, init));
      expect(res.status).toBe(413);
      expect(pulled).toBeLessThan(20);
    });

    it("caps configuration at the hard maximums", () => {
      expect(() => parseApiConfig({ MAX_ARTIFACT_ASSET_BYTES: "10485761" })).toThrow();
      expect(() => parseApiConfig({ MAX_ARTIFACT_ASSETS_TOTAL_BYTES: "52428801" })).toThrow();
      expect(parseApiConfig({ MAX_ARTIFACT_ASSET_BYTES: "5" }).maxArtifactAssetBytes).toBe(5);
    });
  });

  describe("tickets", () => {
    it("uploads with the ticket alone, once, and the ticket's summary wins", async () => {
      const ticket = await mintTicket(app, id, {
        paths: ["assets/hero.avif", "b.png"],
        changeSummary: "From ticket",
        maxBytes: 5000,
      });
      expect(ticket).toMatchObject({
        artifactId: id,
        paths: ["assets/hero.avif", "b.png"],
        maxBytes: 5000,
        maxAssetBytes: config.maxArtifactAssetBytes,
        allowedMimeTypes: [...ARTIFACT_ASSET_MIME_TYPES],
      });
      expect(ticket.uploadUrl).toBe(
        `${config.apiOrigin}/v1/artifacts/${id}/assets/upload?ticket=${ticket.ticket}`,
      );

      const parts: Part[] = [
        ["assets/hero.avif", avif()],
        ["b.png", png()],
        ["changeSummary", "From form"],
      ];
      const res = await app.request(uploadRequest(pathOf(ticket.uploadUrl), parts));
      expect(res.status).toBe(201);
      const result = (await res.json()) as ArtifactAssetUploadResponse;
      expect(result.version.versionNumber).toBe(2);
      expect(result.version.changeSummary).toBe("From ticket");
      expect(result.assets).toHaveLength(2);

      const replay = await app.request(uploadRequest(pathOf(ticket.uploadUrl), parts));
      expect(replay.status).toBe(401);
      expect(await versionCount(app, id)).toBe(2);
    });

    it("takes thousands of files in one upload, with a short URL", async () => {
      const names = Array.from({ length: 6000 }, (_, i) => `src/components/file-${i}.ts`);
      const ticket = await mintTicket(app, id, { paths: names });
      expect(ticket.uploadUrl.length).toBeLessThan(1500);
      const res = await app.request(
        uploadRequest(
          pathOf(ticket.uploadUrl),
          names.map((name, i): Part => [name, encode(`export const n = ${i};`)]).reverse(),
        ),
      );
      expect(res.status).toBe(201);
      const { version } = (await res.json()) as ArtifactAssetUploadResponse;
      expect(version.fileCount).toBe(6001);
      const fork = await app.request(jsonRequest(`/v1/artifacts/${id}/fork`, {}));
      expect(fork.status).toBe(201);
    }, 60_000);

    it("lets only one of several simultaneous redemptions through", async () => {
      const ticket = await mintTicket(app, id, { paths: ["a.png"] });
      const statuses = await Promise.all(
        [1, 2, 3, 4].map(async (fill) => {
          const res = await app.request(
            uploadRequest(`/v1/artifacts/${id}/assets/upload`, [["a.png", png(fill)]], {
              "X-Upload-Ticket": ticket.ticket,
            }),
          );
          return res.status;
        }),
      );
      expect(statuses.sort()).toEqual([201, 401, 401, 401]);
      expect(await versionCount(app, id)).toBe(2);
    });

    it("stays usable after failed uploads", async () => {
      const ticket = await mintTicket(app, id, { paths: ["a.png", "b.png"], maxBytes: 200 });
      const attempt = async (...parts: Part[]) =>
        (await app.request(uploadRequest(pathOf(ticket.uploadUrl), parts))).status;

      expect(await attempt(["a.png", png()], ["b.png", encode("nope")])).toBe(415);
      expect(await attempt(["a.png", png(1, 150)], ["b.png", png(1, 51)])).toBe(413);
      expect(await attempt(["a.png", png()])).toBe(403);
      expect(await attempt(["a.png", png()], ["b.png", png()], ["c.png", png()])).toBe(403);
      expect(await versionCount(app, id)).toBe(1);
      expect(await attempt(["a.png", png()], ["b.png", png()])).toBe(201);
    });

    it("rejects missing, tampered, expired, and wrong-artifact tickets", async () => {
      const other = await createArtifact(app);
      const { ticket } = await mintTicket(app, id, { paths: ["a.png"] });
      const attempt = async (artifactId: string, value?: string) =>
        (
          await app.request(
            uploadRequest(
              `/v1/artifacts/${artifactId}/assets/upload`,
              [["a.png", png()]],
              value === undefined ? {} : { "X-Upload-Ticket": value },
            ),
          )
        ).status;

      const now = Math.floor(Date.now() / 1000);
      const expired = await new SignJWT({
        purpose: ARTIFACT_ASSET_UPLOAD_TICKET_PURPOSE,
        workspaceId: "ws",
        artifactId: id,
        actorId: null,
        paths: ["a.png"],
        changeSummary: null,
        maxBytes: 1000,
      })
        .setProtectedHeader({ alg: "HS256" })
        .setJti("expired")
        .setExpirationTime(now - 5)
        .sign(encode(config.jwtSecret));

      expect(await attempt(id)).toBe(401);
      expect(await attempt(id, `${ticket.slice(0, -6)}AAAAAA`)).toBe(401);
      expect(await attempt(id, expired)).toBe(401);
      expect(await attempt(other, ticket)).toBe(403);
      expect(await attempt(id, ticket)).toBe(201);
    });

    it("does not accept board tickets, nor boards asset tickets", async () => {
      const boardRes = await app.request(jsonRequest("/v1/boards", { title: "Board" }));
      const board = (await boardRes.json()) as { id: string; workspaceId: string };
      const cardRes = await app.request(
        jsonRequest(`/v1/boards/${board.id}/cards`, { title: "Card", column: "ready" }),
      );
      const card = (await cardRes.json()) as { id: string };
      const scope = { workspaceId: board.workspaceId, actorId: "someone", maxBytes: 1000 };

      const boardTicket = await mintAttachmentUploadTicket(
        { ...scope, boardId: board.id, cardId: card.id },
        config.jwtSecret,
      );
      const onAssets = await app.request(
        uploadRequest(`/v1/artifacts/${id}/assets/upload`, [["a.png", png()]], {
          "X-Upload-Ticket": boardTicket.ticket,
        }),
      );
      expect(onAssets.status).toBe(401);

      const assetTicket = await mintArtifactAssetUploadTicket(
        { ...scope, artifactId: id, paths: ["file"], changeSummary: null, baseVersion: null },
        config.jwtSecret,
      );
      const onBoards = await app.request(
        uploadRequest(
          `/v1/boards/${board.id}/cards/${card.id}/attachments/upload`,
          [["file", png()]],
          { "X-Upload-Ticket": assetTicket.ticket },
        ),
      );
      expect(onBoards.status).toBe(401);
    });

    it.each([
      ["no paths", { paths: [] }],
      ["path traversal", { paths: ["../a.png"] }],
      ["paths equal ignoring case", { paths: ["a.png", "A.PNG"] }],
      ["a ttl over the maximum", { paths: ["a.png"], ttlSeconds: 301 }],
    ])("refuses to mint for %s", async (_name, body) => {
      const res = await app.request(jsonRequest(`/v1/artifacts/${id}/assets/upload-ticket`, body));
      expect(res.status).toBe(400);
    });

    it("refuses to mint for the entrypoint", async () => {
      const artifactId = await createArtifact(app, undefined, { entrypoint: "main.png" });
      const res = await app.request(
        jsonRequest(`/v1/artifacts/${artifactId}/assets/upload-ticket`, { paths: ["Main.png"] }),
      );
      expect(res.status).toBe(400);
    });
  });

  it("isolates workspaces and requires auth everywhere except ticket redemption", async () => {
    const multi = await createTestHarness({ authMode: "multi-user", allowRegistration: true });
    const register = async (email: string): Promise<Headers> => {
      const res = await multi.app.request(
        jsonRequest("/v1/auth/register", { email, password: "Password123!", name: "User" }),
      );
      expect(res.status).toBe(201);
      const { accessToken } = (await res.json()) as { accessToken: string };
      return { Authorization: `Bearer ${accessToken}` };
    };
    const alice = await register("alice@example.com");
    const bob = await register("bob@example.com");
    const artifactId = await createArtifact(multi.app, alice);
    const base = `/v1/artifacts/${artifactId}/assets`;
    const file: Part[] = [["a.png", png()]];
    const status = async (request: Request) => (await multi.app.request(request)).status;

    expect(await status(jsonRequest(`${base}/upload-ticket`, { paths: ["a.png"] }))).toBe(401);
    expect(await status(uploadRequest(base, file))).toBe(401);
    expect(await status(uploadRequest(`${base}/upload`, file))).toBe(401);
    // A session token is not a ticket.
    const session = alice.Authorization?.slice("Bearer ".length) ?? "";
    expect(
      await status(uploadRequest(`${base}/upload`, file, { "X-Upload-Ticket": session })),
    ).toBe(401);

    expect(await status(jsonRequest(`${base}/upload-ticket`, { paths: ["a.png"] }, bob))).toBe(404);
    expect(await status(uploadRequest(base, file, bob))).toBe(404);
    expect(await versionCount(multi.app, artifactId, alice)).toBe(1);

    const ticket = await mintTicket(multi.app, artifactId, { paths: ["a.png"] }, alice);
    // A ticket is not a session token.
    expect(
      await status(uploadRequest(base, file, { Authorization: `Bearer ${ticket.ticket}` })),
    ).toBe(401);
    expect(await status(uploadRequest(pathOf(ticket.uploadUrl), file))).toBe(201);
    expect(await status(uploadRequest(base, file, alice))).toBe(201);
  });

  it("reports invalid asset paths when validating", async () => {
    const validate = async (assetPaths: string[]) => {
      const res = await app.request(
        jsonRequest("/v1/artifacts/validate", {
          mimeType: "application/vnd.arti.react",
          content: "export default function App() { return <p>Hi</p>; }",
          assetPaths,
        }),
      );
      expect(res.status).toBe(200);
      return (await res.json()) as { ok: boolean };
    };
    expect(await validate(["assets/hero.avif"])).toMatchObject({ ok: true });
    expect(await validate(["../hero.avif"])).toMatchObject({ ok: false });
  });

  describe("later versions", () => {
    beforeEach(async () => {
      await uploadDirect(app, id, [["assets/hero.avif", avif()]]);
    });

    it("carries assets through content and files snapshots", async () => {
      const content = await createVersion(app, id, { content: "<h1>v3</h1>" });
      expect(paths(content)).toEqual(["assets/hero.avif", "index.html"]);
      expect(content.version.totalBytes).toBe("<h1>v3</h1>".length + 96);

      const files = await createVersion(app, id, { files: { "index.html": "x", "a.css": "y" } });
      expect(paths(files)).toEqual(["a.css", "assets/hero.avif", "index.html"]);
      const fewer = await createVersion(app, id, { files: { "index.html": "x" } });
      expect(paths(fewer)).toEqual(["assets/hero.avif", "index.html"]);
      await expectFile(
        app,
        `/v1/artifacts/${id}/versions/latest/files/assets/hero.avif`,
        avif(),
        "image/avif",
      );
    });

    it("lets a snapshot replace an asset path but not collide with it", async () => {
      const collision = await app.request(
        jsonRequest(`/v1/artifacts/${id}/versions`, {
          files: { "index.html": "x", "Assets/Hero.avif": "text" },
        }),
      );
      expect(collision.status).toBe(400);
      const replaced = await createVersion(app, id, {
        files: { "index.html": "x", "assets/hero.avif": "text" },
      });
      expect(replaced.files.map((file) => file.mimeType)).toEqual(["text/html", "text/html"]);
    });

    it("removes assets only through deleteFiles, and never leaves only assets", async () => {
      for (const body of [{ files: {} }, { deleteFiles: ["index.html"] }]) {
        const res = await app.request(jsonRequest(`/v1/artifacts/${id}/versions`, body));
        expect(res.status).toBe(400);
      }
      const removed = await createVersion(app, id, { deleteFiles: ["assets/hero.avif"] });
      expect(paths(removed)).toEqual(["index.html"]);
      expect(paths(await createVersion(app, id, { content: "again" }))).toEqual(["index.html"]);
    });

    it("diffs assets without decoding them", async () => {
      await uploadDirect(app, id, [["assets/hero.avif", avif(2)]]);
      await createVersion(app, id, { deleteFiles: ["assets/hero.avif"] });
      const diff = async (from: number, to: number) => {
        const res = await app.request(
          jsonRequest(`/v1/artifacts/${id}/diff?from=${from}&to=${to}`),
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { files: Array<{ status: string; patch: string }> };
        return body.files.map((file) => [file.status, file.patch]);
      };
      const a = "a/assets/hero.avif";
      const b = "b/assets/hero.avif";
      expect(await diff(1, 2)).toEqual([["added", `Binary files /dev/null and ${b} differ\n`]]);
      expect(await diff(2, 3)).toEqual([["modified", `Binary files ${a} and ${b} differ\n`]]);
      expect(await diff(3, 4)).toEqual([["removed", `Binary files ${a} and /dev/null differ\n`]]);
      expect(await diff(2, 2)).toEqual([]);
    });

    it("keeps assets in restores, forks, and public shares", async () => {
      await createVersion(app, id, { deleteFiles: ["assets/hero.avif"] });
      const restoreRes = await app.request(
        jsonRequest(`/v1/artifacts/${id}/restore`, { targetVersion: 2 }),
      );
      expect(restoreRes.status).toBe(201);
      const file = "files/assets/hero.avif";
      await expectFile(app, `/v1/artifacts/${id}/versions/4/${file}`, avif(), "image/avif");

      const forkRes = await app.request(jsonRequest(`/v1/artifacts/${id}/fork`, {}));
      expect(forkRes.status).toBe(201);
      const forkId = ((await forkRes.json()) as ArtifactDetailResponse).artifact.id;
      await expectFile(app, `/v1/artifacts/${forkId}/versions/1/${file}`, avif(), "image/avif");

      const shareRes = await app.request(jsonRequest(`/v1/artifacts/${id}/shares`, {}));
      expect(shareRes.status).toBe(201);
      const { slug } = (await shareRes.json()) as { slug: string };
      await expectFile(app, `/v1/public/shares/${slug}/${file}`, avif(), "image/avif");

      const tokenRes = await app.request(jsonRequest(`/v1/artifacts/${id}/preview-token`, {}));
      const { token } = (await tokenRes.json()) as { token: string };
      await expectFile(
        app,
        `/v1/internal/preview/artifacts/${id}/versions/4/${file}?token=${token}`,
        avif(),
        "image/avif",
      );
    });

    it.each([
      ["the latest version", {}],
      ["an explicit base version", { baseVersion: 2 }],
    ])("keeps assets when streaming from %s completes", async (_name, startBody) => {
      const startRes = await app.request(
        jsonRequest(`/v1/artifacts/${id}/stream/start`, startBody),
      );
      expect(startRes.status).toBe(201);
      const started = (await startRes.json()) as { id: string };
      const chunkRes = await app.request(
        jsonRequest(`/v1/artifacts/${id}/stream/${started.id}/chunk`, {
          path: "index.html",
          content: "<h1>streamed</h1>",
          mode: "replace",
        }),
      );
      expect(chunkRes.status).toBe(200);
      const completeRes = await app.request(
        jsonRequest(`/v1/artifacts/${id}/stream/${started.id}/complete`, {}),
      );
      expect(completeRes.status).toBe(201);
      const file = "versions/latest/files/assets/hero.avif";
      await expectFile(app, `/v1/artifacts/${id}/${file}`, avif(), "image/avif");
    });

    it("round-trips through backup, storing an unchanged image once", async () => {
      await createVersion(app, id, { content: "<h1>v3</h1>" });
      const exportRes = await app.request(jsonRequest("/v1/backup/export?versions=all"));
      expect(exportRes.status).toBe(200);
      const zip = new Uint8Array(await exportRes.arrayBuffer());
      const entries = unzipSync(zip);
      expect(Object.keys(entries).filter((name) => name.endsWith(".avif"))).toHaveLength(1);
      const manifest = JSON.parse(
        new TextDecoder().decode(entries["manifest.json"]),
      ) as BackupManifest;
      expect(manifest.stats.fileCount).toBe(5);

      const target = await createTestHarness();
      const importRes = await target.app.request(
        new Request("http://localhost/v1/backup/import", {
          method: "POST",
          headers: { "Content-Type": "application/zip" },
          body: zip,
        }),
      );
      expect(importRes.status).toBe(200);
      const imported = (await importRes.json()) as BackupImportResponse;
      expect(imported.summary).toMatchObject({ versionsCreated: 3, filesRestored: 5 });
      const newId = imported.idMaps.artifacts[id];
      for (const version of [2, 3]) {
        await expectFile(
          target.app,
          `/v1/artifacts/${newId}/versions/${version}/files/assets/hero.avif`,
          avif(),
          "image/avif",
        );
      }
      const next = await createVersion(target.app, String(newId), { content: "after import" });
      expect(paths(next)).toEqual(["assets/hero.avif", "index.html"]);
    });
  });
});
