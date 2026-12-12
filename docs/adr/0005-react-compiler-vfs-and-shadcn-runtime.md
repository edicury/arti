# ADR-0005: React/TSX Compiler VFS, Import Maps, and shadcn/ui Runtime

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

LLM-generated React/TSX and MDX artifacts frequently use TypeScript, Tailwind CSS, `lucide-react`, `recharts`, and `@/components/ui/*` shadcn/ui primitives across multiple files. Running `npm install` + Vite/Webpack per artifact inside containers introduces multi-second cold starts, heavy operational cost, and supply-chain risk. `arti` needs sub-second, deterministic compilation that works identically during live SSE streaming, Studio editing, and isolated preview rendering.

## Decision

1. **Dual-Engine VFS Compiler (`packages/compiler`):**
   - **Fast Path (Sucrase):** Single-file TSX artifacts with no relative/alias VFS imports compile directly via Sucrase (TSX → ESM using React 19 automatic JSX runtime `react/jsx-runtime`) for minimal latency during live SSE streaming.
   - **Multi-File Path (`esbuild-wasm`):** Multi-file artifacts (relative `./*` / `../*` imports, `.css`/`.json` imports, alias overrides, or `text/mdx` via `@mdx-js/mdx`) bundle in-memory through an `esbuild-wasm` VFS plugin.
   - **Caching:** Compiled ESM + CSS + source map outputs are keyed by `(manifestHash, compilerVersion, runtimeManifestVersion)`.
2. **Pre-Bundled shadcn/ui Virtual Modules & Tailwind v4:**
   - `@/components/ui/*` resolves to a pre-bundled virtual module manifest covering core primitives (`Button`, `Card`, `Badge`, `Input`, `Label`, `Select`, `Tabs`, `Table`, `Dialog`, `Sheet`, `Tooltip`, `Popover`, `Accordion`, `Alert`, `Progress`, `Slider`, `Switch`, `Checkbox`, `Separator`, `ScrollArea`, `Avatar`, `Skeleton`). A VFS file at the exact same path overrides the built-in module.
   - `@/lib/utils` resolves to the built-in `cn(...)` (`clsx` + `tailwind-merge`) helper.
   - Tailwind v4 runs in the preview shell with CSS variables synced to host light/dark theme tokens; VFS `.css` files inject after base styles.
3. **Pinned `esm.sh` Import Map & Allowlist:**
   - `packages/shared` owns the pinned runtime manifest with exact semver versions for `react`, `react-dom`, `react/jsx-runtime`, `lucide-react`, `recharts`, `framer-motion`, `d3`, `clsx`, `tailwind-merge`, `class-variance-authority`, and `date-fns`.
   - `apps/preview` emits a deterministic `<script type="importmap">` targeting `https://esm.sh` (or an operator-configured self-hosted mirror for offline/air-gapped deployments). Unlisted npm imports fail compilation with an actionable diagnostic listing allowed packages unless arbitrary `esm.sh` resolution is explicitly opted in.
4. **Structured Diagnostics & ErrorBoundary:** Compile errors return `{ file, line, column, message, snippet }`. The default export of `entrypoint` (or named `App` fallback) mounts inside an ErrorBoundary that forwards runtime exceptions via `arti:runtime-error`.

## Consequences

- **Positive:** Sub-second cold compiles without per-artifact `npm install`; idiomatic LLM-generated shadcn/Tailwind TSX works out of the box; air-gapped self-hosters can point the import map at a local vendor mirror.
- **Negative:** Artifacts relying on unlisted npm packages require either inlining code or operator opt-in; upgrading pinned runtime libraries requires bumping `runtimeManifestVersion` to invalidate cached bundles.

## Invariants

1. `packages/compiler` performs pure VFS compilation with zero network calls or database access, producing identical output in `apps/preview`, `apps/web`, and tests.
2. Relative imports (`./*`, `../*`) resolve strictly inside the artifact's normalized VFS; path escapes fail compilation.
3. All third-party runtime dependencies in the default allowlist are exact-semver pinned in `packages/shared`.
4. During live SSE streaming, partial compiles are debounced (`>= 250ms`) and compile failures retain the last good rendered frame.
