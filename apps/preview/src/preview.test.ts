import { SHADCN_THEME_CSS } from "@arti/compiler";
import { ARTIFACT_MIME_TYPES, type ArtifactMimeType } from "@arti/shared";
import { SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import { createPreviewApp, redactPreviewTokenFromText } from "./app.js";
import {
  buildPrivateFrameAncestors,
  parsePreviewConfig,
  validatePreviewFrameAncestorOrigin,
} from "./config.js";
import { buildCspHeader, generateNonce } from "./csp.js";
import {
  HttpPreviewFetcher,
  type PreviewArtifactPayload,
  type PreviewAssetPayload,
  type PreviewFetcher,
} from "./fetcher.js";
import { buildBridgeScript } from "./renderers/bridge-script.js";
import { RENDERER_REGISTRY } from "./renderers/registry.js";
import { sanitizeHtmlFragment, sanitizeSvg } from "./renderers/sanitize.js";
import {
  ASSET_TOKEN_WINDOW_SECONDS,
  type AssetTokenClaims,
  mintAssetToken,
  PREVIEW_TOKEN_PURPOSE,
  verifyPreviewCapabilityToken,
} from "./token.js";

const TEST_SECRET = "test-preview-jwt-secret-must-be-at-least-32-bytes-long";
const TEST_WEB_ORIGIN = "http://localhost:5173";

async function mintPreviewToken(params: {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly workspaceId?: string;
  readonly purpose?: string;
  readonly expiresIn?: string | number;
  readonly secret?: string;
}): Promise<string> {
  const secretBytes = new TextEncoder().encode(params.secret ?? TEST_SECRET);
  const claims: Record<string, unknown> = {
    artifactId: params.artifactId,
    versionNumber: params.versionNumber,
    workspaceId: params.workspaceId ?? "ws_test_01",
  };
  if (params.purpose !== undefined) {
    claims.purpose = params.purpose;
  } else {
    claims.purpose = PREVIEW_TOKEN_PURPOSE;
  }

  let jwt = new SignJWT(claims).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuedAt();

  if (params.expiresIn !== undefined) {
    jwt = jwt.setExpirationTime(params.expiresIn);
  } else {
    jwt = jwt.setExpirationTime("5m");
  }

  return jwt.sign(secretBytes);
}

function createMockFetcher(options: {
  readonly artifacts?: ReadonlyMap<string, PreviewArtifactPayload>;
  readonly shares?: ReadonlyMap<string, PreviewArtifactPayload>;
  readonly assets?: ReadonlyMap<string, PreviewAssetPayload>;
}): PreviewFetcher {
  const artifacts = options.artifacts ?? new Map<string, PreviewArtifactPayload>();
  const shares = options.shares ?? new Map<string, PreviewArtifactPayload>();
  const assets = options.assets ?? new Map<string, PreviewAssetPayload>();

  return {
    async fetchByToken({ artifactId, versionNumber }) {
      return artifacts.get(`${artifactId}:${versionNumber}`) ?? null;
    },
    async fetchAssetByToken({ artifactId, versionNumber, path }) {
      return assets.get(`${artifactId}:${versionNumber}:${path}`) ?? null;
    },
    async fetchByShareSlug(slug) {
      return shares.get(slug) ?? null;
    },
    async fetchShareArtifactId(slug) {
      return shares.get(slug)?.artifactId ?? null;
    },
    async fetchSite() {
      return null;
    },
    async unlockSite() {
      return "incorrect";
    },
    async fetchAssetByShareSlug({ slug, path }) {
      return assets.get(`share:${slug}:${path}`) ?? null;
    },
  };
}

function extractCspNonce(csp: string | null): string | null {
  if (csp === null) {
    return null;
  }
  const match = csp.match(/'nonce-([^']+)'/);
  return match?.[1] ?? null;
}

describe("apps/preview", () => {
  const baseConfig = parsePreviewConfig({
    PREVIEW_PORT: "4001",
    API_ORIGIN: "http://localhost:4000",
    WEB_ORIGIN: TEST_WEB_ORIGIN,
    JWT_SECRET: TEST_SECRET,
    ALLOW_PUBLIC_EMBEDS: "true",
  });

  describe("health and runtime bridge", () => {
    it("returns healthy status on GET /health", async () => {
      const app = createPreviewApp({ config: baseConfig, fetcher: createMockFetcher({}) });
      const res = await app.request("/health");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "ok", service: "preview" });
    });

    it("serves the runtime bridge script on GET /_arti/runtime/bridge.js", async () => {
      const app = createPreviewApp({ config: baseConfig, fetcher: createMockFetcher({}) });
      const res = await app.request("/_arti/runtime/bridge.js?artifactId=art_1&version=2");
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const body = await res.text();
      expect(body).toContain("arti.bridge.v1");
      expect(body).toContain(TEST_WEB_ORIGIN);
      expect(body).toContain("getCapabilities");
      expect(body).toContain("onCapabilities");
      expect(body).toContain("saveFile");
      expect(body).toContain("requestFork");
      expect(body).toContain("arti:host-capabilities");
      expect(body).toContain("arti:save-file");
      expect(body).toContain("arti:save-result");
      expect(body).toContain("arti:request-fork");
    });
  });

  describe("CSP and security headers", () => {
    it("generates unique nonces and builds strict per-MIME CSP headers", () => {
      const n1 = generateNonce();
      const n2 = generateNonce();
      expect(n1).not.toBe(n2);
      expect(n1.length).toBeGreaterThanOrEqual(16);

      const htmlCsp = buildCspHeader("text/html", { nonce: n1, frameAncestors: TEST_WEB_ORIGIN });
      expect(htmlCsp).toContain("default-src 'none'");
      expect(htmlCsp).toContain("base-uri 'self'");
      expect(htmlCsp).toContain("form-action 'none'");
      expect(htmlCsp).toContain("object-src 'none'");
      expect(htmlCsp).toContain("connect-src 'none'");
      expect(htmlCsp).toContain(`frame-ancestors ${TEST_WEB_ORIGIN}`);
      expect(htmlCsp).toContain(
        "script-src 'self' 'unsafe-inline' blob: https://esm.sh https://cdn.jsdelivr.net",
      );
      expect(htmlCsp).not.toContain(`'nonce-${n1}'`);

      const mermaidCsp = buildCspHeader("text/vnd.mermaid", {
        nonce: n2,
        frameAncestors: TEST_WEB_ORIGIN,
      });
      expect(mermaidCsp).toContain("base-uri 'none'");
      expect(mermaidCsp).toContain("https://cdn.jsdelivr.net");
      expect(mermaidCsp).toContain(`'nonce-${n2}'`);
    });

    it("attaches unique per-request nonces and security headers on /p/... and /s/...", async () => {
      const payload: PreviewArtifactPayload = {
        artifactId: "art_csp_1",
        versionNumber: 1,
        title: "CSP Test",
        mimeType: "text/markdown",
        entrypoint: "README.md",
        content: "# Hello Preview",
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_csp_1:1", payload]]),
          shares: new Map([["demo-share", payload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_csp_1", versionNumber: 1 });

      const res1 = await app.request(`/p/art_csp_1/1?token=${encodeURIComponent(token)}`);
      const res2 = await app.request(`/p/art_csp_1/1?token=${encodeURIComponent(token)}`);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);

      const csp1 = res1.headers.get("content-security-policy");
      const csp2 = res2.headers.get("content-security-policy");
      const nonce1 = extractCspNonce(csp1);
      const nonce2 = extractCspNonce(csp2);

      expect(nonce1).toBeTruthy();
      expect(nonce2).toBeTruthy();
      expect(nonce1).not.toBe(nonce2);

      expect(csp1).toContain(`frame-ancestors ${TEST_WEB_ORIGIN}`);
      expect(res1.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res1.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res1.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
      expect(res1.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
      expect(res1.headers.get("x-robots-tag")).toBe("noindex, nofollow");

      const html1 = await res1.text();
      expect(html1).toContain(`nonce="${nonce1}"`);

      // Public share route
      const shareRes = await app.request("/s/demo-share");
      expect(shareRes.status).toBe(200);
      const shareCsp = shareRes.headers.get("content-security-policy");
      expect(shareCsp).toContain("frame-ancestors *");
      expect(shareRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(shareRes.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
    });
  });

  describe("capability-token guard", () => {
    const payload: PreviewArtifactPayload = {
      artifactId: "art_a",
      versionNumber: 1,
      title: "Artifact A",
      mimeType: "text/html",
      entrypoint: "index.html",
      content: "<p>Secret content</p>",
    };

    const app = createPreviewApp({
      config: baseConfig,
      fetcher: createMockFetcher({
        artifacts: new Map([
          ["art_a:1", payload],
          ["art_a:2", { ...payload, versionNumber: 2 }],
          ["art_b:1", { ...payload, artifactId: "art_b" }],
        ]),
      }),
    });

    it("returns 401 when token is missing, malformed, wrong-purpose, or expired", async () => {
      const missingRes = await app.request("/p/art_a/1");
      expect(missingRes.status).toBe(401);

      const invalidRes = await app.request("/p/art_a/1?token=not-a-valid-jwt");
      expect(invalidRes.status).toBe(401);

      const expiredToken = await mintPreviewToken({
        artifactId: "art_a",
        versionNumber: 1,
        expiresIn: Math.floor(Date.now() / 1000) - 60,
      });
      const expiredRes = await app.request(`/p/art_a/1?token=${encodeURIComponent(expiredToken)}`);
      expect(expiredRes.status).toBe(401);

      const wrongPurposeToken = await mintPreviewToken({
        artifactId: "art_a",
        versionNumber: 1,
        purpose: "access",
      });
      const wrongPurposeRes = await app.request(
        `/p/art_a/1?token=${encodeURIComponent(wrongPurposeToken)}`,
      );
      expect(wrongPurposeRes.status).toBe(401);
      await expect(verifyPreviewCapabilityToken(wrongPurposeToken, TEST_SECRET)).rejects.toThrow();
    });

    it("returns 403 when token for Artifact A v1 is used for Artifact A v2 or Artifact B", async () => {
      const tokenA1 = await mintPreviewToken({ artifactId: "art_a", versionNumber: 1 });

      const okRes = await app.request(`/p/art_a/1?token=${encodeURIComponent(tokenA1)}`);
      expect(okRes.status).toBe(200);

      const wrongVersionRes = await app.request(`/p/art_a/2?token=${encodeURIComponent(tokenA1)}`);
      expect(wrongVersionRes.status).toBe(403);

      const wrongArtifactRes = await app.request(`/p/art_b/1?token=${encodeURIComponent(tokenA1)}`);
      expect(wrongArtifactRes.status).toBe(403);
    });
  });

  describe("core renderers (all 6 MIME types)", () => {
    const cases: ReadonlyArray<{
      readonly mimeType: ArtifactMimeType;
      readonly entrypoint: string;
      readonly content: string;
      readonly expectedSnippet: string;
    }> = [
      {
        mimeType: "text/html",
        entrypoint: "index.html",
        content: "<!doctype html><html><body><main>Hello HTML</main></body></html>",
        expectedSnippet: "Hello HTML",
      },
      {
        mimeType: "image/svg+xml",
        entrypoint: "diagram.svg",
        content:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" /></svg>',
        expectedSnippet: "<circle",
      },
      {
        mimeType: "text/vnd.mermaid",
        entrypoint: "diagram.mmd",
        content: "graph TD\n  A[Start] --> B[End]",
        expectedSnippet: "graph TD",
      },
      {
        mimeType: "text/markdown",
        entrypoint: "README.md",
        content: "# Hello Markdown\n\n- item 1\n- item 2",
        expectedSnippet: "Hello Markdown",
      },
      {
        mimeType: "text/mdx",
        entrypoint: "doc.mdx",
        content: "# Hello MDX\n\nSome **bold** text.",
        expectedSnippet: "Hello MDX",
      },
      {
        mimeType: "text/code",
        entrypoint: "main.ts",
        content:
          'export function greet(name: string): string {\n  return "Hello, " + name + "!";\n}',
        expectedSnippet: "greet",
      },
    ];

    for (const testCase of cases) {
      it(`renders ${testCase.mimeType} cleanly with bridge script and theme support`, async () => {
        const artifactId = `art_${testCase.mimeType.replace(/[^a-z0-9]/gi, "_")}`;
        const payload: PreviewArtifactPayload = {
          artifactId,
          versionNumber: 1,
          title: `Test ${testCase.mimeType}`,
          mimeType: testCase.mimeType,
          entrypoint: testCase.entrypoint,
          content: testCase.content,
        };

        const app = createPreviewApp({
          config: baseConfig,
          fetcher: createMockFetcher({
            artifacts: new Map([[`${artifactId}:1`, payload]]),
          }),
        });

        const token = await mintPreviewToken({ artifactId, versionNumber: 1 });
        const res = await app.request(
          `/p/${artifactId}/1?token=${encodeURIComponent(token)}&theme=dark`,
        );

        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain(testCase.expectedSnippet);
        expect(html).toContain("arti.bridge.v1");
        expect(html).toContain("arti:set-theme");
      });
    }
  });

  describe("SVG XSS sanitization", () => {
    const maliciousSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
      "  <script>alert('xss')</script>",
      '  <a href="javascript:alert(2)"><rect width="100" height="100" onclick="alert(3)" /></a>',
      '  <circle cx="50" cy="50" r="20" fill="blue" />',
      "</svg>",
    ].join("\n");

    it("strips <script>, event handlers, and javascript: hrefs in sanitizeSvg", () => {
      const cleaned = sanitizeSvg(maliciousSvg);
      expect(cleaned.toLowerCase()).not.toContain("<script");
      expect(cleaned.toLowerCase()).not.toContain("onload=");
      expect(cleaned.toLowerCase()).not.toContain("onclick=");
      expect(cleaned.toLowerCase()).not.toContain("javascript:");
      expect(cleaned).toContain("<circle");
    });

    it("sanitizes malicious SVG when served over /p/:artifactId/:version", async () => {
      const payload: PreviewArtifactPayload = {
        artifactId: "art_svg_xss",
        versionNumber: 1,
        title: "Untrusted SVG",
        mimeType: "image/svg+xml",
        entrypoint: "bad.svg",
        content: maliciousSvg,
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_svg_xss:1", payload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_svg_xss", versionNumber: 1 });
      const res = await app.request(`/p/art_svg_xss/1?token=${encodeURIComponent(token)}`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).not.toContain("alert('xss')");
      expect(html).not.toContain("onload=");
      expect(html).not.toContain("javascript:alert(2)");
      expect(html).toContain("<circle");
    });
  });

  describe("VFS asset proxy and path traversal blocking", () => {
    const cssBytes = new TextEncoder().encode("body { color: red; }");
    const app = createPreviewApp({
      config: baseConfig,
      fetcher: createMockFetcher({
        assets: new Map([
          [
            "art_assets:1:styles/main.css",
            { bytes: cssBytes, mimeType: "text/css; charset=utf-8", sha256: "abc123" },
          ],
          [
            "share:pub-slug:styles/main.css",
            { bytes: cssBytes, mimeType: "text/css; charset=utf-8", sha256: "abc123" },
          ],
        ]),
      }),
    });

    it("serves valid VFS assets with X-Content-Type-Options: nosniff", async () => {
      const token = await mintPreviewToken({ artifactId: "art_assets", versionNumber: 1 });
      const res = await app.request(
        `/p/art_assets/1/assets/styles/main.css?token=${encodeURIComponent(token)}`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await res.text()).toBe("body { color: red; }");

      const shareAssetRes = await app.request("/s/pub-slug/assets/styles/main.css");
      expect(shareAssetRes.status).toBe(200);
      expect(shareAssetRes.headers.get("x-content-type-options")).toBe("nosniff");
    });

    it("blocks ../secret path traversal with 400 (or 404 when collapsed by URL parser)", async () => {
      const token = await mintPreviewToken({ artifactId: "art_assets", versionNumber: 1 });

      const urlCollapsed = await app.request(
        `/p/art_assets/1/assets/%2e%2e/secret?token=${encodeURIComponent(token)}`,
      );
      expect([400, 404]).toContain(urlCollapsed.status);

      const doubleEncoded = await app.request(
        `/p/art_assets/1/assets/%252e%252e/secret?token=${encodeURIComponent(token)}`,
      );
      expect(doubleEncoded.status).toBe(400);

      const backslashTraversal = await app.request(
        `/p/art_assets/1/assets/..%5csecret?token=${encodeURIComponent(token)}`,
      );
      expect(backslashTraversal.status).toBe(400);

      const shareTraversal = await app.request("/s/pub-slug/assets/%252e%252e/secret");
      expect(shareTraversal.status).toBe(400);
    });
  });

  describe("shadcn/ui virtual modules (/_arti/ui/:module)", () => {
    it("serves button.js and utils.js with immutable cache headers and valid JS", async () => {
      const app = createPreviewApp({ config: baseConfig, fetcher: createMockFetcher({}) });

      const buttonRes = await app.request("/_arti/ui/button.js");
      expect(buttonRes.status).toBe(200);
      expect(buttonRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
      expect(buttonRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(buttonRes.headers.get("x-content-type-options")).toBe("nosniff");
      const buttonJs = await buttonRes.text();
      expect(buttonJs.length).toBeGreaterThan(20);
      expect(buttonJs).toContain("Button");

      const utilsRes = await app.request("/_arti/ui/utils.js");
      expect(utilsRes.status).toBe(200);
      expect(utilsRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
      expect(utilsRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      const utilsJs = await utilsRes.text();
      expect(utilsJs.length).toBeGreaterThan(10);
      expect(utilsJs).toContain("cn");
    });

    it("returns 404 for unknown UI virtual modules", async () => {
      const app = createPreviewApp({ config: baseConfig, fetcher: createMockFetcher({}) });
      const res = await app.request("/_arti/ui/does-not-exist.js");
      expect(res.status).toBe(404);
    });
  });

  describe("React/TSX and interactive MDX rendering", () => {
    it("builds React/MDX CSP allowing esm.sh, jsdelivr, blob:, and connect-src 'none'", () => {
      const nonce = generateNonce();
      const reactCsp = buildCspHeader("application/vnd.arti.react", {
        nonce,
        frameAncestors: TEST_WEB_ORIGIN,
      });
      expect(reactCsp).toContain("default-src 'none'");
      expect(reactCsp).toContain("base-uri 'none'");
      expect(reactCsp).toContain("form-action 'none'");
      expect(reactCsp).toContain("object-src 'none'");
      expect(reactCsp).toContain("connect-src 'none'");
      expect(reactCsp).toContain("https://esm.sh");
      expect(reactCsp).toContain("https://cdn.jsdelivr.net");
      expect(reactCsp).toContain("blob:");

      const customCdnCsp = buildCspHeader("text/mdx", {
        nonce,
        frameAncestors: TEST_WEB_ORIGIN,
        cdnBaseUrl: "https://cdn.example.com/esm",
      });
      expect(customCdnCsp).toContain("https://cdn.example.com");
      expect(customCdnCsp).toContain("https://cdn.jsdelivr.net");
      expect(customCspHasBlob(customCdnCsp)).toBe(true);
      expect(customCdnCsp).toContain("connect-src 'none'");
    });

    it("renders single-file and multi-file application/vnd.arti.react with importmap, ErrorBoundary, and SHADCN_THEME_CSS", async () => {
      const multiFilePayload: PreviewArtifactPayload = {
        artifactId: "art_react_vfs",
        versionNumber: 1,
        title: "Multi-file React App",
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        treeHash: "a".repeat(64),
        content: [
          'import "./styles.css";',
          'import { Greeting } from "./Greeting";',
          'import { Button } from "@/components/ui/button";',
          "export default function App() {",
          '  return <main><Greeting name="Arti" /><Button>Click</Button></main>;',
          "}",
        ].join("\n"),
        files: {
          "App.tsx": [
            'import "./styles.css";',
            'import { Greeting } from "./Greeting";',
            'import { Button } from "@/components/ui/button";',
            "export default function App() {",
            '  return <main><Greeting name="Arti" /><Button>Click</Button></main>;',
            "}",
          ].join("\n"),
          "Greeting.tsx": [
            "export function Greeting({ name }: { name: string }) {",
            "  return <h1>Hello {name} from VFS!</h1>;",
            "}",
          ].join("\n"),
          "styles.css": ".vfs-accent { color: rebeccapurple; }",
        },
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_react_vfs:1", multiFilePayload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_react_vfs", versionNumber: 1 });
      const res = await app.request(
        `/p/art_react_vfs/1?token=${encodeURIComponent(token)}&theme=dark`,
      );
      expect(res.status).toBe(200);

      const csp = res.headers.get("content-security-policy");
      expect(csp).toContain("https://esm.sh");
      expect(csp).toContain("https://cdn.jsdelivr.net");
      expect(csp).toContain("blob:");
      expect(csp).toContain("connect-src 'none'");

      const html = await res.text();
      expect(html).toContain('<script type="importmap"');
      expect(html).toContain("@/components/ui/button");
      expect(html).toContain("/_arti/ui/button.js");
      expect(html).toContain("class ErrorBoundary extends React.Component");
      expect(html).toContain("https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4");
      expect(html).toContain(SHADCN_THEME_CSS.slice(0, 40));
      expect(html).toContain(".vfs-accent");
      expect(html).toContain("from VFS!");
      expect(html).toContain('class="dark"');
      expect(html).toContain("arti.bridge.v1");
    });

    it("renders a structured diagnostic overlay on React syntax errors instead of a blank screen", async () => {
      const brokenPayload: PreviewArtifactPayload = {
        artifactId: "art_react_broken",
        versionNumber: 1,
        title: "Broken TSX",
        mimeType: "application/vnd.arti.react",
        entrypoint: "App.tsx",
        treeHash: "b".repeat(64),
        content: "export default function App() {\n  return <div><span>unclosed;\n}",
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_react_broken:1", brokenPayload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_react_broken", versionNumber: 1 });
      const res = await app.request(`/p/art_react_broken/1?token=${encodeURIComponent(token)}`);
      expect(res.status).toBe(200);

      const html = await res.text();
      expect(html).toContain('data-arti-diagnostic-overlay="true"');
      expect(html).toContain("Compile Error");
      expect(html).toContain("App.tsx:");
      expect(html).toContain("arti.bridge.v1");
      expect(html).toContain("emitError");
      expect(html).not.toContain('<script type="importmap"');
    });

    it("renders interactive text/mdx through the React compiler pipeline", async () => {
      const mdxPayload: PreviewArtifactPayload = {
        artifactId: "art_mdx_interactive",
        versionNumber: 1,
        title: "Interactive MDX Doc",
        mimeType: "text/mdx",
        entrypoint: "doc.mdx",
        treeHash: "c".repeat(64),
        content: [
          'import { Badge } from "@/components/ui/badge";',
          "",
          "# Interactive MDX",
          "",
          "Status: <Badge>Live</Badge>",
        ].join("\n"),
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          shares: new Map([["interactive-mdx", mdxPayload]]),
        }),
      });

      const res = await app.request("/s/interactive-mdx");
      expect(res.status).toBe(200);

      const csp = res.headers.get("content-security-policy");
      expect(csp).toContain("https://esm.sh");
      expect(csp).toContain("blob:");
      expect(csp).toContain("connect-src 'none'");

      const html = await res.text();
      expect(html).toContain('<script type="importmap"');
      expect(html).toContain("/_arti/ui/badge.js");
      expect(html).toContain("class ErrorBoundary extends React.Component");
      expect(html).toContain("Interactive MDX");
      expect(html).toContain(SHADCN_THEME_CSS.slice(0, 40));
    });
  });

  describe("embed route (GET /embed/:slug)", () => {
    const embedPayload: PreviewArtifactPayload = {
      artifactId: "art_embed_1",
      versionNumber: 1,
      title: "Embedded Demo",
      mimeType: "text/html",
      entrypoint: "index.html",
      content: "<main>Hello Embed</main>",
    };

    it("renders embedded artifact with configurable frame-ancestors, X-Robots-Tag, theme, and chrome", async () => {
      const customConfig = parsePreviewConfig({
        PREVIEW_PORT: "4001",
        API_ORIGIN: "http://localhost:4000",
        WEB_ORIGIN: TEST_WEB_ORIGIN,
        JWT_SECRET: TEST_SECRET,
        EMBED_FRAME_ANCESTORS: "https://docs.example.com https://app.example.com",
      });

      const app = createPreviewApp({
        config: customConfig,
        fetcher: createMockFetcher({
          shares: new Map([["embed-demo", embedPayload]]),
        }),
      });

      const res = await app.request("/embed/embed-demo?theme=dark&chrome=minimal");
      expect(res.status).toBe(200);

      const csp = res.headers.get("content-security-policy");
      expect(csp).toContain("frame-ancestors https://docs.example.com https://app.example.com");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("x-arti-embed-chrome")).toBe("minimal");

      const html = await res.text();
      expect(html).toContain("Hello Embed");
      expect(html).toContain("arti.bridge.v1");
    });

    it("defaults frame-ancestors to * and returns 404 for missing embed slugs", async () => {
      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          shares: new Map([["embed-demo", embedPayload]]),
        }),
      });

      const okRes = await app.request("/embed/embed-demo");
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("content-security-policy")).toContain("frame-ancestors *");
      expect(okRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(okRes.headers.get("x-arti-embed-chrome")).toBe("none");

      const notFoundRes = await app.request("/embed/nonexistent-slug");
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get("content-security-policy")).toContain("frame-ancestors *");
      expect(notFoundRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });
  });

  describe("data & slides renderers (Phase 06)", () => {
    it("renders text/csv with delimiter detection, column stats, and XSS escaping", async () => {
      const tsvPayload: PreviewArtifactPayload = {
        artifactId: "art_csv_1",
        versionNumber: 1,
        title: "Metrics TSV",
        mimeType: "text/csv",
        entrypoint: "metrics.tsv",
        content: [
          "name\tscore\tactive",
          "Alice\t98.5\ttrue",
          "Bob\t72\tfalse",
          "</script><img src=x onerror=alert(1)>\t85\ttrue",
        ].join("\n"),
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_csv_1:1", tsvPayload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_csv_1", versionNumber: 1 });
      const res = await app.request(`/p/art_csv_1/1?token=${encodeURIComponent(token)}&theme=dark`);
      expect(res.status).toBe(200);

      const html = await res.text();
      expect(html).toContain('data-arti-csv-table="true"');
      expect(html).toContain("Delimiter: TAB");
      expect(html).toContain('data-column-name="score" data-column-type="number"');
      expect(html).toContain('data-column-name="active" data-column-type="boolean"');
      expect(html).toContain("Download CSV");
      expect(html).toContain("Download JSON");
      expect(html).not.toContain("</script><img src=x onerror=alert(1)>");
      expect(html).toContain("arti.bridge.v1");
    });

    it("renders application/json tree for valid payloads and parse-error overlay for invalid JSON", async () => {
      const validPayload: PreviewArtifactPayload = {
        artifactId: "art_json_ok",
        versionNumber: 1,
        title: "Config JSON",
        mimeType: "application/json",
        entrypoint: "config.json",
        content: JSON.stringify({ service: "arti", retries: 3, enabled: true, tags: ["a", "b"] }),
      };

      const invalidPayload: PreviewArtifactPayload = {
        artifactId: "art_json_bad",
        versionNumber: 1,
        title: "Broken JSON",
        mimeType: "application/json",
        entrypoint: "broken.json",
        content: '{"service": "arti", "retries": }',
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([
            ["art_json_ok:1", validPayload],
            ["art_json_bad:1", invalidPayload],
          ]),
        }),
      });

      const okToken = await mintPreviewToken({ artifactId: "art_json_ok", versionNumber: 1 });
      const okRes = await app.request(`/p/art_json_ok/1?token=${encodeURIComponent(okToken)}`);
      expect(okRes.status).toBe(200);
      const okHtml = await okRes.text();
      expect(okHtml).toContain('data-arti-json-tree="true"');
      expect(okHtml).toContain("Object (4 keys)");
      expect(okHtml).toContain("Raw JSON");
      expect(okHtml).toContain("arti.bridge.v1");

      const badToken = await mintPreviewToken({ artifactId: "art_json_bad", versionNumber: 1 });
      const badRes = await app.request(`/p/art_json_bad/1?token=${encodeURIComponent(badToken)}`);
      expect(badRes.status).toBe(200);
      const badHtml = await badRes.text();
      expect(badHtml).toContain('data-arti-json-error="true"');
      expect(badHtml).toContain("JSON Parse Error");
      expect(badHtml).toContain("emitError");
    });

    it("renders application/vnd.arti.vega-lite with strict CSP and rejects invalid or external-URL specs", async () => {
      const validChart: PreviewArtifactPayload = {
        artifactId: "art_vega_ok",
        versionNumber: 1,
        title: "Bar Chart",
        mimeType: "application/vnd.arti.vega-lite",
        entrypoint: "chart.vl.json",
        content: JSON.stringify({
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          data: {
            values: [
              { category: "A", amount: 28 },
              { category: "B", amount: 55 },
            ],
          },
          mark: "bar",
          encoding: {
            x: { field: "category", type: "nominal" },
            y: { field: "amount", type: "quantitative" },
          },
        }),
      };

      const externalUrlChart: PreviewArtifactPayload = {
        artifactId: "art_vega_ext",
        versionNumber: 1,
        title: "External URL Chart",
        mimeType: "application/vnd.arti.vega-lite",
        entrypoint: "ext.vl.json",
        content: JSON.stringify({
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          data: { url: "https://evil.example.com/data.json" },
          mark: "bar",
        }),
      };

      const invalidSpecChart: PreviewArtifactPayload = {
        artifactId: "art_vega_bad",
        versionNumber: 1,
        title: "Invalid Chart",
        mimeType: "application/vnd.arti.vega-lite",
        entrypoint: "bad.vl.json",
        content: '{"notAValidSpec": true}',
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([
            ["art_vega_ok:1", validChart],
            ["art_vega_ext:1", externalUrlChart],
            ["art_vega_bad:1", invalidSpecChart],
          ]),
        }),
      });

      const okToken = await mintPreviewToken({ artifactId: "art_vega_ok", versionNumber: 1 });
      const okRes = await app.request(`/p/art_vega_ok/1?token=${encodeURIComponent(okToken)}`);
      expect(okRes.status).toBe(200);
      const csp = okRes.headers.get("content-security-policy");
      expect(csp).toContain("https://cdn.jsdelivr.net");
      expect(csp).toContain("connect-src 'none'");
      const okHtml = await okRes.text();
      expect(okHtml).toContain('data-arti-vega-chart="true"');
      expect(okHtml).toContain("vega-embed");
      expect(okHtml).toContain("Export SVG");
      expect(okHtml).toContain("Export PNG");

      const extToken = await mintPreviewToken({ artifactId: "art_vega_ext", versionNumber: 1 });
      const extRes = await app.request(`/p/art_vega_ext/1?token=${encodeURIComponent(extToken)}`);
      expect(extRes.status).toBe(200);
      const extHtml = await extRes.text();
      expect(extHtml).toContain('data-arti-vega-error="true"');
      expect(extHtml).toContain("emitError");

      const badToken = await mintPreviewToken({ artifactId: "art_vega_bad", versionNumber: 1 });
      const badRes = await app.request(`/p/art_vega_bad/1?token=${encodeURIComponent(badToken)}`);
      expect(badRes.status).toBe(200);
      const badHtml = await badRes.text();
      expect(badHtml).toContain('data-arti-vega-error="true"');
      expect(badHtml).toContain("Vega-Lite Validation Error");
    });

    it("renders text/vnd.slides with frontmatter, slide split, speaker notes, and print CSS", async () => {
      const slidesPayload: PreviewArtifactPayload = {
        artifactId: "art_slides_1",
        versionNumber: 1,
        title: "Fallback Title",
        mimeType: "text/vnd.slides",
        entrypoint: "deck.md",
        content: [
          "---",
          "title: Quarterly Architecture Review",
          "theme: dark",
          "aspectRatio: 4:3",
          "paginate: true",
          "---",
          "# Welcome",
          "",
          "First slide body",
          "<!-- Note: Greet the audience and introduce goals -->",
          "",
          "---",
          "",
          "## Roadmap",
          "",
          "- Phase 06 complete",
          "<script>alert('xss')</script>",
        ].join("\n"),
      };

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_slides_1:1", slidesPayload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_slides_1", versionNumber: 1 });
      const res = await app.request(`/p/art_slides_1/1?token=${encodeURIComponent(token)}`);
      expect(res.status).toBe(200);

      const html = await res.text();
      expect(html).toContain("Quarterly Architecture Review");
      expect(html).toContain('data-theme="dark"');
      expect(html).toContain('data-aspect-ratio="4:3"');
      expect(html).toContain('data-slide-index="0"');
      expect(html).toContain('data-slide-index="1"');
      expect(html).toContain("Greet the audience and introduce goals");
      expect(html).toContain("@media print");
      expect(html).toContain("break-after: page");
      expect(html).not.toContain("<script>alert('xss')</script>");
      expect(html).toContain("arti.bridge.v1");
    });
  });

  describe("exhaustive 11-MIME renderer registry", () => {
    const sampleByMime: Readonly<
      Record<ArtifactMimeType, { entrypoint: string; content: string }>
    > = {
      "application/vnd.arti.react": {
        entrypoint: "App.tsx",
        content: "export default function App() { return <div>React OK</div>; }",
      },
      "text/html": {
        entrypoint: "index.html",
        content: "<h1>HTML OK</h1>",
      },
      "image/svg+xml": {
        entrypoint: "icon.svg",
        content:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
      },
      "text/vnd.mermaid": {
        entrypoint: "flow.mmd",
        content: "graph LR\n  A --> B",
      },
      "text/markdown": {
        entrypoint: "README.md",
        content: "# Markdown OK",
      },
      "text/mdx": {
        entrypoint: "doc.mdx",
        content: "# MDX OK",
      },
      "text/code": {
        entrypoint: "index.ts",
        content: "export const ok = true;",
      },
      "text/csv": {
        entrypoint: "data.csv",
        content: "a,b\n1,2",
      },
      "application/json": {
        entrypoint: "data.json",
        content: '{"ok":true}',
      },
      "application/vnd.arti.vega-lite": {
        entrypoint: "chart.vl.json",
        content: JSON.stringify({
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          data: { values: [{ x: 1, y: 2 }] },
          mark: "point",
          encoding: {
            x: { field: "x", type: "quantitative" },
            y: { field: "y", type: "quantitative" },
          },
        }),
      },
      "text/vnd.slides": {
        entrypoint: "slides.md",
        content: "# Slide 1\n\n---\n\n# Slide 2",
      },
    };

    it("registers and renders every canonical MIME type with HTTP 200", async () => {
      expect(Object.keys(RENDERER_REGISTRY).sort()).toEqual([...ARTIFACT_MIME_TYPES].sort());

      const artifactMap = new Map<string, PreviewArtifactPayload>();
      for (const mimeType of ARTIFACT_MIME_TYPES) {
        const artifactId = `art_all_${mimeType.replace(/[^a-z0-9]/gi, "_")}`;
        const sample = sampleByMime[mimeType];
        artifactMap.set(`${artifactId}:1`, {
          artifactId,
          versionNumber: 1,
          title: `Exhaustive ${mimeType}`,
          mimeType,
          entrypoint: sample.entrypoint,
          content: sample.content,
        });
      }

      const app = createPreviewApp({
        config: baseConfig,
        fetcher: createMockFetcher({ artifacts: artifactMap }),
      });

      for (const mimeType of ARTIFACT_MIME_TYPES) {
        const artifactId = `art_all_${mimeType.replace(/[^a-z0-9]/gi, "_")}`;
        const token = await mintPreviewToken({ artifactId, versionNumber: 1 });
        const res = await app.request(`/p/${artifactId}/1?token=${encodeURIComponent(token)}`);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain("arti.bridge.v1");
        expect(html).toContain("arti:ready");
        expect(html).toContain("arti:error");
        expect(html).not.toContain(token);
        expect(html).not.toContain("is not enabled in the core preview runtime");
        const csp = res.headers.get("content-security-policy");
        expect(csp).toContain("connect-src 'none'");
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      }
    });
  });

  describe("PREVIEW_FRAME_ANCESTORS allowlist and private preview hardening", () => {
    const privatePayload: PreviewArtifactPayload = {
      artifactId: "art_priv_1",
      versionNumber: 1,
      title: "Private MCP Artifact",
      mimeType: "text/markdown",
      entrypoint: "README.md",
      content: "# Private Preview",
    };

    const sharePayload: PreviewArtifactPayload = {
      artifactId: "art_pub_1",
      versionNumber: 1,
      title: "Public Share",
      mimeType: "text/html",
      entrypoint: "index.html",
      content: "<p>Public</p>",
    };

    it("parses comma and whitespace-separated explicit origins and deduplicates with webOrigin", () => {
      const cfg = parsePreviewConfig({
        PREVIEW_PORT: "4001",
        API_ORIGIN: "http://localhost:4000",
        WEB_ORIGIN: "http://localhost:5173/",
        JWT_SECRET: TEST_SECRET,
        PREVIEW_FRAME_ANCESTORS:
          "https://chatgpt.com, https://example.oaiusercontent.com  http://localhost:5173 https://CHATGPT.COM",
      });

      expect(cfg.previewFrameAncestors).toEqual([
        "https://chatgpt.com",
        "https://example.oaiusercontent.com",
        "http://localhost:5173",
      ]);

      expect(buildPrivateFrameAncestors(cfg)).toEqual([
        "http://localhost:5173",
        "https://chatgpt.com",
        "https://example.oaiusercontent.com",
      ]);
    });

    it("accepts narrowly-scoped https://*.<domain> sandbox wildcards and rejects unsafe wildcards or invalid origins", () => {
      const validScoped = parsePreviewConfig({
        PREVIEW_PORT: "4001",
        API_ORIGIN: "http://localhost:4000",
        WEB_ORIGIN: TEST_WEB_ORIGIN,
        JWT_SECRET: TEST_SECRET,
        PREVIEW_FRAME_ANCESTORS:
          "https://chatgpt.com, https://*.web-sandbox.oaiusercontent.com, https://*.claudemcpcontent.com",
      });
      expect(validScoped.previewFrameAncestors).toEqual([
        "https://chatgpt.com",
        "https://*.web-sandbox.oaiusercontent.com",
        "https://*.claudemcpcontent.com",
      ]);

      const invalidInputs = [
        "*",
        "https://*",
        "https://*.com",
        "https://*.localhost",
        "http://*.oaiusercontent.com",
        "https://a.*.oaiusercontent.com",
        "https://*.oaiusercontent.com:8443",
        "https://example.com/*",
        "https://chatgpt.com/path",
        "https://chatgpt.com/",
        "https://chatgpt.com?foo=bar",
        "https://chatgpt.com#section",
        "https://user:pass@chatgpt.com",
        "ftp://chatgpt.com",
        "javascript:alert(1)",
        "'self'",
        "not-a-valid-url",
        "https://chatgpt.com, *",
      ];

      for (const invalid of invalidInputs) {
        expect(() =>
          parsePreviewConfig({
            PREVIEW_PORT: "4001",
            API_ORIGIN: "http://localhost:4000",
            WEB_ORIGIN: TEST_WEB_ORIGIN,
            JWT_SECRET: TEST_SECRET,
            PREVIEW_FRAME_ANCESTORS: invalid,
          }),
        ).toThrow();
      }

      expect(() => validatePreviewFrameAncestorOrigin("https://*.com")).toThrow(/wildcard/i);
      expect(() => validatePreviewFrameAncestorOrigin("http://*.example.com")).toThrow(/wildcard/i);
    });

    it("applies exact frame-ancestors, no-store, no-referrer, and connect-src 'none' on 200 and 400/401/403/404/500 responses", async () => {
      const cfg = parsePreviewConfig({
        PREVIEW_PORT: "4001",
        API_ORIGIN: "http://localhost:4000",
        WEB_ORIGIN: TEST_WEB_ORIGIN,
        JWT_SECRET: TEST_SECRET,
        PREVIEW_FRAME_ANCESTORS: "https://chatgpt.com,https://example.oaiusercontent.com",
        EMBED_FRAME_ANCESTORS: "https://embed-only.example.com",
      });

      const expectedFrameAncestors = `frame-ancestors ${TEST_WEB_ORIGIN} https://chatgpt.com https://example.oaiusercontent.com`;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        const baseFetcher = createMockFetcher({
          artifacts: new Map([["art_priv_1:1", privatePayload]]),
          shares: new Map([["pub-share", sharePayload]]),
        });
        const throwingFetcher: PreviewFetcher = {
          ...baseFetcher,
          async fetchByToken(params) {
            if (params.artifactId === "art_boom") {
              throw new Error(
                `Upstream crash for https://preview.local/p/art_boom/1?token=${params.token}`,
              );
            }
            return baseFetcher.fetchByToken(params);
          },
        };

        const app = createPreviewApp({ config: cfg, fetcher: throwingFetcher });

        const validToken = await mintPreviewToken({ artifactId: "art_priv_1", versionNumber: 1 });
        const missingArtifactToken = await mintPreviewToken({
          artifactId: "art_missing",
          versionNumber: 1,
        });
        const boomToken = await mintPreviewToken({ artifactId: "art_boom", versionNumber: 1 });

        const responses: Array<{ label: string; res: Response; expectedStatus: number }> = [
          {
            label: "200 success",
            res: await app.request(`/p/art_priv_1/1?token=${encodeURIComponent(validToken)}`, {
              headers: {
                Origin: "https://evil.example.com",
                Referer: "https://evil.example.com/page",
              },
            }),
            expectedStatus: 200,
          },
          {
            label: "400 invalid version",
            res: await app.request(
              `/p/art_priv_1/not-a-number?token=${encodeURIComponent(validToken)}`,
            ),
            expectedStatus: 400,
          },
          {
            label: "401 missing token",
            res: await app.request("/p/art_priv_1/1"),
            expectedStatus: 401,
          },
          {
            label: "401 invalid token",
            res: await app.request("/p/art_priv_1/1?token=bad-token"),
            expectedStatus: 401,
          },
          {
            label: "403 mismatched version",
            res: await app.request(`/p/art_priv_1/2?token=${encodeURIComponent(validToken)}`),
            expectedStatus: 403,
          },
          {
            label: "404 not found",
            res: await app.request(
              `/p/art_missing/1?token=${encodeURIComponent(missingArtifactToken)}`,
            ),
            expectedStatus: 404,
          },
          {
            label: "500 unexpected error",
            res: await app.request(`/p/art_boom/1?token=${encodeURIComponent(boomToken)}`),
            expectedStatus: 500,
          },
        ];

        for (const { label, res, expectedStatus } of responses) {
          expect(res.status, label).toBe(expectedStatus);
          const csp = res.headers.get("content-security-policy");
          expect(csp, `${label} CSP`).toContain(expectedFrameAncestors);
          expect(csp, `${label} CSP no evil reflection`).not.toContain("https://evil.example.com");
          expect(csp, `${label} CSP isolated from EMBED_FRAME_ANCESTORS`).not.toContain(
            "https://embed-only.example.com",
          );
          expect(csp, `${label} CSP connect-src`).toContain("connect-src 'none'");
          expect(res.headers.get("cache-control"), `${label} Cache-Control`).toBe("no-store");
          expect(res.headers.get("referrer-policy"), `${label} Referrer-Policy`).toBe(
            "no-referrer",
          );
          expect(res.headers.get("x-content-type-options"), `${label} nosniff`).toBe("nosniff");
          expect(res.headers.get("cross-origin-resource-policy"), `${label} CORP`).toBe(
            "cross-origin",
          );
          expect(res.headers.get("x-robots-tag"), `${label} robots`).toBe("noindex, nofollow");

          const body = await res.text();
          expect(body, `${label} bridge`).toContain("arti.bridge.v1");
          expect(body, `${label} no token leak`).not.toContain(validToken);
          expect(body, `${label} no boom token leak`).not.toContain(boomToken);
          if (expectedStatus === 200) {
            expect(body).toContain("https://chatgpt.com");
            expect(body).toContain("https://example.oaiusercontent.com");
          } else {
            expect(body).toContain("emitError");
          }
        }

        // Verify 500 error log redacted the ?token= credential
        expect(errorSpy).toHaveBeenCalled();
        const logged = errorSpy.mock.calls.map((args) => args.join(" ")).join("\n");
        expect(logged).toContain("token=[REDACTED]");
        expect(logged).not.toContain(boomToken);

        // Verify EMBED_FRAME_ANCESTORS remains isolated to /embed/:slug and /s/:slug is unchanged
        const embedRes = await app.request("/embed/pub-share");
        expect(embedRes.status).toBe(200);
        const embedCsp = embedRes.headers.get("content-security-policy");
        expect(embedCsp).toContain("frame-ancestors https://embed-only.example.com");
        expect(embedCsp).not.toContain("https://chatgpt.com");

        const shareRes = await app.request("/s/pub-share");
        expect(shareRes.status).toBe(200);
        const shareCsp = shareRes.headers.get("content-security-policy");
        expect(shareCsp).toContain("frame-ancestors *");
      } finally {
        errorSpy.mockRestore();
      }
    });

    it("defaults private frame-ancestors to webOrigin only when PREVIEW_FRAME_ANCESTORS is unset", async () => {
      const cfg = parsePreviewConfig({
        PREVIEW_PORT: "4001",
        API_ORIGIN: "http://localhost:4000",
        WEB_ORIGIN: TEST_WEB_ORIGIN,
        JWT_SECRET: TEST_SECRET,
        EMBED_FRAME_ANCESTORS: "*",
      });

      const app = createPreviewApp({
        config: cfg,
        fetcher: createMockFetcher({
          artifacts: new Map([["art_priv_1:1", privatePayload]]),
        }),
      });

      const token = await mintPreviewToken({ artifactId: "art_priv_1", versionNumber: 1 });
      const res = await app.request(`/p/art_priv_1/1?token=${encodeURIComponent(token)}`);
      expect(res.status).toBe(200);
      const csp = res.headers.get("content-security-policy");
      expect(csp).toContain(`frame-ancestors ${TEST_WEB_ORIGIN};`);
      expect(csp).not.toContain("frame-ancestors *");
    });

    it("redacts ?token= and &token= query credentials from logged URLs and text", () => {
      expect(
        redactPreviewTokenFromText(
          "GET https://preview.arti.local/p/art_1/2?token=eyJhbGciOiJIUzI1NiJ9.abc.def&theme=dark",
        ),
      ).toBe("GET https://preview.arti.local/p/art_1/2?token=[REDACTED]&theme=dark");

      expect(
        redactPreviewTokenFromText(
          "https://preview.arti.local/p/art_1/2?theme=dark&token=secret123",
        ),
      ).toBe("https://preview.arti.local/p/art_1/2?theme=dark&token=[REDACTED]");
    });
  });

  describe("binary image assets", () => {
    const ID = "art_img";
    const IMAGE = new Uint8Array([0x00, 0xff, 0xfe, 0x80, 0x0a]);
    const assetToken = (
      over: Partial<AssetTokenClaims> = {},
      secret = baseConfig.jwtSecret,
      now?: number,
    ) =>
      mintAssetToken(
        { artifactId: ID, versionNumber: 1, workspaceId: "ws_test_01", allFiles: false, ...over },
        secret,
        now,
      );
    const asset: PreviewAssetPayload = { bytes: IMAGE, mimeType: "image/avif", sha256: "f00d" };
    const fetcherFor = (payload?: PreviewArtifactPayload): PreviewFetcher =>
      createMockFetcher({
        artifacts: payload === undefined ? new Map() : new Map([[`${ID}:1`, payload]]),
        shares: payload === undefined ? new Map() : new Map([["img-share", payload]]),
        assets: new Map([[`${ID}:1:assets/hero.avif`, asset]]),
      });
    const appFor = (payload?: PreviewArtifactPayload) =>
      createPreviewApp({ config: baseConfig, fetcher: fetcherFor(payload) });

    const page = (
      mimeType: ArtifactMimeType,
      entrypoint: string,
      content: string,
      assetPaths?: readonly string[],
    ): PreviewArtifactPayload => ({
      artifactId: ID,
      versionNumber: 1,
      title: "Images",
      mimeType,
      entrypoint,
      content,
      treeHash: "tree-img",
      assetPaths,
    });

    const REACT_SOURCE = `import hero from "./assets/hero.avif";
export default function App() { return <img src={hero} alt="" />; }`;

    const BASED_CASES: ReadonlyArray<readonly [ArtifactMimeType, string, string]> = [
      ["application/vnd.arti.react", "App.tsx", "export default () => <p>hi</p>;"],
      ["text/mdx", "doc.mdx", "# Doc\n\n![Hero](assets/hero.avif)"],
      ["text/markdown", "README.md", "# Doc\n\n![Hero](assets/hero.avif)"],
      ["text/vnd.slides", "deck.md", "# One\n\n![Hero](assets/hero.avif)\n\n---\n\n# Two"],
    ];

    describe("token path route", () => {
      it("serves raw bytes that a browser may keep, but a shared cache may not", async () => {
        const res = await appFor().request(
          `/p/${ID}/1/t/${await assetToken()}/assets/assets/hero.avif`,
        );
        expect(res.status).toBe(200);
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(IMAGE);
        expect(res.headers.get("content-type")).toBe("image/avif");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      });

      it("keeps one token per window and expires it one window later", async () => {
        const windowMs = ASSET_TOKEN_WINDOW_SECONDS * 1000;
        const start = Math.floor(Date.now() / windowMs) * windowMs;
        const first = await assetToken({}, undefined, start);
        expect(await assetToken({}, undefined, start + windowMs - 1)).toBe(first);
        expect(await assetToken({}, undefined, start + windowMs)).not.toBe(first);
        const status = async (now: number) =>
          (
            await appFor().request(
              `/p/${ID}/1/t/${await assetToken({}, undefined, now)}/assets/assets/hero.avif`,
            )
          ).status;
        expect(await status(start - windowMs)).toBe(200);
        expect(await status(start - 2 * windowMs)).toBe(401);
      });

      it("never hands an asset token to the API, and never opens pages or text with one", async () => {
        const upstream: string[] = [];
        const css: PreviewAssetPayload = { ...asset, mimeType: "text/css" };
        const app = createPreviewApp({
          config: baseConfig,
          fetcher: {
            ...fetcherFor(page("text/html", "index.html", "x", ["assets/hero.avif"])),
            async fetchAssetByToken(params) {
              upstream.push(params.token);
              return css;
            },
          },
        });
        const get = async (path: string) => (await app.request(path)).status;
        const token = await assetToken();
        expect(await get(`/p/${ID}/1?token=${token}`)).toBe(401);
        expect(await get(`/p/${ID}/1/assets/a.css?token=${token}`)).toBe(401);
        expect(await get(`/p/${ID}/1/t/${token}/assets/a.css`)).toBe(403);
        const all = await assetToken({ allFiles: true });
        expect(await get(`/p/${ID}/1/t/${all}/assets/a.css`)).toBe(200);
        expect(upstream).toHaveLength(2);
        for (const sent of upstream) {
          await expect(verifyPreviewCapabilityToken(sent, baseConfig.jwtSecret)).resolves.toEqual({
            artifactId: ID,
            versionNumber: 1,
            workspaceId: "ws_test_01",
          });
        }
      });

      it("rejects bad, expired, and mismatched tokens", async () => {
        const app = appFor();
        const get = async (path: string) => (await app.request(path)).status;
        const expired = await assetToken({}, undefined, 0);
        const pageToken = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
        const forged = await assetToken({}, "another-secret-that-is-at-least-32-bytes-long");
        const otherArtifact = await assetToken({ artifactId: "art_x" });
        const otherVersion = await assetToken({ versionNumber: 2 });

        expect(await get(`/p/${ID}/1/t/nope/assets/assets/hero.avif`)).toBe(401);
        expect(await get(`/p/${ID}/1/t/${expired}/assets/assets/hero.avif`)).toBe(401);
        expect(await get(`/p/${ID}/1/t/${pageToken}/assets/assets/hero.avif`)).toBe(401);
        expect(await get(`/p/${ID}/1/t/${forged}/assets/assets/hero.avif`)).toBe(401);
        expect(await get(`/p/${ID}/1/t/${otherArtifact}/assets/assets/hero.avif`)).toBe(403);
        expect(await get(`/p/${ID}/1/t/${otherVersion}/assets/assets/hero.avif`)).toBe(403);
        // A valid query token must not rescue a bad path token.
        const valid = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
        expect(await get(`/p/${ID}/1/t/nope/assets/assets/hero.avif?token=${valid}`)).toBe(401);
      });

      it("blocks path traversal", async () => {
        const app = appFor();
        const token = await assetToken();
        for (const path of ["%252e%252e/secret", "..%5csecret", "a%2f..%2f..%2fsecret"]) {
          const res = await app.request(`/p/${ID}/1/t/${token}/assets/${path}`);
          expect(res.status, path).toBe(400);
        }
      });

      it("never logs the path token", async () => {
        const token = await assetToken();
        const url = `http://localhost/p/${ID}/1/t/${token}/assets/assets/hero.avif`;
        expect(redactPreviewTokenFromText(`GET ${url}?x=1`)).toBe(
          `GET http://localhost/p/${ID}/1/t/[REDACTED]/assets/assets/hero.avif?x=1`,
        );

        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
          const app = createPreviewApp({
            config: baseConfig,
            fetcher: {
              ...fetcherFor(),
              async fetchAssetByToken() {
                throw new Error(`Boom at ${url}`);
              },
            },
          });
          const res = await app.request(url);
          expect(res.status).toBe(500);
          expect(await res.text()).not.toContain(token);
          const logged = errorSpy.mock.calls.flat().join("\n");
          expect(logged).toContain("/t/[REDACTED]/assets/");
          expect(logged).not.toContain(token);
        } finally {
          errorSpy.mockRestore();
        }
      });
    });

    describe("<base> and CSP", () => {
      for (const [mimeType, entrypoint, content] of BASED_CASES) {
        it(`adds them for ${mimeType} only when the version has assets`, async () => {
          const token = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
          const load = async (assetPaths: readonly string[] | undefined, path: string) => {
            const res = await appFor(page(mimeType, entrypoint, content, assetPaths)).request(path);
            expect(res.status).toBe(200);
            return {
              html: await res.text(),
              csp: res.headers.get("content-security-policy") ?? "",
            };
          };

          const privatePage = await load(["assets/hero.avif"], `/p/${ID}/1?token=${token}`);
          const baseTag = `<base href="/p/${ID}/1/t/${await assetToken()}/assets/" />`;
          expect(privatePage.html).not.toContain(token);
          expect(privatePage.html.split("<base ").length).toBe(2);
          expect(privatePage.html).toContain(baseTag);
          expect(privatePage.html.indexOf(baseTag)).toBeLessThan(
            privatePage.html.indexOf("<style"),
          );
          expect(privatePage.html).toContain(
            `<script nonce="${extractCspNonce(privatePage.csp)}">(function () {\n  "use strict";\n  document.addEventListener("click"`,
          );
          expect(privatePage.csp).toContain("base-uri 'self'");
          expect(privatePage.csp).toContain("img-src 'self' data: blob: https:");

          for (const path of ["/s/img-share", "/embed/img-share"]) {
            const shared = await load(["assets/hero.avif"], path);
            expect(shared.html).toContain('<base href="/s/img-share/assets/" />');
            expect(shared.csp).toContain("base-uri 'self'");
          }

          const stripNonce = (html: string) => html.replace(/nonce="[^"]+"/g, "");
          const none = await load([], `/p/${ID}/1?token=${token}`);
          const unset = await load(undefined, `/p/${ID}/1?token=${token}`);
          expect(none.html).not.toContain("<base");
          expect(none.html).not.toContain('a[href^="#"]');
          expect(none.html).not.toContain("exportBases");
          expect(none.html).not.toContain(token);
          expect(none.csp).toContain("base-uri 'none'");
          expect(stripNonce(none.html)).toBe(stripNonce(unset.html));
        });
      }

      it("points the HTML renderer's base at the token path only when there are assets", async () => {
        const token = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
        const load = async (assetPaths: readonly string[]) => {
          const payload = page(
            "text/html",
            "index.html",
            '<img src="assets/hero.avif">',
            assetPaths,
          );
          return (await appFor(payload).request(`/p/${ID}/1?token=${token}`)).text();
        };
        const withAssets = await load(["assets/hero.avif"]);
        expect(withAssets).toContain(
          `<base href="/p/${ID}/1/t/${await assetToken({ allFiles: true })}/assets/">`,
        );
        expect(withAssets).not.toContain('a[href^="#"]');
        const without = await load([]);
        expect(without).toContain(`<base href="/p/${ID}/1/assets/">`);
        expect(without).not.toContain(token);
      });

      it("keeps base-uri 'none' for other types and for compile errors", async () => {
        const token = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
        for (const payload of [
          page("application/json", "data.json", "{}", ["assets/hero.avif"]),
          page("application/vnd.arti.react", "App.tsx", "export default (", ["assets/hero.avif"]),
        ]) {
          const res = await appFor(payload).request(`/p/${ID}/1?token=${token}`);
          expect(res.headers.get("content-security-policy")).toContain("base-uri 'none'");
          expect(await res.text()).not.toContain("<base");
        }
      });

      it("strips author <base> tags from Markdown and slides, including malformed ones", () => {
        const nested = `${"<ba".repeat(14)}<base>${"se>".repeat(13)}se href="/x/">`;
        for (const html of [
          '<base href="https://evil.example/">',
          "<BASE/href=//evil.example>",
          `<base x' href="/_arti/">`,
          "<p>a</p><base href=/_arti/ ",
          nested,
        ]) {
          expect(sanitizeHtmlFragment(html), html).not.toMatch(/<\/?base(?:[\s/>]|$)/i);
        }
        const benign = '<h1 id="a">T</h1><p><img src="assets/hero.avif" alt="x"></p>';
        expect(sanitizeHtmlFragment(benign)).toBe(benign);
      });

      it("removes the token-bearing base from HTML exports", () => {
        const token = "header.payload.signature";
        const baseHtml = `<base href="/p/${ID}/1/t/${token}/assets/">`;
        const listeners: Array<(event: unknown) => void> = [];
        const posted: Array<Record<string, unknown>> = [];
        const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
        const documentStub = {
          readyState: "complete",
          documentElement: {
            outerHTML: `<html><head>${baseHtml}</head><body>ok</body></html>`,
            setAttribute() {},
            getAttribute: () => null,
            getBoundingClientRect: () => ({ width: 1, height: 1 }),
            classList: { toggle() {} },
          },
          querySelector: () => null,
          querySelectorAll: () => [{ outerHTML: baseHtml }],
          addEventListener() {},
        };
        const windowStub: Record<string, unknown> = {
          parent,
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            if (type === "message") listeners.push(fn);
          },
          dispatchEvent() {},
        };
        const script = buildBridgeScript({
          targetOrigin: TEST_WEB_ORIGIN,
          artifactId: ID,
          versionNumber: 1,
          stripAssetBaseOnExport: true,
        });
        new Function("window", "document", "console", script)(windowStub, documentStub, {});
        for (const listener of listeners) {
          listener({
            source: parent,
            origin: TEST_WEB_ORIGIN,
            data: {
              protocol: "arti.bridge.v1",
              type: "arti:request-export",
              artifactId: ID,
              versionNumber: 1,
              requestId: "r1",
              format: "html",
            },
          });
        }
        const result = posted.find((message) => message.type === "arti:export-result");
        expect(result?.data).toBe("<!DOCTYPE html>\n<html><head></head><body>ok</body></html>");
      });
    });

    describe("HttpPreviewFetcher", () => {
      const NOW = "2026-12-11T19:00:00.000Z";
      const files = (entrypoint: string) => [
        { path: entrypoint, mimeType: "text/plain" },
        { path: "assets/hero.avif", mimeType: "image/avif" },
        { path: "notes.png.txt", mimeType: "text/plain" },
      ];

      for (const mimeType of [
        "application/vnd.arti.react",
        "text/mdx",
        "text/markdown",
        "text/html",
      ] as const) {
        it(`lists but never downloads assets for ${mimeType}`, async () => {
          const requested: string[] = [];
          const fetchFn = (async (input: string | URL | Request) => {
            const url = String(input);
            requested.push(url);
            if (url.includes("/files/")) {
              return new Response("text body", { headers: { "content-type": "text/plain" } });
            }
            return Response.json({
              artifact: { id: ID, title: "T", mimeType, entrypoint: "main" },
              version: { versionNumber: 1, treeHash: "tree" },
              files: files("main"),
            });
          }) as typeof fetch;
          const fetcher = new HttpPreviewFetcher({ apiOrigin: "http://api", fetchFn });
          const payload = await fetcher.fetchByToken({
            artifactId: ID,
            versionNumber: 1,
            token: "t",
          });
          expect(payload?.assetPaths).toEqual(["assets/hero.avif"]);
          expect(Object.keys(payload?.files ?? {})).not.toContain("assets/hero.avif");
          expect(requested.some((url) => url.includes("hero.avif"))).toBe(false);
        });
      }

      it("does the same for public shares", async () => {
        const sha = "a".repeat(64);
        const ulid = "01JQ0000000000000000000000";
        const versionId = `ver_${ulid}`;
        const artifactId = `art_${ulid}`;
        const requested: string[] = [];
        const meta = {
          share: {
            id: `shr_${ulid}`,
            slug: "slug",
            artifactId,
            pinnedVersionId: null,
            expiresAt: null,
            revokedAt: null,
            createdAt: NOW,
          },
          artifact: {
            id: artifactId,
            workspaceId: `wks_${ulid}`,
            ownerId: null,
            title: "Shared",
            description: null,
            mimeType: "application/vnd.arti.react",
            entrypoint: "App.tsx",
            visibility: "public",
            tags: [],
            latestVersionNumber: 1,
            latestVersionId: versionId,
            forkedFromArtifactId: null,
            forkedFromVersionId: null,
            deletedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          version: {
            id: versionId,
            artifactId,
            versionNumber: 1,
            parentVersionId: null,
            treeHash: sha,
            changeSummary: null,
            totalBytes: 5,
            fileCount: 3,
            createdBy: null,
            createdAt: NOW,
          },
          files: files("App.tsx").map((file) => ({
            ...file,
            versionId,
            blobSha256: sha,
            sizeBytes: 5,
          })),
        };
        const fetchFn = (async (input: string | URL | Request) => {
          const url = String(input);
          requested.push(url);
          return url.includes("/files/") ? new Response("text body") : Response.json(meta);
        }) as typeof fetch;
        const fetcher = new HttpPreviewFetcher({ apiOrigin: "http://api", fetchFn });
        const payload = await fetcher.fetchByShareSlug("slug");
        expect(payload?.assetPaths).toEqual(["assets/hero.avif"]);
        expect(Object.keys(payload?.files ?? {}).sort()).toEqual(["App.tsx", "notes.png.txt"]);
        expect(requested.some((url) => url.includes("hero.avif"))).toBe(false);
      });
    });

    it("compiles React image imports to token-free relative URLs shared across viewers", async () => {
      const app = appFor(
        page("application/vnd.arti.react", "App.tsx", REACT_SOURCE, ["assets/hero.avif"]),
      );
      const scripts: string[] = [];
      for (const workspaceId of ["ws_1", "ws_2"]) {
        const token = await mintPreviewToken({ artifactId: ID, versionNumber: 1, workspaceId });
        const html = await (await app.request(`/p/${ID}/1?token=${token}`)).text();
        const script = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
        expect(script).toContain('\\"assets/hero.avif\\"');
        expect(script).not.toContain(token);
        expect(html).not.toContain(token);
        // The base tag is the only place the asset token appears.
        expect(html.split(await assetToken({ workspaceId })).length).toBe(2);
        scripts.push(script);
      }
      expect(scripts[0]).toBe(scripts[1]);
    });

    it("tells the author how to upload a missing image", async () => {
      const token = await mintPreviewToken({ artifactId: ID, versionNumber: 1 });
      const app = appFor(page("application/vnd.arti.react", "App.tsx", REACT_SOURCE, []));
      const html = await (await app.request(`/p/${ID}/1?token=${token}`)).text();
      expect(html).toContain("data-arti-diagnostic-overlay");
      expect(html).toContain("create_artifact_asset_upload_ticket");
    });
  });
});

function customCspHasBlob(csp: string): boolean {
  return csp.includes("blob:");
}
