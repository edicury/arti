import { sha256Hex } from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { describe, expect, it } from "vitest";
import {
  buildImportMap,
  COMPILER_VERSION,
  compileArtifact,
  computeCompileCacheKey,
  getShadcnModuleSource,
  MemoryLruCompileCache,
  PINNED_PACKAGES,
  REACT_VERSION,
  SHADCN_THEME_CSS,
  SHADCN_VIRTUAL_MODULES,
  StorageBackedCompileCache,
  scanImportSpecifiers,
} from "./index.js";

describe("@arti/compiler", () => {
  describe("Tier 1: Sucrase fast path", () => {
    it("compiles a single-file TSX artifact in <50ms with pinned React 19 import map", async () => {
      const code = `
import { useState } from "react";
import { Sparkles } from "lucide-react";

export default function App() {
  const [count, setCount] = useState<number>(0);
  return (
    <div className="p-4">
      <Sparkles className="w-4 h-4" />
      <button type="button" onClick={() => setCount((c) => c + 1)}>
        Count: {count}
      </button>
    </div>
  );
}
`;
      const result = await compileArtifact({
        files: { "App.tsx": code },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("single-file-v1"),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.tier).toBe("sucrase");
      expect(result.cacheHit).toBe(false);
      expect(result.durationMs).toBeLessThan(50);
      expect(result.css).toBe("");
      expect(result.js).toContain("react/jsx-runtime");
      expect(result.js).not.toContain(": number");
      expect(result.importMap.react).toBe(`https://esm.sh/react@${REACT_VERSION}`);
      expect(result.importMap["react/jsx-runtime"]).toBe(
        `https://esm.sh/react@${REACT_VERSION}/jsx-runtime`,
      );
      expect(result.importMap["react-dom/client"]).toBe(
        `https://esm.sh/react-dom@${REACT_VERSION}/client?deps=react@${REACT_VERSION}`,
      );
      expect(result.importMap["lucide-react"]).toBe(
        `https://esm.sh/lucide-react@${PINNED_PACKAGES["lucide-react"]}?deps=react@${REACT_VERSION},react-dom@${REACT_VERSION}`,
      );
    });
  });

  describe("Tier 2: esbuild-wasm hermetic VFS bundler", () => {
    it("bundles multi-file VFS with relative .tsx, .css, and .json imports", async () => {
      const result = await compileArtifact({
        files: {
          "src/App.tsx": `
import "./styles.css";
import { Greeting } from "./Greeting";
import config from "./config.json";

export default function App() {
  return <Greeting title={config.title} />;
}
`,
          "src/Greeting.tsx": `
export function Greeting({ title }: { title: string }) {
  return <h1 className="hero-title">{title}</h1>;
}
`,
          "src/styles.css": `.hero-title { color: rebeccapurple; font-weight: 700; }`,
          "src/config.json": JSON.stringify({ title: "Hello Arti VFS" }),
        },
        entrypoint: "src/App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("multi-file-v1"),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.tier).toBe("esbuild-wasm");
      expect(result.cacheHit).toBe(false);
      expect(result.js).toContain("Hello Arti VFS");
      expect(result.js).toContain("hero-title");
      expect(result.css).toContain("rebeccapurple");
      expect(result.importMap.react).toBe(`https://esm.sh/react@${REACT_VERSION}`);
    });

    it("bundles multi-file VFS importing .md and .txt files via esbuild text loader", async () => {
      const overviewMd = "# System Overview\n\nThis spec is imported directly as text.";
      const notesTxt = "Plain text appendix notes.";
      const result = await compileArtifact({
        files: {
          "App.tsx": `
import overview from "./spec/01-overview.md";
import notes from "./spec/notes.txt";

export default function App() {
  return (
    <article>
      <pre>{overview}</pre>
      <p>{notes}</p>
    </article>
  );
}
`,
          "spec/01-overview.md": overviewMd,
          "spec/notes.txt": notesTxt,
        },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("multi-file-md-txt-v1"),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.tier).toBe("esbuild-wasm");
      expect(result.js).toContain("# System Overview");
      expect(result.js).toContain("This spec is imported directly as text.");
      expect(result.js).toContain("Plain text appendix notes.");
    });

    it("returns a structured diagnostic when a relative VFS import does not exist", async () => {
      const result = await compileArtifact({
        files: {
          "App.tsx": `
import { Missing } from "./does-not-exist";
export default function App() { return <Missing />; }
`,
        },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("missing-vfs-import"),
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.diagnostics.length).toBeGreaterThan(0);
      const diag = result.diagnostics[0];
      expect(diag).toBeDefined();
      expect(diag?.message).toContain("./does-not-exist");
      expect(diag?.line).toBeGreaterThanOrEqual(1);
      expect(diag?.column).toBeGreaterThanOrEqual(1);
    });
  });

  describe("shadcn/ui virtual modules & import map", () => {
    it("resolves @/components/ui/button and @/lib/utils in import map", async () => {
      const code = `
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function App() {
  return <Button className={cn("px-4", "py-2")}>Click me</Button>;
}
`;
      const result = await compileArtifact({
        files: { "App.tsx": code },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("shadcn-v1"),
        uiBaseUrl: "https://preview.arti.local/_arti/ui",
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.tier).toBe("sucrase");
      expect(result.importMap["@/components/ui/button"]).toBe(
        "https://preview.arti.local/_arti/ui/button.js",
      );
      expect(result.importMap["@/lib/utils"]).toBe("https://preview.arti.local/_arti/ui/utils.js");
    });

    it("provides ESM sources for all 23 shadcn virtual modules and theme CSS", () => {
      expect(SHADCN_VIRTUAL_MODULES).toHaveLength(23);
      expect(SHADCN_VIRTUAL_MODULES).toContain("utils");
      expect(SHADCN_VIRTUAL_MODULES).toContain("button");
      expect(SHADCN_VIRTUAL_MODULES).toContain("tooltip");

      for (const mod of SHADCN_VIRTUAL_MODULES) {
        const src = getShadcnModuleSource(mod);
        expect(src, `expected source for ${mod}`).not.toBeNull();
        expect(src?.includes("export")).toBe(true);
      }

      expect(getShadcnModuleSource("button.js")).not.toBeNull();
      expect(getShadcnModuleSource("nonexistent-widget")).toBeNull();
      expect(SHADCN_THEME_CSS).toContain(":root");
      expect(SHADCN_THEME_CSS).toContain(".dark");
      expect(SHADCN_THEME_CSS).toContain('[data-theme="dark"]');
      expect(SHADCN_THEME_CSS).toContain("--background");
    });
  });

  describe("MDX compilation", () => {
    it("compiles single-file text/mdx to ESM", async () => {
      const mdx = `
import { Badge } from "@/components/ui/badge";

# Hello MDX

This is **interactive** <Badge>Beta</Badge>.
`;
      const result = await compileArtifact({
        files: { "index.mdx": mdx },
        entrypoint: "index.mdx",
        mimeType: "text/mdx",
        treeHash: sha256Hex("mdx-single-v1"),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.js).toContain("Hello MDX");
      expect(result.importMap["@/components/ui/badge"]).toBe("/_arti/ui/badge.js");
      expect(result.importMap["react/jsx-runtime"]).toBe(
        `https://esm.sh/react@${REACT_VERSION}/jsx-runtime`,
      );
    });

    it("bundles text/mdx that imports a local VFS component", async () => {
      const result = await compileArtifact({
        files: {
          "index.mdx": `
import { Callout } from "./Callout";

# Docs

<Callout text="Bundled via VFS" />
`,
          "Callout.tsx": `
export function Callout({ text }: { text: string }) {
  return <aside>{text}</aside>;
}
`,
        },
        entrypoint: "index.mdx",
        mimeType: "text/mdx",
        treeHash: sha256Hex("mdx-multi-v1"),
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.tier).toBe("esbuild-wasm");
      expect(result.js).toContain("Bundled via VFS");
    });
  });

  describe("Syntax error diagnostics", () => {
    it("reports line, column, file, message, and snippet on Sucrase syntax errors", async () => {
      const badCode = [
        'import React from "react";',
        "export default function Broken() {",
        "  const x = (",
        "  return <div>{x}</div>;",
        "}",
      ].join("\n");

      const result = await compileArtifact({
        files: { "Broken.tsx": badCode },
        entrypoint: "Broken.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("broken-syntax"),
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.diagnostics.length).toBeGreaterThan(0);
      const diag = result.diagnostics[0];
      expect(diag?.file).toBe("Broken.tsx");
      expect(diag?.line).toBeGreaterThanOrEqual(3);
      expect(diag?.column).toBeGreaterThanOrEqual(1);
      expect(diag?.message.length).toBeGreaterThan(0);
      expect(diag?.snippet).toBeDefined();
    });
  });

  describe("Allowlist and denylist enforcement", () => {
    it("blocks packages on denylist with a diagnostic", async () => {
      const code = `
import axios from "axios";
export default function App() { return <div>{String(Boolean(axios))}</div>; }
`;
      const result = await compileArtifact({
        files: { "App.tsx": code },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("denylist-v1"),
        denylist: ["axios"],
      });

      expect(result.ok).toBe(false);
      if (result.ok) return;

      expect(result.diagnostics[0]?.message).toContain("axios");
      expect(result.diagnostics[0]?.line).toBe(2);
    });

    it("blocks packages not in allowlist while permitting allowed packages and React", async () => {
      const blockedResult = await compileArtifact({
        files: {
          "App.tsx": `import lodash from "lodash";\nexport default function App() { return <div>{String(Boolean(lodash))}</div>; }`,
        },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("allowlist-block"),
        allowlist: ["lucide-react"],
      });
      expect(blockedResult.ok).toBe(false);
      if (!blockedResult.ok) {
        expect(blockedResult.diagnostics[0]?.message).toContain("lodash");
      }

      const allowedResult = await compileArtifact({
        files: {
          "App.tsx": `import { Check } from "lucide-react";\nexport default function App() { return <Check />; }`,
        },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("allowlist-ok"),
        allowlist: ["lucide-react"],
      });
      expect(allowedResult.ok).toBe(true);
    });

    it("scanImportSpecifiers ignores comments and extracts static/dynamic imports", () => {
      const specs = scanImportSpecifiers(`
// import fake from "commented-out";
/* import fake2 from "block-commented"; */
import React from "react";
export { Button } from "@/components/ui/button";
const lazy = () => import("date-fns/format");
`);
      expect(specs).toEqual(["react", "@/components/ui/button", "date-fns/format"]);

      const map = buildImportMap(specs);
      expect(map["date-fns/format"]).toBe(
        `https://esm.sh/date-fns@${PINNED_PACKAGES["date-fns"]}/format?deps=react@${REACT_VERSION},react-dom@${REACT_VERSION}`,
      );
    });
  });

  describe("Binary image assets", () => {
    const APP = `import "./styles.css";
import hero from "./assets/my hero.avif";
import logo from "@/assets/logo.png";
export default () => <><img src={hero} alt="" /><img src={logo} alt="" /></>;`;

    it("resolves relative and @/ image imports to encoded VFS-root-relative URLs", async () => {
      const result = await compileArtifact({
        files: {
          "src/App.tsx": APP,
          "src/styles.css": `.a { background: url(./assets/logo.png); }
.b { background: url("../shared/bg.webp?v=1"); }
.c { background: url(assets/logo.png); }
.d { background: url("assets/my%20hero.avif"); }`,
        },
        assetPaths: ["src/assets/my hero.avif", "src/assets/logo.png", "shared/bg.webp"],
        entrypoint: "src/App.tsx",
        mimeType: "application/vnd.arti.react",
        treeHash: sha256Hex("assets-v1"),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.tier).toBe("esbuild-wasm");
      expect(result.js).toContain('"src/assets/my%20hero.avif"');
      expect(result.js).toContain('"src/assets/logo.png"');
      expect(result.css.match(/url\([^)]*\)/g)).toEqual([
        "url(src/assets/logo.png)",
        "url(shared/bg.webp?v=1)",
        "url(src/assets/logo.png)",
        "url(src/assets/my%20hero.avif)",
      ]);
      expect(Object.keys(result.importMap).some((key) => key.includes("assets"))).toBe(false);
    });

    it("supports MDX image imports and leaves Markdown image paths alone", async () => {
      const result = await compileArtifact({
        files: {
          "doc.mdx":
            'import hero from "./assets/hero.avif"\n\n<img src={hero} />\n\n![Alt](assets/inline.png)',
        },
        assetPaths: ["assets/hero.avif", "assets/inline.png"],
        entrypoint: "doc.mdx",
        mimeType: "text/mdx",
        treeHash: sha256Hex("mdx-assets-v1"),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.js).toContain('"assets/hero.avif"');
      expect(result.js).toContain('"assets/inline.png"');
    });

    it("explains how to upload an image that is not in the version", async () => {
      for (const spec of ["./assets/missing.avif", "@/assets/missing.avif"]) {
        const result = await compileArtifact({
          files: { "App.tsx": `import x from "${spec}";\nexport default () => <img src={x} />;` },
          assetPaths: ["assets/hero.avif"],
          entrypoint: "App.tsx",
          mimeType: "application/vnd.arti.react",
          treeHash: sha256Hex("missing-asset"),
        });
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.diagnostics[0]).toMatchObject({ file: "App.tsx", line: 1 });
        expect(result.diagnostics[0]?.message).toContain('"assets/missing.avif"');
        expect(result.diagnostics[0]?.message).toContain("create_artifact_asset_upload_ticket");
      }
    });

    it("separates cache entries by asset paths, even with the same treeHash", async () => {
      const cache = new MemoryLruCompileCache();
      const compile = (assetPaths?: readonly string[]) =>
        compileArtifact(
          {
            files: {
              "src/App.tsx":
                'import x from "@/a.png";\nexport default () => <img src={x} alt="" />;',
            },
            assetPaths,
            entrypoint: "src/App.tsx",
            mimeType: "application/vnd.arti.react",
            treeHash: "weak-hash",
          },
          { cache },
        );
      const fromRoot = await compile(["a.png"]);
      const fromSrc = await compile(["src/a.png"]);
      expect(fromRoot.ok && fromRoot.js).toContain('"a.png"');
      expect(fromSrc.ok && !fromSrc.cacheHit && fromSrc.js).toContain('"src/a.png"');
      expect((await compile()).ok).toBe(false);
      const again = await compile(["a.png"]);
      expect(again.ok && again.cacheHit).toBe(true);

      const base = { treeHash: "t", importMap: {}, mimeType: "m", entrypoint: "e" };
      const key = computeCompileCacheKey(base);
      expect(computeCompileCacheKey({ ...base, assetPaths: [] })).toBe(key);
      expect(computeCompileCacheKey({ ...base, assetPaths: ["a", "b"] })).toBe(
        computeCompileCacheKey({ ...base, assetPaths: ["b", "a"] }),
      );
      expect(computeCompileCacheKey({ ...base, assetPaths: ["a"] })).not.toBe(key);
    });
  });

  describe("Content-addressed compilation cache", () => {
    it("serves repeated compilations from MemoryLruCompileCache with cacheHit: true", async () => {
      const cache = new MemoryLruCompileCache({ maxEntries: 16 });
      const input = {
        files: {
          "App.tsx": `export default function App() { return <div>Cached {${JSON.stringify(COMPILER_VERSION)}}</div>; }`,
        },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react" as const,
        treeHash: sha256Hex("cache-test-v1"),
      };

      const first = await compileArtifact(input, { cache });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.cacheHit).toBe(false);
      expect(cache.size).toBe(1);

      const second = await compileArtifact(input, { cache });
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.cacheHit).toBe(true);
      expect(second.js).toBe(first.js);
      expect(second.css).toBe(first.css);
      expect(second.importMap).toEqual(first.importMap);
    });

    it("persists and reloads compiled output via StorageBackedCompileCache", async () => {
      const blobs = new Map<string, Uint8Array>();
      const keyIndex = new Map<string, string>();
      const encoder = new TextEncoder();

      const fakeStorage: StorageAdapter = {
        async putBlob(content) {
          const bytes = typeof content === "string" ? encoder.encode(content) : content;
          const sha256 = sha256Hex(bytes);
          const created = !blobs.has(sha256);
          blobs.set(sha256, bytes);
          return { sha256, sizeBytes: bytes.byteLength, created };
        },
        async getBlob(sha256) {
          return blobs.get(sha256) ?? null;
        },
        async getBlobStream() {
          return null;
        },
        async headBlob(sha256) {
          const found = blobs.get(sha256);
          return found !== undefined
            ? { exists: true, sizeBytes: found.byteLength }
            : { exists: false };
        },
        async deleteBlob(sha256) {
          blobs.delete(sha256);
        },
        async healthcheck() {
          return { ok: true, driver: "local" };
        },
      };

      const writerCache = new StorageBackedCompileCache(fakeStorage, {
        persistBlobSha256: (key, sha) => {
          keyIndex.set(key, sha);
        },
      });

      const input = {
        files: { "App.tsx": `export default function App() { return <p>Persisted</p>; }` },
        entrypoint: "App.tsx",
        mimeType: "application/vnd.arti.react" as const,
        treeHash: sha256Hex("storage-cache-v1"),
      };

      const first = await compileArtifact(input, { cache: writerCache });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.cacheHit).toBe(false);

      // Fresh cache instance with cold L1, resolving blob hash from external index
      const readerCache = new StorageBackedCompileCache(fakeStorage, {
        resolveBlobSha256: (key) => keyIndex.get(key) ?? null,
      });

      const second = await compileArtifact(input, { cache: readerCache });
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.cacheHit).toBe(true);
      expect(second.js).toBe(first.js);
    });
  });
});
