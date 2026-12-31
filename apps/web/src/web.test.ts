import { ARTIFACT_MIME_TYPES, BRIDGE_PROTOCOL_VERSION } from "@arti/shared";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./lib/api-client";
import { buildStandaloneHtml, buildZipBytes, embedAssetsInStandaloneHtml } from "./lib/exporter";
import { filterBridgeEvent } from "./lib/preview-bridge";
import { STARTER_TEMPLATES } from "./lib/starter-templates";

describe("@arti/web unit tests", () => {
  describe("createApiClient", () => {
    it("retries original request once after refreshing token on 401", async () => {
      const calls: Array<{ url: string; method: string; auth: string | null }> = [];

      const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        const auth = headers.get("Authorization");
        calls.push({ url, method, auth });

        if (url.endsWith("/v1/artifacts") && auth === "Bearer expired-token") {
          return new Response(
            JSON.stringify({
              error: { code: "UNAUTHORIZED", message: "Access token expired" },
            }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.endsWith("/v1/auth/refresh") && method === "POST") {
          return new Response(
            JSON.stringify({
              accessToken: "fresh-token",
              expiresIn: 900,
              user: {
                id: "usr_01",
                email: "ada@example.com",
                name: "Ada",
                workspaceId: "ws_01",
                createdAt: "2026-01-01T00:00:00.000Z",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.endsWith("/v1/artifacts") && auth === "Bearer fresh-token") {
          return new Response(
            JSON.stringify({
              items: [],
              nextCursor: null,
              hasMore: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response("Not found", { status: 404 });
      });

      const client = createApiClient({
        baseUrl: "http://localhost:4000",
        fetch: mockFetch,
        accessToken: "expired-token",
      });

      const page = await client.listArtifacts();
      expect(page.items).toEqual([]);
      expect(client.getAccessToken()).toBe("fresh-token");
      expect(calls).toEqual([
        { url: "http://localhost:4000/v1/artifacts", method: "GET", auth: "Bearer expired-token" },
        { url: "http://localhost:4000/v1/auth/refresh", method: "POST", auth: null },
        { url: "http://localhost:4000/v1/artifacts", method: "GET", auth: "Bearer fresh-token" },
      ]);
    });
  });

  describe("filterBridgeEvent", () => {
    const previewOrigin = "http://localhost:4001";

    it("accepts valid bridge payloads from the exact expected previewOrigin", () => {
      const msg = filterBridgeEvent(
        {
          origin: previewOrigin,
          data: {
            protocol: BRIDGE_PROTOCOL_VERSION,
            type: "arti:console",
            level: "info",
            args: ["hello", "world"],
          },
        },
        previewOrigin,
      );

      expect(msg).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:console",
        level: "info",
        args: ["hello", "world"],
      });
    });

    it("rejects events from mismatched, null, or wildcard origins", () => {
      const validData = {
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:ready",
        artifactId: "art_123",
        versionNumber: 1,
      };

      expect(
        filterBridgeEvent({ origin: "http://evil.example", data: validData }, previewOrigin),
      ).toBeNull();
      expect(filterBridgeEvent({ origin: "null", data: validData }, previewOrigin)).toBeNull();
      expect(filterBridgeEvent({ origin: "*", data: validData }, previewOrigin)).toBeNull();
    });

    it("accepts opaque 'null' origin ONLY when event.source matches expectedSource", () => {
      const iframeWindow = {} as MessageEventSource;
      const otherWindow = {} as MessageEventSource;
      const savePayload = {
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:save-file",
        requestId: "save_1",
        path: "data.json",
        content: '{"ok":true}',
      };

      expect(
        filterBridgeEvent(
          { origin: "null", data: savePayload, source: iframeWindow },
          previewOrigin,
          iframeWindow,
        ),
      ).toEqual(savePayload);

      expect(
        filterBridgeEvent(
          { origin: "null", data: savePayload, source: otherWindow },
          previewOrigin,
          iframeWindow,
        ),
      ).toBeNull();

      expect(
        filterBridgeEvent({ origin: "null", data: savePayload, source: null }, previewOrigin, null),
      ).toBeNull();
    });

    it("rejects malformed payloads even from a matching origin", () => {
      expect(
        filterBridgeEvent({ origin: previewOrigin, data: { type: "arti:ready" } }, previewOrigin),
      ).toBeNull();
      expect(
        filterBridgeEvent({ origin: previewOrigin, data: "not-an-object" }, previewOrigin),
      ).toBeNull();
      expect(
        filterBridgeEvent(
          {
            origin: previewOrigin,
            data: { protocol: "wrong.protocol", type: "arti:console", level: "log", args: [] },
          },
          previewOrigin,
        ),
      ).toBeNull();
    });
  });

  describe("exporter helpers", () => {
    it("keeps binary assets byte-identical in ZIP exports", () => {
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
      const unzipped = unzipSync(buildZipBytes({ "App.tsx": "x", "assets/a.png": bytes }));
      expect(Array.from(unzipped["assets/a.png"] ?? [])).toEqual(Array.from(bytes));
    });

    it("inlines assets and drops the token-bearing base tag from exported HTML", () => {
      const html = [
        '<base href="/p/art_1/2/t/secret.token.value/assets/">',
        '<img src="assets/a.png"><img src="./assets/a.png">',
        "<style>.x{background:url(assets/a.png)}</style>",
        '<script>var s = "x = \\"assets/a.png\\"";</script>',
        "<p>see assets/a.png</p><img src='other/assets/a.png'>",
      ].join("");
      const out = embedAssetsInStandaloneHtml(html, [
        { path: "assets/a.png", mimeType: "image/png", bytes: new Uint8Array([1, 2, 3]) },
      ]);
      expect(out).not.toContain("secret.token.value");
      expect(out.split("data:image/png;base64,AQID")).toHaveLength(5);
      expect(out).toContain("see assets/a.png");
      expect(out).toContain("'other/assets/a.png'");
    });

    it("leaves an author's own base tag alone", () => {
      const html = '<base href="https://example.com/">';
      expect(embedAssetsInStandaloneHtml(html, [])).toBe(html);
    });

    it("roundtrips multi-file VFS archives with buildZipBytes and fflate unzipSync", () => {
      const files = {
        "App.tsx": "export default function App() { return <div>Hello</div>; }",
        "styles/main.css": "body { color: #111; }",
        "/README.md": "# Multi-file artifact",
      };

      const zipBytes = buildZipBytes(files);
      expect(zipBytes).toBeInstanceOf(Uint8Array);
      expect(zipBytes.byteLength).toBeGreaterThan(0);

      const unzipped = unzipSync(zipBytes);
      expect(Object.keys(unzipped).sort()).toEqual(["App.tsx", "README.md", "styles/main.css"]);
      expect(strFromU8(unzipped["App.tsx"] ?? new Uint8Array())).toBe(files["App.tsx"]);
      expect(strFromU8(unzipped["styles/main.css"] ?? new Uint8Array())).toBe(
        files["styles/main.css"],
      );
      expect(strFromU8(unzipped["README.md"] ?? new Uint8Array())).toBe(files["/README.md"]);
    });

    it("builds standalone HTML documents safely for HTML, SVG, and text artifacts", () => {
      const fullDoc = "<!doctype html><html><body><h1>Hi</h1></body></html>";
      expect(
        buildStandaloneHtml({ title: "Raw HTML", mimeType: "text/html", content: fullDoc }),
      ).toBe(fullDoc);

      const wrappedMarkdown = buildStandaloneHtml({
        title: "Notes <Draft>",
        mimeType: "text/markdown",
        content: "# Title\n<script>alert(1)</script>",
      });
      expect(wrappedMarkdown).toContain("<!doctype html>");
      expect(wrappedMarkdown).toContain("Notes &lt;Draft&gt;");
      expect(wrappedMarkdown).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(wrappedMarkdown).not.toContain("<script>alert(1)</script>");
    });
  });

  describe("STARTER_TEMPLATES", () => {
    it("provides a non-empty starter template for all 11 ARTIFACT_MIME_TYPES", () => {
      expect(ARTIFACT_MIME_TYPES).toHaveLength(11);
      for (const mimeType of ARTIFACT_MIME_TYPES) {
        const template = STARTER_TEMPLATES[mimeType];
        expect(template).toBeDefined();
        expect(template.title.trim().length).toBeGreaterThan(0);
        expect(template.content.trim().length).toBeGreaterThan(0);
      }
    });
  });
});
