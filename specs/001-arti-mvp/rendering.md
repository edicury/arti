# Artifact Rendering, Compilation & Runtime Contracts

This document specifies the rendering pipeline, virtual filesystem (VFS) compiler, runtime library manifest, `postMessage` bridge, SSE streaming behavior, and headless inspection contracts.

## 1. Artifact type registry
`packages/shared` defines the canonical MIME-like type registry. Every artifact declares one primary `type` and an `entrypoint` file path (defaulting per type when omitted).

| Artifact Type | Default Entry | Compiler / Renderer | Interactive | Export Formats |
|---|---|---|---|---|
| `application/vnd.arti.react` | `App.tsx` | `packages/compiler` (Sucrase / `esbuild-wasm`) + React 19 + Tailwind v4 | Yes | PNG, PDF, HTML, ZIP |
| `text/html` | `index.html` | Direct sandboxed HTML/CSS/JS document | Yes | PNG, PDF, HTML, ZIP |
| `image/svg+xml` | `diagram.svg` | Sanitized static SVG (default) or sandboxed interactive SVG + pan/zoom | Optional | SVG, PNG, PDF |
| `text/vnd.mermaid` | `diagram.mmd` | Mermaid (`securityLevel: 'strict'`) + pan/zoom controls | Pan/Zoom | SVG, PNG, PDF |
| `text/markdown` | `README.md` | `remark` / `rehype` + KaTeX + Shiki syntax highlighting | Links/TOC | HTML, PDF, PNG, MD |
| `text/mdx` | `doc.mdx` | MDX → JSX → `packages/compiler` React 19 + KaTeX + Shiki | Yes | PNG, PDF, HTML, ZIP |
| `text/code` | `main.<ext>` | Shiki / CodeMirror read-only viewer with language metadata + line numbers | Copy/Search | Raw file, PNG, ZIP |
| `text/csv` | `data.csv` | Virtualized TanStack Table (sort/filter/search) + auto-charting (Recharts) | Yes | CSV, JSON, PNG, PDF |
| `application/json` | `data.json` | Virtualized tree/table viewer (TanStack Table for arrays) + auto-charting | Yes | JSON, CSV, PNG, PDF |
| `application/vnd.arti.vega-lite` | `chart.vl.json` | `vega-embed` / Vega-Lite v5 interactive visualization | Yes | SVG, PNG, PDF, JSON |
| `text/vnd.slides` | `slides.md` | Markdown/React slide deck, fullscreen presenter mode, keyboard nav, speaker notes | Yes | PDF, PNG, HTML, ZIP |

## 2. Multi-file VFS & content-addressed resolution
- Every `ArtifactVersion` contains an ordered manifest of `ArtifactFile` records: `{ path, sha256, sizeBytes, mimeType }`.
- Paths are POSIX-normalized relative paths without leading `/`, `..`, or null bytes (e.g., `App.tsx`, `components/MetricCard.tsx`, `styles.css`, `data/sales.json`).
- Maximum MVP limits (configurable via env): 64 files per version, 5 MiB per file, 20 MiB total per version.
- Blobs are immutable and addressed by `sha256` in `packages/storage`. Compiled bundles may be cached in memory or storage keyed by `(manifestHash, compilerVersion, runtimeManifestVersion)`.

## 3. React/TSX compilation pipeline (`packages/compiler`)
```text
VFS Files (App.tsx, components/*, *.css, *.json)
  │
  ├─► Fast Path (single-file TSX, no relative imports) ──► Sucrase (TSX → ESM)
  │
  └─► Multi-File Path (relative/alias imports, MDX) ────► esbuild-wasm (VFS plugin)
                                                               │
                                                               ▼
                                             Compiled ESM Bundle + CSS + Source Map
                                                               │
                                                               ▼
                                          apps/preview HTML Shell + Import Map (esm.sh)
                                          + Pre-bundled @/components/ui/* + Tailwind v4
```

### Compiler rules
- **JSX transform:** React 19 automatic JSX runtime (`react/jsx-runtime`).
- **Entrypoint contract:** Default export of `entrypoint` (or named `App` fallback) is mounted into `#arti-root` inside an ErrorBoundary that forwards caught render errors to the host bridge.
- **Path aliases:**
  - `./*` and `../*` resolve strictly within the artifact's VFS (supporting `.tsx`, `.ts`, `.jsx`, `.js`, `.json`, `.css`, and `/index.*`).
  - `@/components/ui/*` resolves to the pre-bundled shadcn/ui virtual module manifest (no VFS copy required, though a VFS file at that exact path overrides the built-in primitive).
  - `@/lib/utils` resolves to the built-in `cn(...)` (`clsx` + `tailwind-merge`) helper.
- **Pinned runtime library manifest (`packages/shared`):**
  - Pre-bundled / pinned via deterministic `esm.sh` import map (with exact semver pins):
    - `react`, `react-dom`, `react/jsx-runtime`
    - `@/components/ui/*` (Button, Card, Badge, Input, Label, Select, Tabs, Table, Dialog, Sheet, Tooltip, Popover, Accordion, Alert, Progress, Slider, Switch, Checkbox, Separator, ScrollArea, Avatar, Skeleton)
    - `lucide-react`
    - `recharts`
    - `framer-motion`
    - `d3`
    - `clsx`, `tailwind-merge`, `class-variance-authority`, `date-fns`
  - External npm imports outside the allowlist fail compilation with an actionable error listing allowed packages (unless operator explicitly enables arbitrary `esm.sh` resolution in self-host config).
- **Tailwind v4:** Loaded in the preview shell with CSS variables synchronized to the host's light/dark theme tokens. Custom `.css` files in the VFS are injected after base styles.
- **Diagnostics:** Compile errors return structured `{ file, line, column, message, snippet }` so both the Studio UI and AI agents can fix exact lines.

## 4. Non-React renderers
- **`text/html`:** Rendered directly in the isolated preview origin with an injected lightweight bridge shim (`<script>` capturing `console.*`, `window.onerror`, `unhandledrejection`, and `ResizeObserver`) prepended before user scripts.
- **`image/svg+xml`:**
  - Static mode (default): sanitized with DOMPurify (stripping `<script>`, `on*` handlers, `javascript:` URIs) and wrapped in a pan/zoom viewer.
  - Interactive mode (explicit metadata flag `interactive: true`): rendered inside the full sandboxed preview iframe with strict CSP.
- **`text/vnd.mermaid`:** Rendered client-side on `apps/preview` with `mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme })`, zoom/pan controls, and raw SVG export.
- **`text/markdown` & `text/mdx`:**
  - `text/markdown`: `remark-parse` + `remark-gfm` + `remark-math` → `rehype-katex` + `rehype-shiki` + `rehype-sanitize`.
  - `text/mdx`: Compiled via `@mdx-js/mdx` into JSX and executed through the React/TSX pipeline so interactive shadcn/Recharts components work inside prose.
- **`text/code`:** Shiki syntax highlighting (or CodeMirror read-only view for large files > 2,000 lines), language badge from `metadata.language` or file extension, wrap toggle, copy button, and line-number anchors.
- **`text/csv` & `application/json`:**
  - Tabular data (CSV or JSON array of objects) renders in a virtualized TanStack Table with column sorting, search, type inference, and an **Auto-Chart** tab (bar, line, area, scatter via Recharts inferred from numeric/date/categorical columns).
  - Arbitrary nested JSON renders in a collapsible virtualized JSON tree with path copy and search.
- **`application/vnd.arti.vega-lite`:** Validated against Vega-Lite v5 schema and rendered with `vega-embed` (Canvas/SVG renderer, hover tooltips, responsive container sizing, theme-aware palette).
- **`text/vnd.slides`:**
  - Splits Markdown on `---` slide delimiters (or renders exported `slides[]` array in React slide mode).
  - Supports `ArrowLeft`/`ArrowRight`/`Space` navigation, `F` fullscreen presenter mode, `S` speaker notes drawer (from `<!-- notes: ... -->` blocks), slide overview grid, and 16:9 responsive scaling.

## 5. Preview host ↔ iframe bridge (`postMessage`)
All communication between `apps/web` (or MCP Apps host) and `apps/preview` uses a versioned, origin-checked `postMessage` envelope:

```ts
type BridgeEnvelope = {
  protocol: "arti.bridge.v1";
  artifactId: string;
  version: number;
  type:
    | "arti:ready"          // preview → host: runtime mounted
    | "arti:resize"         // preview → host: { width, height }
    | "arti:console"        // preview → host: { level, args, timestamp }
    | "arti:runtime-error"  // preview → host: { message, stack, source, line, column }
    | "arti:compile-error"  // preview → host: { diagnostics[] }
    | "arti:theme-sync"     // host → preview: { theme: "light" | "dark" }
    | "arti:hot-update";    // host → preview: { streamSeq, compiledBundle }
};
```

- Both sides validate `event.origin` against the configured preview/studio allowlist before processing any message.
- Console payloads are safely serialized (circular-reference safe, truncated at 16 KiB per entry, max 200 entries buffered per load).

## 6. Live streaming & partial compilation (SSE)
- Agents open a streaming session (`POST /v1/artifacts/:id/stream/start`), push file deltas/chunks (`POST /v1/artifacts/:id/stream/chunk`), and finalize (`POST /v1/artifacts/:id/stream/finish`).
- Clients subscribe via `GET /v1/artifacts/:id/stream` (SSE events: `stream:start`, `stream:chunk`, `stream:compile-ok`, `stream:compile-error`, `stream:committed`, `stream:aborted`).
- **Debounced partial compile:** Compilation triggers at most every `250ms` during active streaming.
- **Last-good-frame retention:** If an intermediate chunk fails to parse/compile (e.g., unclosed JSX tag), the Studio updates the code editor live and shows a subtle "Streaming…" badge while keeping the previous valid preview frame mounted.
- On `stream:committed`, the finalized VFS is persisted as a new immutable `ArtifactVersion` and a final clean render is triggered.

## 7. Headless inspection & export contracts (`apps/inspector`)
- **`inspect_artifact(artifactId, version?, viewport?)`** loads the artifact from `apps/preview` inside an isolated Playwright Chromium context (`default viewport: 1280×800`, configurable) and returns:
  - `ok: boolean` (`true` when zero compile errors, zero uncaught exceptions, zero `console.error`, and non-empty rendered DOM)
  - `compileErrors[]`: structured compiler diagnostics
  - `console[]`: captured `{ level, text }` entries
  - `pageErrors[]`: uncaught exceptions with stack traces
  - `dom`: `{ rootWidth, rootHeight, scrollWidth, scrollHeight, hasHorizontalOverflow, textLength }`
  - `screenshot`: PNG blob reference + base64/URL (for multimodal agents)
  - `timingMs`: load + settle duration
- **`og:image` thumbnail:** Headless capture at `1200×630` (2× DPR optional), stored as a content-addressed blob linked to `ArtifactVersion`, served with immutable cache headers for social/link previews.
- **Exports:**
  - **PNG:** Headless Chromium screenshot at requested viewport/DPR.
  - **PDF:** Headless Chromium `page.pdf()` (slides export one slide per landscape page).
  - **Standalone HTML:** Single-file HTML bundle with inlined compiled JS/CSS and pinned import map.
  - **ZIP:** Raw VFS source files + `manifest.json` (`arti` metadata, type, version, runtime manifest).

## 8. Golden rendering tests
Phase 04–06 and Phase 12 must maintain deterministic fixture tests covering:
1. Multi-file `application/vnd.arti.react` using `@/components/ui/card`, `lucide-react`, and `recharts`.
2. React artifact with intentional syntax error (verifies structured `compileErrors[]`) and runtime `throw` (verifies ErrorBoundary + `arti:runtime-error`).
3. `text/html` script attempting `window.parent.document` access (verifies `SecurityError` blocked by sandbox/origin).
4. `image/svg+xml` containing `<script>` and `onload=` (verifies DOMPurify strips executable nodes in static mode).
5. `text/vnd.mermaid` containing HTML injection payload (verifies `securityLevel: 'strict'` neutralizes it).
6. `text/markdown` with GFM tables, KaTeX math, and Shiki code blocks; `text/mdx` embedding a Recharts component.
7. `text/csv` (10,000 rows) virtualized render + auto-chart; `application/vnd.arti.vega-lite` bar chart.
8. `text/vnd.slides` 5-slide deck with speaker notes and PDF export pagination.
9. SSE streaming sequence with broken mid-stream TSX verifying last-good-frame retention and final immutable commit.
