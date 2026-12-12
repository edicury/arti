# Phase 05 — React/TSX compiler, VFS bundler, and shadcn/ui runtime

**Status:** ✅ COMPLETE
**Dependencies:** 01 (Storage), 04 (Sandboxed preview origin and core renderers).
**Type:** Compiler & VFS bundler package (`packages/compiler`), pre-bundled shadcn/ui virtual module registry, Tailwind v4 preview runtime, and `application/vnd.arti.react` + interactive `text/mdx` integration in `apps/preview`.
**Execution:** main thread = `packages/compiler` (Sucrase fast path, `esbuild-wasm` VFS plugin, `esm.sh` import-map generator, content-addressed cache, structured diagnostics); subagent A = pre-bundled shadcn/ui virtual module kit (`@/components/ui/*`, `@/lib/utils`) + `apps/preview` React/MDX mount harness, ErrorBoundary, and tests.

## Scope
- **`packages/compiler` two-tier compilation pipeline**:
  - **Tier 1 (Sucrase fast path)**: Single-file JSX/TSX/TS artifacts with no relative local imports compile via `sucrase` in <15 ms to ESM targeting `react-jsx`.
  - **Tier 2 (`esbuild-wasm` VFS bundler)**: Multi-file VFS artifacts (relative `./`, `../`, alias `@/` imports, `.css` imports, `.json` imports) bundle via `esbuild-wasm` with a custom `arti-vfs` plugin reading strictly from the version's in-memory file map.
  - **MDX compilation**: Compiles `text/mdx` via `@mdx-js/mdx` into JSX then feeds into the React pipeline so MDX artifacts can import local VFS components and `@/components/ui/*`.
- **Import Maps & `esm.sh` external resolution**:
  - Bare npm specifiers (e.g. `react`, `react-dom/client`, `lucide-react`, `recharts`, `clsx`, `tailwind-merge`, `framer-motion`, `date-fns`) are marked external during bundling and mapped via `<script type="importmap">` to pinned `esm.sh` URLs (react/react-dom pinned to React 19 with `?deps=react@19,react-dom@19` to prevent duplicate React instances).
  - Configurable `ESM_CDN_URL` (default `https://esm.sh`) + optional package allowlist/denylist for locked-down self-hosted deployments.
- **Pre-bundled shadcn/ui virtual modules & Tailwind v4 runtime**:
  - Virtual module registry served from `/_arti/ui/*` and mapped in the import map for `@/lib/utils` (`cn`) and `@/components/ui/*`: `accordion`, `alert`, `avatar`, `badge`, `button`, `card`, `checkbox`, `dialog`, `dropdown-menu`, `input`, `label`, `progress`, `scroll-area`, `select`, `separator`, `sheet`, `slider`, `switch`, `table`, `tabs`, `textarea`, `tooltip`.
  - Tailwind v4 CSS runtime + Arti design tokens CSS variables (`--background`, `--foreground`, `--primary`, `--muted`, `--border`, `--radius`, etc.) synchronized with `arti:set-theme` (`light` / `dark` class on `<html>`).
- **Content-addressed build cache**:
  - Cache key: `sha256(versionTreeHash + compilerVersion + importMapHash)`.
  - Pluggable cache backend: in-memory LRU + optional `StorageAdapter` persistence (`compiled/<cacheKey>.json`) so repeated previews of immutable versions serve in <5 ms.
- **Structured diagnostics & runtime error boundary (`apps/preview`)**:
  - Compile errors return `{ ok: false, diagnostics: [{ file, line, column, message, snippet }] }` rendered in a clean diagnostic overlay and emitted via `arti:error`.
  - React mount harness auto-detects `export default`, or named `App` / `Component`, wraps root in an `ErrorBoundary`, and forwards runtime errors + console output over the `postMessage` bridge.
- **Out of scope:** Server-side Node.js code execution inside artifacts, arbitrary npm native binary builds, persistent user-installed `node_modules`.

## Core invariants
1. **Single React instance**: All external `esm.sh` packages and pre-bundled `@/components/ui/*` modules share the exact same pinned React 19 module entry in the import map.
2. **Hermetic VFS**: `esbuild-wasm` never accesses the host filesystem; every resolution is either in the artifact's VFS map, a registered virtual module (`@/components/ui/*`, `@/lib/utils`), or an external import-map specifier.
3. **Deterministic caching**: Identical `(treeHash, compilerVersion, importMapHash)` produces byte-identical compiled output.
4. **Actionable errors**: Syntax, missing-import, and runtime render errors always surface exact file/line/column info to both the preview pane and the Studio console.

## Data model / API surface
- **`packages/compiler` exports**:
  - `compileArtifact(input: CompileInput): Promise<CompileResult>`
    - `CompileInput`: `{ files: Record<string, string>; entrypoint: string; mimeType: 'application/vnd.arti.react' | 'text/mdx'; treeHash: string; cdnBaseUrl?: string }`
    - `CompileResult`: `{ ok: true; js: string; css: string; importMap: Record<string, string>; tier: 'sucrase' | 'esbuild-wasm'; durationMs: number; cacheHit: boolean } | { ok: false; diagnostics: CompilerDiagnostic[] }`
  - `SHADCN_VIRTUAL_MODULES`: manifest of supported `@/components/ui/*` modules + pre-built ESM bundle emitter.
- **`apps/preview` additions**:
  - `GET /_arti/ui/:module.js` — serves pre-bundled shadcn/ui virtual modules with `Cache-Control: public, max-age=31536000, immutable`.
  - React & MDX renderer branch in `GET /p/:artifactId/:version` and `GET /s/:slug` injecting the generated `<script type="importmap">`, compiled CSS, and React mount bootstrap.

## Tasks
- [x] Implement `packages/compiler` Sucrase fast-path compiler and AST/regex import scanner to detect single-file vs multi-file VFS routing.
- [x] Implement `esbuild-wasm` bundler with hermetic `arti-vfs` plugin supporting `.ts/.tsx/.js/.jsx/.css/.json` and `@/` alias resolution.
- [x] Implement `esm.sh` import-map generator (React 19 pinning, `?deps=` dedup, `ESM_CDN_URL` override, optional allowlist) and MDX compiler hook.
- [x] Build the pre-bundled shadcn/ui virtual module kit (`@/components/ui/*` + `@/lib/utils`) and Tailwind v4 CSS theme variables bundle.
- [x] Add content-addressed compilation cache (in-memory LRU + `StorageAdapter` backing) and structured `CompilerDiagnostic` formatter.
- [x] Wire `application/vnd.arti.react` and interactive `text/mdx` into `apps/preview` with `ErrorBoundary`, default/named export detection, and `postMessage` error/console forwarding.
- [x] Write unit & integration tests: Sucrase fast path (<50 ms in CI), multi-file VFS with relative + CSS + JSON imports, `@/components/ui/button` virtual module resolution, syntax error diagnostics, cache hit verification, and `apps/preview` React HTML output inspection.
- [x] Run verification gates and record output in `.phase-status/05.done`.

## Verification gates
- `pnpm --filter @arti/compiler typecheck`
- `pnpm --filter @arti/compiler test`
- `pnpm --filter @arti/preview test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/05.done`.
