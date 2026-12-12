# 001 — Arti MVP Product Specification

**Status:** Draft product direction; implementation not started  
**Owner:** edicury  
**Updated:** 2026-12-11

## 1. Product vision
**arti** is an open-source, self-hostable-first (with hosted cloud later), agent-agnostic "Claude Artifact" platform. Any AI agent — Claude, Cursor, Codex, Antigravity, Windsurf, OpenCode, LangGraph/CrewAI, or shell-only agents — can create, update, inspect, version, and share rich interactive artifacts via MCP (Streamable HTTP + stdio), MCP Apps (`ui://` SEP-1865), CLI, REST API, or `curl`, guided by a cross-agent `SKILL.md` package.

Humans view, iterate, diff, export, and share those artifacts in a fast Web Studio or embed them inline inside MCP Apps–capable hosts, with untrusted code executing exclusively on a dedicated, isolated preview origin.

## 2. Non-negotiable principles
1. **Strict preview-origin isolation:** Untrusted artifact code never executes on the Web Studio or API origin. All interactive rendering occurs on a dedicated sandboxed preview origin with strict CSP.
2. **Agent-agnostic parity:** Every core artifact operation (create, update, inspect, version, publish, fork) works identically across MCP (HTTP & stdio), CLI (`--json` / stdin), and REST API (`curl`). No agent vendor lock-in.
3. **Immutable versioned snapshots:** Updating an artifact appends a new immutable version backed by content-addressed SHA-256 blobs. Prior versions are never silently overwritten and remain diffable and restorable.
4. **Self-hostable first, single-command `pnpm dev`, cloud-ready by design:** Running `pnpm dev` from the monorepo root boots all services (`api`, `preview`, `web`, `mcp`, `inspector`) with full capabilities out of the box using `AUTH_MODE=local`, embedded PGlite, and Local FS storage (zero external Docker/cloud services required); swapping to `AUTH_MODE=multi-user`, PostgreSQL, and S3/R2 requires configuration only, not code forks.
5. **Deterministic, pinned runtimes:** React/TSX and rich renderers compile against a version-pinned runtime manifest (`@/components/ui/*`, Tailwind v4, `lucide-react`, `recharts`, `framer-motion`, `d3`) so an artifact rendered today renders identically later.
6. **Closed-loop agent verification:** Agents can visually and programmatically verify their own output via `inspect_artifact` (console errors, uncaught exceptions, DOM bounds, PNG screenshot) without human copy-paste debugging.
7. **Graceful streaming degradation:** During live SSE artifact creation, incomplete syntax never blanks a working preview; the Studio retains the last valid frame until the next clean compile.
8. **Zero silent secrets or telemetry:** Self-hosted instances phone home to nothing by default; API keys, tokens, and session credentials are hashed/protected and never leaked into preview iframes or logs.

## 3. Personas and entry points
- **AI Agents (Primary producers):** Coding and general-purpose agents connecting via Streamable HTTP MCP (`/mcp`), thin stdio proxy (`npx @arti/mcp`), standalone CLI (`npx @arti/cli`), or REST/curl, guided by `skills/arti/SKILL.md`.
- **Builders & Developers (Studio users):** Inspect agent-generated artifacts, edit code/files live, compare versions, debug runtime console output, export bundles, and share links.
- **Viewers & Stakeholders (Consumers):** Open shared/unlisted/public links in a distraction-free Share Viewer or inline inside MCP Apps hosts, interact with charts/slides/apps, and optionally fork/remix.
- **Self-Host Operators:** Deploy `arti` locally (single command / Docker Compose) or for a team (`AUTH_MODE=multi-user` + Postgres + S3/R2 + wildcard preview origin).

## 4. MVP functional requirements

### FR-01 Artifact lifecycle & multi-file virtual filesystem
- Create, read, update, archive, and soft-delete artifacts with title, description, primary MIME-like artifact type, entrypoint path, tags, and metadata.
- Support both single-file artifacts (inline `content` shorthand) and multi-file virtual filesystems (`files[]` with POSIX relative paths, e.g., `App.tsx`, `components/Chart.tsx`, `data.json`).
- Store file contents as content-addressed SHA-256 blobs via `StorageAdapter` (Local FS default; S3/R2 compatible) to deduplicate unchanged files across versions and forks.
- Enforce deterministic path normalization, size limits, and file-count caps.

### FR-02 Immutable versioning, diffing & rollback
- Every create or update produces a monotonically numbered immutable `ArtifactVersion` (`v1`, `v2`, ...) with optional commit/change summary, author/agent attribution, and parent version reference.
- Support targeted updates (full file set replacement or patch/upsert of specific paths) without re-uploading unchanged blobs.
- Retrieve any historical version, compute unified/side-by-side diffs between any two versions, and restore an older version by creating a new head version (never rewriting history).

### FR-03 Supported artifact types & rich rendering
Support the following 9 MVP MIME-like artifact types through a shared type registry:

| Artifact Type | Primary Renderer / Capabilities |
|---|---|
| `application/vnd.arti.react` | Single- & multi-file TSX/JSX, Tailwind v4, pre-bundled `@/components/ui/*` shadcn primitives, `lucide-react`, `recharts`, `framer-motion`, `d3` |
| `text/html` | Sandboxed HTML/CSS/JS document |
| `image/svg+xml` | Sanitized static SVG or sandboxed interactive SVG with pan/zoom |
| `text/vnd.mermaid` | Mermaid diagrams with `securityLevel: 'strict'`, pan/zoom, SVG/PNG export |
| `text/markdown` & `text/mdx` | `remark`/`rehype` + KaTeX math + Shiki code blocks; MDX via React compiler |
| `text/code` | Syntax-highlighted code (Shiki/CodeMirror) with language metadata and copy/download |
| `text/csv` & `application/json` | Virtualized, sortable/filterable TanStack Table + auto-charting view |
| `application/vnd.arti.vega-lite` | Vega-Lite interactive data visualizations |
| `text/vnd.slides` | Markdown/React slide deck with fullscreen presenter mode, keyboard navigation, and speaker notes |

### FR-04 Sandboxed preview origin & runtime isolation
- Serve all executable/interactive previews from `apps/preview` on a separate origin (`:4001` or `*.arti.local` in self-host; `<id>.arti-usercontent.com` in cloud).
- Embed previews in `apps/web` and MCP Apps hosts via sandboxed `<iframe>` with strict CSP, typed `postMessage` bridge (ready, resize, console capture, runtime errors, theme sync), and zero access to Studio cookies, `localStorage`, or API tokens.

### FR-05 React/TSX VFS compilation & pre-bundled UI runtime
- Compile single- and multi-file TSX/JSX in `packages/compiler` using Sucrase / `esbuild-wasm` with relative VFS imports (`./components/...`, `@/...`).
- Generate deterministic import maps pinned to `esm.sh` for allowlisted packages and resolve pre-bundled `@/components/ui/*` shadcn primitives without requiring external npm installs at render time.
- Surface structured compile diagnostics (file, line, column, message) to both the Studio UI and calling agents.

### FR-06 Live streaming creation & partial compilation
- Expose an SSE endpoint (`GET /v1/artifacts/:id/stream`) and streaming write endpoints so agents can push incremental content/file chunks while generating an artifact.
- Debounce partial compiles in the Studio preview; retain the last cleanly compiled frame if an in-progress chunk has transient syntax errors, and commit a finalized immutable version on stream completion.

### FR-07 Web Studio, Share Viewer, Version Diff & Export
- **Dashboard:** Browse, search, filter by type/tag/visibility, and manage artifacts with generated OG preview thumbnails.
- **Studio (`/a/:id`):** Split/tabbed code editor + live preview, multi-file tree, version selector, viewport presets (desktop/tablet/mobile), captured console/error drawer, and share/export controls.
- **Share Viewer (`/s/:slug`):** Distraction-free full-bleed viewer with theme toggle, view-source drawer, export, and fork/remix action.
- **Version Diff:** Inspect text diffs across files between any two versions alongside preview toggle.
- **Export:** Download artifact as standalone self-contained HTML (where applicable), multi-file ZIP archive, PNG screenshot, or PDF document.

### FR-08 Sharing, visibility, unlisted links & fork/remix lineage
- Visibility levels per artifact: `private` (owner only), `unlisted` (accessible via high-entropy share slug), and `public` (discoverable/accessible via share slug).
- Share links can pin to a specific version (`v3`) or track the latest head version, and can be revoked/rotated by the owner.
- Authenticated users (or local user) can fork/remix any accessible artifact, preserving `forkedFromArtifactId` and `forkedFromVersion` lineage without mutating the source.

### FR-09 Authentication, dual auth modes, API keys & OAuth 2.1
- **`AUTH_MODE=local` (default):** Zero-login single-user mode for local/solo self-hosting, with optional static API key (`ARTI_LOCAL_API_KEY`) for agent/network protection.
- **`AUTH_MODE=multi-user`:** Full user accounts with Argon2id password hashing, short-lived JWT access tokens, rotating `HttpOnly` refresh cookies, scoped personal Bearer API keys (`artifacts:read`, `artifacts:write`, `artifacts:inspect`, `artifacts:publish`), and OAuth 2.1 Resource Server (RFC 9728 Protected Resource Metadata, PKCE S256, CIMD with DCR fallback) for remote MCP clients.

### FR-10 MCP server & MCP Apps inline UI
- **`apps/mcp`:** Stateless Streamable HTTP MCP server (`/mcp`) exposing tools (`create_artifact`, `update_artifact`, `get_artifact`, `list_artifacts`, `inspect_artifact`, `publish_artifact`, `fork_artifact`, `delete_artifact`) and resources.
- **`packages/mcp-stdio`:** Thin `stdio` NPM CLI (`npx @arti/mcp`) proxying MCP calls to a local or remote `arti` server using Bearer API key or OAuth.
- **MCP Apps (`ui://arti/viewer`, SEP-1865):** Return interactive `ui://` resource references alongside tool results so MCP Apps–capable hosts render artifacts inline in chat, with fallback URLs for text-only hosts.

### FR-11 Headless Playwright inspector & OG thumbnails / PDF
- **`apps/inspector`:** Isolated Playwright (Chromium) worker that loads a rendered artifact from `apps/preview` in an ephemeral context and returns structured diagnostics: console logs/warnings/errors, uncaught page exceptions, root DOM bounding box & overflow metrics, and a PNG screenshot.
- Generate cached `1200×630` `og:image` thumbnails on publish/update and on-demand PDF exports.

### FR-12 Standalone CLI, Cross-agent `SKILL.md` & self-hosting packaging
- **`packages/cli` (`npx @arti/cli`):** Shell-friendly commands (`create`, `update`, `get`, `list`, `inspect`, `publish`, `fork`, `export`) supporting stdin piping and `--json` machine-readable output.
- **`skills/arti`:** Cross-agent `SKILL.md` (`agentskills.io` / `npx skills add`) with `references/`, `assets/`, and `scripts/arti-cli.sh` teaching any agent when and how to use `arti`.
- **Self-hosting:** Official multi-service Docker Compose (`api`, `preview`, `web`, `mcp`, `inspector`, `postgres`), single-command local dev via PGlite + Local FS, and documented reverse-proxy/TLS configuration for wildcard preview origins and S3/R2 cloud storage.

## 5. Out of scope for MVP
- Real-time multi-user collaborative CRDT editing (simultaneous cursors/OT in Studio).
- Arbitrary server-side code execution, persistent backend containers, or full WebContainer/Firecracker sandboxes inside artifacts.
- Hosted cloud billing, subscriptions, usage metering, or multi-org RBAC / team workspaces.
- Public social discovery feed, comments, likes, or marketplace rankings.
- Native iOS/Android mobile apps (responsive web viewer only).

## 6. Acceptance outcomes
- An AI agent (via MCP HTTP, `npx @arti/mcp`, `npx @arti/cli`, or `curl`) creates a multi-file React + shadcn + Recharts artifact and receives a live Studio URL, preview URL, and `ui://arti/viewer` resource.
- Updating the artifact appends `v2` without mutating `v1`; only changed files write new SHA-256 blobs; Studio shows an accurate diff and can restore `v1` as `v3`.
- Calling `inspect_artifact` on an artifact with a runtime error returns the exact console error, stack trace, and screenshot; after the agent fixes the code, `inspect_artifact` reports zero errors and valid DOM bounds.
- Executing malicious JavaScript inside a `text/html` or `application/vnd.arti.react` artifact cannot read Studio cookies, `localStorage`, or API credentials due to preview-origin isolation and strict CSP.
- An agent streaming a React artifact over SSE renders incremental updates in the Studio without flashing blank screens on incomplete JSX syntax.
- A shared unlisted link renders in the distraction-free Share Viewer with a valid `og:image` preview card, exports cleanly to PNG/PDF/ZIP, and can be forked with preserved lineage.
- Running `arti` with `AUTH_MODE=local` + PGlite + Local FS requires zero login or external services; switching to `AUTH_MODE=multi-user` + Postgres + S3/R2 enforces per-user ownership, scoped API keys, and OAuth 2.1 for MCP clients.
