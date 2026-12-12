# Arti — Technical Architecture Plan

**Status:** Proposed architecture for implementation; no deployment.

## 1. Stack
- **API (`apps/api`):** Hono (Node 22+) + `@hono/zod-openapi`, Core REST `/v1/*`, SSE `/v1/artifacts/:id/stream`, Auth/OAuth 2.1, optional mounted `/mcp`.
- **Preview Origin (`apps/preview`):** Dedicated Node/Hono isolated preview server (`:4001` / `*.arti.local` in self-host; `<id>.arti-usercontent.com` in cloud) serving compiled/sandboxed artifact runtimes with strict CSP.
- **Web Studio (`apps/web`):** Vite + React 19 + TanStack Router + TanStack Query + Tailwind v4 + shadcn/ui (Dashboard, Studio, Share Viewer, Version Diff, Settings).
- **MCP Server (`apps/mcp`):** Stateless Streamable HTTP MCP server (`/mcp`) + MCP Apps `ui://arti/viewer` resource (SEP-1865).
- **Headless Inspector (`apps/inspector`):** Isolated Playwright (Chromium) worker for `inspect_artifact` (console/exceptions/DOM bounds/PNG) and `og:image`/PDF export.
- **Persistence (`packages/db`):** Drizzle ORM + PostgreSQL schema + PGlite local driver + SQL migrations.
- **Blob Storage (`packages/storage`):** `StorageAdapter` interface with Local FS (default) and S3/R2 cloud adapter, content-addressed by SHA-256.
- **Compiler (`packages/compiler`):** Shared Sucrase / `esbuild-wasm` VFS compiler, `esm.sh` import map generator, and pre-bundled `@/components/ui/*` shadcn virtual module manifest.
- **Agent Distribution:** `packages/mcp-stdio` (`npx @arti/mcp`), `packages/cli` (`npx @arti/cli`), and `skills/arti` (`SKILL.md` + `references/` + `assets/` + `scripts/arti-cli.sh`).
- **Workspace & Quality:** `pnpm` workspaces + `Turborepo` + strict `TypeScript` + `Biome` + `Vitest`.

## 2. Monorepo layout
```text
apps/
  api/               Hono REST (/v1/*), SSE streaming, Auth/OAuth 2.1, optional /mcp mount
  preview/           Dedicated isolated preview origin (:4001 / *.arti.local / <id>.arti-usercontent.com)
  web/               Vite + React 19 Studio, Share Viewer, Version Diff, Dashboard, Settings
  mcp/               Stateless Streamable HTTP MCP server (/mcp) + MCP Apps ui://arti/viewer
  inspector/         Isolated Playwright (Chromium) worker for inspect_artifact, og:image, PDF
packages/
  shared/            Zod schemas, MIME-like artifact type registry, error codes, runtime manifest
  db/                Drizzle ORM schema, PostgreSQL + PGlite drivers, migrations
  storage/           StorageAdapter (Local FS + S3/R2) with content-addressed SHA-256 blobs
  compiler/          Sucrase / esbuild-wasm VFS compiler, esm.sh import map, pre-bundled shadcn/ui
  mcp-stdio/         Thin stdio NPM CLI (npx @arti/mcp) proxying to local/remote API
  cli/               Standalone CLI (npx @arti/cli) for shell-only agents (--json, stdin)
skills/
  arti/              Cross-agent SKILL.md (agentskills.io) + references/ + assets/ + scripts/arti-cli.sh
specs/
  README.md
  001-arti-mvp/
    spec.md plan.md rendering.md security.md design.md tasks.md
    contracts/       OpenAPI, SSE, MCP tool/resource, CLI JSON contracts
    tasks/           Executable phase breakdown (00–14)
```

## 3. Domain entities
- **Identity & Auth:** `User`, `Session`, `RefreshToken`, `ApiKey`, `OAuthClient`, `OAuthAuthorizationCode`, `OAuthToken`.
- **Artifacts & VFS:** `Artifact`, `ArtifactVersion`, `ArtifactFile`, `Blob` (SHA-256 primary key, byte size, content hash, storage key).
- **Sharing & Lineage:** `ShareLink` (slug, visibility, pinned version or latest, revocation timestamp), `ForkLink` (`forkedFromArtifactId`, `forkedFromVersion`).
- **Streaming:** `StreamSession` (in-progress draft state, sequence cursor, expiry, commit target).
- **Inspection & Exports:** `InspectionRun` (status, console entries, exceptions, DOM bounds, screenshot blob hash), `ArtifactThumbnail` (`og:image` blob hash per version), `ExportJob` (PNG/PDF/HTML/ZIP).
- **Observability:** `AuditEvent` (actor type: user/api-key/oauth/local, action, target artifact/version, timestamp).

## 4. System architecture & data flow
```text
┌───────────────────────────────────────────────────────────────────────────┐
│  AI Agents & Clients                                                      │
│  • MCP HTTP Host (Claude, Cursor, Codex, Antigravity, Windsurf, OpenCode) │
│  • MCP Stdio (npx @arti/mcp)    • CLI (npx @arti/cli)    • curl / SDK     │
└──────────────┬──────────────────────────┬─────────────────────────────────┘
               │ Streamable HTTP /mcp     │ REST /v1/* & SSE
               ▼                          ▼
     ┌──────────────────┐       ┌───────────────────────────┐
     │    apps/mcp      │──────▶│         apps/api          │◀────┐
     │  (MCP + ui://)   │       │  Hono + Zod-OpenAPI + SSE │     │ REST / SSE
     └──────────────────┘       └────┬────────┬────────┬────┘     │
                                     │        │        │          │
                      ┌──────────────┘        │        └──────────┼─────────┐
                      ▼                       ▼                   │         ▼
          ┌────────────────────┐   ┌────────────────────┐   ┌──────────┐ ┌──────────────────┐
          │   packages/db      │   │  packages/storage  │   │ apps/web │ │  apps/inspector  │
          │ Postgres / PGlite  │   │ Local FS / S3 / R2 │   │  Studio  │ │   Playwright     │
          └────────────────────┘   └──────────┬─────────┘   └────┬─────┘ └────────┬─────────┘
                                              │                  │                │
                                              ▼                  │ sandboxed      │ loads URL
                                    ┌───────────────────┐        │ iframe         │ (SSRF-guarded)
                                    │   apps/preview    │◀───────┴────────────────┘
                                    │ Isolated Origin   │
                                    │ (:4001 / *.local) │
                                    └─────────┬─────────┘
                                              │ uses
                                              ▼
                                    ┌───────────────────┐
                                    │ packages/compiler │
                                    │ Sucrase/esbuild   │
                                    └───────────────────┘
```

## 5. Domain & service boundaries
- **`packages/shared`** owns canonical Zod contracts, the 9-type artifact registry, error codes, and the pinned runtime library manifest. No runtime I/O.
- **`packages/db`** owns Drizzle tables, migrations, and driver abstraction (`postgres` vs `@electric-sql/pglite`). Never leaks driver-specific SQL outside the package.
- **`packages/storage`** owns content-addressed blob persistence (`putBlob`, `getBlob`, `hasBlob`, `deleteBlob`) behind `StorageAdapter`. Blobs are immutable once written.
- **`packages/compiler`** owns pure VFS bundling, import map generation, and shadcn virtual module resolution. Runs identically in `apps/preview`, `apps/web` (for fast Studio diagnostics), and tests.
- **`apps/api`** owns authentication/authorization, artifact CRUD, version creation, SSE stream brokering, share/fork logic, and job dispatch to `apps/inspector`. Never executes untrusted artifact code.
- **`apps/preview`** owns serving sandboxed HTML/JS/CSS/React/Mermaid/Slides/Data preview runtimes on an isolated origin, fetching immutable version manifests/blobs via signed short-lived preview tokens or public share slugs.
- **`apps/mcp`** owns MCP protocol framing (Streamable HTTP), tool/resource definitions, and `ui://arti/viewer` SEP-1865 rendering, delegating all state mutations to `apps/api`.
- **`apps/inspector`** owns isolated Chromium lifecycle, SSRF-blocked network routing, console/error capture, DOM measurement, and PNG/PDF rendering.

## 6. Key architecture decisions
- **Content-addressed SHA-256 blobs:** Every file in an `ArtifactVersion` references a `Blob` by SHA-256 digest. Unchanged files across versions and forks cost zero additional storage and enable instant structural diffing.
- **Stateless Streamable HTTP MCP:** `apps/mcp` holds no in-memory session affinity requirements, enabling horizontal scaling and optional single-process mounting inside `apps/api` for lightweight self-hosting.
- **Dual auth mode toggle (`AUTH_MODE`):** `local` mode injects a synthetic local owner context (optionally gated by a static API key) so solo developers run `arti` with zero signup friction; `multi-user` enforces full Argon2id/JWT/refresh-cookie/API-key/OAuth 2.1 isolation using the same authorization middleware.
- **Isolated preview origin:** `apps/preview` runs on a distinct origin (port `:4001` or wildcard subdomain) so browser Same-Origin Policy + `iframe sandbox` + CSP form a hard security boundary independent of application logic.
- **Pre-bundled shadcn/ui & pinned `esm.sh` import maps:** Eliminates slow container builds (`npm install`) for React artifacts, achieving sub-second cold compile times while keeping LLM-generated TSX idiomatic.
- **Single-driver DB parity:** Drizzle schema targets standard PostgreSQL types supported by both PGlite (local single-file DB) and PostgreSQL 16+ (Docker/cloud), verified by running the same migration and test suite against both.

## 7. Phased implementation roadmap

| Phase | Scope | Key Deliverables |
|---|---|---|
| **00** | ADRs & Monorepo Scaffold | `pnpm` + Turborepo + strict TS + Biome + Vitest, `packages/shared`, ADRs |
| **01** | DB, Storage & Domain Core | `packages/db` (Drizzle + Postgres + PGlite), `packages/storage` (Local FS + S3/R2 SHA-256 blobs) |
| **02** | Core REST API & Versioning | `apps/api` Hono + Zod-OpenAPI `/v1/artifacts`, immutable versions, diffs, rollback |
| **03** | Auth & API Keys | `AUTH_MODE=local` & `multi-user`, Argon2id, JWT + rotating refresh cookies, scoped API keys, OAuth 2.1 |
| **04** | Sandboxed Preview Origin & Core Renderers | `apps/preview`, CSP matrix, `postMessage` bridge, HTML/SVG/Mermaid/Markdown/Code renderers |
| **05** | React/TSX Compiler VFS & shadcn Runtime | `packages/compiler` (Sucrase/`esbuild-wasm`), `esm.sh` import map, pre-bundled `@/components/ui/*`, Tailwind v4, MDX |
| **06** | Data & Slides Renderers | CSV/JSON virtualized TanStack Table + auto-charting, Vega-Lite, Slides presenter mode |
| **07** | Web Studio, Viewer, Diff & Export | `apps/web` (Dashboard, Studio, Share Viewer, Version Diff, Settings, HTML/ZIP export) |
| **08** | Live Streaming SSE & Partial Compile | `GET /v1/artifacts/:id/stream`, chunked writes, debounced compile with last-good-frame fallback |
| **09** | Sharing, Visibility & Fork/Remix | `private`/`unlisted`/`public`, revocable share slugs, version pinning, fork lineage |
| **10** | MCP Server (Streamable HTTP & Stdio) | `apps/mcp` (`/mcp`) + `packages/mcp-stdio` (`npx @arti/mcp`) + OAuth 2.1 integration |
| **11** | MCP Apps Inline UI | `ui://arti/viewer` (SEP-1865) resource, compact inline preview, host theme/resize bridge |
| **12** | Headless Inspector & OG Thumbnails | `apps/inspector` Playwright worker, `inspect_artifact`, SSRF guard, `og:image` & PDF export |
| **13** | CLI & Agent Skills Package | `packages/cli` (`npx @arti/cli`) + `skills/arti` (`SKILL.md`, references, assets, `arti-cli.sh`) |
| **14** | Self-Hosting Docker & Cloud Readiness | Multi-service Docker Compose, reverse-proxy wildcard preview guide, backup/restore & CI checks |

## 8. ADRs to resolve in Phase 00
1. **ADR-001:** Preview origin addressing strategy (`:4001` vs `*.arti.local` vs `<id>.arti-usercontent.com`) and signed preview token lifecycle.
2. **ADR-002:** Compiler engine split — Sucrase fast path vs `esbuild-wasm` multi-file VFS bundling and caching strategy.
3. **ADR-003:** Pre-bundled shadcn/ui & Tailwind v4 runtime delivery (self-hosted vendor bundle vs `esm.sh` import map + offline/air-gapped fallback).
4. **ADR-004:** Drizzle PostgreSQL + PGlite compatibility boundaries (JSONB, enums, RLS activation in `multi-user` mode).
5. **ADR-005:** Stateless Streamable HTTP MCP transport, OAuth 2.1 CIMD/DCR discovery, and single-process `/mcp` mounting in `apps/api`.
6. **ADR-006:** Headless Playwright inspector isolation, SSRF egress blocking, and concurrency/timeout budgets.
