# Arti — Phased Implementation Plan

**Status:** ✅ MVP Complete — Phases 00–14 complete (`.phase-status/00.done`–`14.done`). Ready for manual local testing.

Each phase becomes a detailed `tasks/phase-XX-*.md` execution file when started, following Waroom/Financely conventions: scope, dependencies, acceptance tests, implementation tasks, risks, and verification. Substantive tasks should be delegated to subagents where supported.

---

## Master Phase Roadmap

| Phase | Name | Dependencies | Exit criteria |
|---|---|---|---|
| 00 | ADRs and monorepo scaffold | None | Core ADRs written (preview origin isolation, dual auth modes, VFS/versioning, compiler pipeline, MCP Apps); `pnpm` + `Turborepo` + strict `TypeScript` + `Biome` + `Vitest` workspace boots with shared `packages/contracts`; CI lint/typecheck/test passes. Detail: [`tasks/phase-00-adrs-and-monorepo-scaffold.md`](tasks/phase-00-adrs-and-monorepo-scaffold.md) |
| 01 | Database, storage, and domain core | 00 | PostgreSQL + Drizzle ORM schema and migrations verified against both Postgres and `PGlite` local mode; `StorageAdapter` (Local FS + S3/R2) with content-addressed hashing; pure domain logic for VFS paths, immutable versions, unified-diff / search-replace patching, and provenance. Detail: [`tasks/phase-01-database-storage-and-domain-core.md`](tasks/phase-01-database-storage-and-domain-core.md) |
| 02 | Core REST API and versioning | 01 | `apps/api` (Hono + `@hono/zod-openapi` on Node 22+) implements artifact CRUD, immutable version history, diff, idempotent revert, export, `/api/v1/runtime/capabilities`, `/openapi.json`, and `/healthz` + `/readyz` per [`contracts/rest-api.md`](contracts/rest-api.md); integration tests pass on `PGlite` and Postgres. Detail: [`tasks/phase-02-core-rest-api-and-versioning.md`](tasks/phase-02-core-rest-api-and-versioning.md) |
| 03 | Auth and API keys | 02 | Dual `AUTH_MODE=local` (zero-login default + optional static `ARTI_API_KEY`) and `AUTH_MODE=multi-user` (Argon2id, JWT access tokens, rotating `HttpOnly` refresh cookies, scoped Bearer API keys, OAuth 2.1 Resource Server RFC 9728, PKCE S256, CIMD + DCR); cross-user isolation and scope enforcement tests pass. Detail: [`tasks/phase-03-auth-and-api-keys.md`](tasks/phase-03-auth-and-api-keys.md) |
| 04 | Sandboxed preview origin and core renderers | 02, 03 | Dedicated preview origin (`:4001` / `*.arti-usercontent.com`) with strict CSP, signed ephemeral preview tokens, and sandboxed iframe bridge; core renderers for `text/html`, `image/svg+xml`, `text/vnd.mermaid`, `text/markdown`, `text/mdx`, and `text/code`; origin-isolation security tests pass. Detail: [`tasks/phase-04-sandboxed-preview-origin-and-core-renderers.md`](tasks/phase-04-sandboxed-preview-origin-and-core-renderers.md) |
| 05 | React TSX compiler, VFS, and shadcn runtime | 04 | `esbuild-wasm` + `Sucrase` compilation pipeline with multi-file VFS resolution, `esm.sh` import rewriting + allow/block policy, prebundled React 19 + Tailwind v4 + `shadcn/ui` + Lucide/Recharts runtime, and stateless `POST /api/v1/artifacts/validate` diagnostics. Detail: [`tasks/phase-05-react-tsx-compiler-vfs-and-shadcn-runtime.md`](tasks/phase-05-react-tsx-compiler-vfs-and-shadcn-runtime.md) |
| 06 | Data and slides renderers | 04, 05 | Interactive renderers for `text/csv` (sortable/filterable table), `application/json` (collapsible tree + search), `application/vnd.arti.vega-lite` (responsive charts + schema validation), and `text/vnd.slides` (keyboard-navigable deck + presenter/overview modes); golden fixtures for all 11 MIME types pass. Detail: [`tasks/phase-06-data-and-slides-renderers.md`](tasks/phase-06-data-and-slides-renderers.md) |
| 07 | Web studio viewer, diff, and export | 02–06 | `apps/web` (Vite + React 19 + TanStack Router/Query + Tailwind v4 + `shadcn/ui`) library, split preview/code studio, VFS file tree, version timeline, side-by-side diff viewer, revert UI, and zip/standalone-HTML export; auth flows wired for both `local` and `multi-user` modes. Detail: [`tasks/phase-07-web-studio-viewer-diff-and-export.md`](tasks/phase-07-web-studio-viewer-diff-and-export.md) |
| 08 | Live streaming SSE and partial compile | 05, 07 | `POST /api/v1/artifacts/:id/stream` and `GET /api/v1/artifacts/:id/events` SSE framing (`Last-Event-ID`, heartbeats, `chunk.delta`, `file.upsert`, `compile.status`, `version.committed`); throttled 250 ms partial compile in Studio with last-known-good render fallback. Detail: [`tasks/phase-08-live-streaming-sse-and-partial-compile.md`](tasks/phase-08-live-streaming-sse-and-partial-compile.md) |
| 09 | Sharing, visibility, and fork/remix | 03, 04, 07 | `POST /api/v1/artifacts/:id/publish` (`private`\|`unlisted`\|`public`, custom slug, optional password unlock, expiry); public viewer routes; one-click Fork/Remix with provenance badge (`forkedFromArtifactId` / `forkedFromVersion`). Detail: [`tasks/phase-09-sharing-visibility-and-fork-remix.md`](tasks/phase-09-sharing-visibility-and-fork-remix.md) |
| 10 | MCP server (Streamable HTTP and stdio) | 02, 03, 05, 09 | `apps/mcp` Streamable HTTP (`/mcp`) and `packages/mcp-stdio` (`npx @arti/mcp`) implementing all 10 MCP tools with exact annotations, OAuth 2.1 RFC 9728 challenges, and `arti://runtime/capabilities` + `arti://artifacts/*` resources per [`contracts/mcp-server.md`](contracts/mcp-server.md). Detail: [`tasks/phase-10-mcp-server-streamable-http-and-stdio.md`](tasks/phase-10-mcp-server-streamable-http-and-stdio.md) |
| 11 | MCP Apps inline UI | 04, 10 | `ui://arti/viewer` (`text/html;profile=mcp-app`) bundle, JSON-RPC 2.0 `postMessage` lifecycle (`ui/initialize`, `ui/notifications/tool-result`, `ui/size-change`, `ui/open-link`), strict `_meta.ui.csp` framing the isolated preview origin, and graceful text fallback for non-UI hosts. Detail: [`tasks/phase-11-mcp-apps-inline-ui.md`](tasks/phase-11-mcp-apps-inline-ui.md) |
| 12 | Headless inspector and OG thumbnails | 04, 05, 06, 09, 10 | `apps/inspector` Playwright Chromium service collecting console/uncaught errors, network/CSP failures, DOM bounds, and PNG screenshots; wired to `POST /api/v1/artifacts/:id/inspect`, `inspect_artifact` MCP tool (returning MCP `image` block), and cached `/og.png` social thumbnails. Detail: [`tasks/phase-12-headless-inspector-and-og-thumbnails.md`](tasks/phase-12-headless-inspector-and-og-thumbnails.md) |
| 13 | CLI and agent skills package | 08, 10, 12 | `@arti/cli` (`arti`) implementing full command surface, pipe/stdin support, `--json` envelopes, and exit codes; `@arti/skills` (`SKILL.md` + Tier 3 `references/`) + `arti skills install` per [`contracts/skills-and-cli.md`](contracts/skills-and-cli.md). Detail: [`tasks/phase-13-cli-and-agent-skills-package.md`](tasks/phase-13-cli-and-agent-skills-package.md) |
| 14 | Self-hosting Docker and cloud readiness | 00–13 | Production multi-stage Dockerfiles (`api`, `web`, `preview`, `mcp`, `inspector`), `docker-compose.yml` for one-command self-hosting (both `local` and `multi-user` profiles), reverse-proxy/TLS wildcard preview-origin guide, backup/restore runbook, and security/regression release checklist; **no cloud deployment**. Detail: [`tasks/phase-14-self-hosting-docker-and-cloud-readiness.md`](tasks/phase-14-self-hosting-docker-and-cloud-readiness.md) |
| FUT-01 | Orgs, workspaces, and RBAC | Post-MVP | Multi-tenant organizations, shared team workspaces, role-based access control, and org-scoped API keys |
| FUT-02 | Billing, plans, and usage quotas | Post-MVP | Metered storage, inspector minutes, custom domains, and Stripe subscription enforcement |
| FUT-03 | Collaborative live co-editing | Post-MVP | Real-time multi-cursor editing over WebSockets / CRDT (Yjs) with presence indicators |
| FUT-04 | Custom npm registry and private packages | Post-MVP | Scoped private registry credentials and custom import-map pinning per workspace |
| FUT-05 | Hosted cloud deployment | Post-MVP | Managed multi-region cloud infrastructure (AWS CDK / Fly.io), wildcard `*.arti-usercontent.com` TLS automation, and observability stack |

---

## Global Acceptance Gates

- **Prior-phase prerequisite:** No implementation phase starts until every dependent phase has passed its acceptance tests and recorded a `.phase-status/phase-XX.json` receipt.
- **Type & lint hygiene:** Strict TypeScript (`noUncheckedIndexedAccess`, zero `any` in `packages/contracts` and domain modules), `Biome` check/format, and `Vitest` suites pass cleanly in CI.
- **Origin-isolation security invariant:** Untrusted artifact code **never** executes on the studio (`:3000`) or API (`:4000`) origin. All rendering occurs on the dedicated preview origin (`:4001` / `*.arti-usercontent.com`) with strict CSP and sandboxed iframe attributes, enforced by automated security tests.
- **Dual auth-mode parity:** Both `AUTH_MODE=local` (zero-login default + `PGlite` + Local FS) and `AUTH_MODE=multi-user` (PostgreSQL + Argon2id/JWT/rotating refresh cookies/OAuth 2.1) are exercised by automated integration tests.
- **11-type renderer coverage:** Every canonical MIME type (`application/vnd.arti.react`, `text/html`, `image/svg+xml`, `text/vnd.mermaid`, `text/markdown`, `text/mdx`, `text/code`, `text/csv`, `application/json`, `application/vnd.arti.vega-lite`, `text/vnd.slides`) has golden validation and render fixtures.
- **Contract single source of truth:** OpenAPI output from `apps/api` matches [`contracts/rest-api.md`](contracts/rest-api.md); all 10 MCP tools and annotations match [`contracts/mcp-server.md`](contracts/mcp-server.md); CLI flags and `--json` envelopes match [`contracts/skills-and-cli.md`](contracts/skills-and-cli.md).
- **Zero secrets in repo/fixtures:** No real credentials, API keys, or production user data in fixtures, logs, or version control.
- **Planning-only boundary:** No application code, scaffold, or infrastructure is created during this specification phase.

---

## Scope-Change Governance (`.phase-status/` Receipt Convention)

1. **Phase receipts:** Upon completing a phase, the implementer writes `.phase-status/phase-XX.json` containing:
   - `phase`: `"phase-XX"`
   - `status`: `"completed"`
   - `completedAt`: ISO 8601 UTC timestamp
   - `commitSha`: git commit SHA passing all gates
   - `verifiedGates`: list of executed commands (`pnpm lint`, `pnpm typecheck`, `pnpm test`, security/e2e suites) and pass counts
   - `deviations`: empty array `[]` or explicit reference to an approved ADR / scope-change entry
2. **No silent scope creep:** Any addition or deferral affecting contracts, security invariants, or `FUT-01`..`FUT-05` boundaries requires an explicit owner-authorized entry in this file and a corresponding ADR before implementation begins.
3. **Contract-first changes:** Breaking or additive changes to REST routes, MCP tools, or CLI `--json` shapes must update the corresponding file in `contracts/` in the same PR as the code change.

---

## Open Implementation Questions (Nonblocking for Spec Creation)

- **Exact `esm.sh` pinning & allowlist policy:** Whether `esm.sh` resolution defaults to open-with-blocklist (blocking Node built-ins / known unsafe packages) or strict allowlist in `multi-user` self-hosted deployments.
- **Playwright pooling & resource caps (`apps/inspector`):** Exact browser-context pool size, concurrency semaphore, and per-render memory/CPU limits for low-spec self-hosted Docker hosts (e.g., 2 vCPU / 4 GB RAM).
- **`PGlite` ↔ PostgreSQL migration parity:** Confirming which Drizzle/Postgres features (e.g., `pg_trgm` full-text search vs standard `tsvector`/ILIKE) degrade cleanly on `PGlite` local mode.
- **Partial-compile strategy during SSE streaming:** Exact heuristic for `Sucrase` fast-pass vs `esbuild-wasm` full bundle during rapid token deltas (250 ms throttle).
- **OAuth 2.1 CIMD SSRF protection:** Exact IP/DNS denylist and metadata fetch timeout/cache TTL when resolving third-party `client_id` metadata URLs.
- **Slides export scope:** Whether `text/vnd.slides` export in MVP covers standalone HTML + print-to-PDF CSS only, leaving native PPTX export post-MVP.
- **OG thumbnail invalidation:** Cache TTL and regeneration strategy when a published artifact's head version is updated or reverted.

These are explicit ADRs or phase-level decisions, not permission to silently assume.
