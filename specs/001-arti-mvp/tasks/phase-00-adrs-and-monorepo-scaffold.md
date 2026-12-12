# Phase 00 — ADRs and monorepo scaffold

**Status:** ✅ COMPLETE
**Dependencies:** none.
**Type:** Architecture Decision Records (`docs/adr/`), root monorepo tooling (`pnpm`, `Turborepo`, strict `TypeScript`, `Biome`, `Vitest`), CI workflow, boundary enforcement script, and workspace package/app stubs.
**Execution:** main thread = ADRs, root tooling, CI, boundary checker, and `packages/shared` MIME/error primitives; subagent A = workspace stubs for `packages/{db,storage,compiler,mcp-stdio,cli}` and `apps/{api,preview,web,mcp,inspector}`.

## Scope
- Architecture Decision Records (`docs/adr/0001-*.md` through `0008-*.md`) locking core architectural choices before implementation:
  - `0001-monorepo-and-package-boundaries.md` — `pnpm` + Turborepo dependency graph and import-boundary rules.
  - `0002-content-addressed-storage-and-versioning.md` — immutable artifact versions, SHA-256 blob deduplication, Local FS vs S3/R2 adapter parity.
  - `0003-dual-mode-auth-and-oauth21.md` — `AUTH_MODE=local` vs `AUTH_MODE=multi-user`, Argon2id + JWT + rotating `HttpOnly` cookies, scoped API keys, OAuth 2.1 RS (RFC 9728, PKCE S256, CIMD + DCR).
  - `0004-sandboxed-preview-origin-and-csp.md` — dedicated preview origin (`:4001` / `*.arti-usercontent.com`), signed capability tokens, CSP, `postMessage` bridge.
  - `0005-react-compiler-vfs-and-shadcn-runtime.md` — Sucrase fast path, `esbuild-wasm` multi-file VFS, `esm.sh` import maps, pre-bundled shadcn/ui virtual modules.
  - `0006-artifact-mime-registry.md` — canonical 11 artifact MIME types, default entrypoints, and renderer dispatch.
  - `0007-database-postgres-and-pglite-parity.md` — Drizzle ORM over PostgreSQL (prod/hosted) and embedded PGlite (zero-dependency local self-host).
  - `0008-agent-agnostic-mcp-and-inspector.md` — REST + MCP HTTP/stdio parity and Playwright visual inspector contract.
- Root monorepo configuration: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`), `biome.json`, `vitest.config.ts`, `.env.example`, `docker-compose.yml` (PostgreSQL 16 + optional MinIO for S3 testing).
- Architecture boundary checker (`scripts/check-boundaries.ts`) + unit test verifying forbidden imports fail (e.g., `packages/shared` cannot import from `apps/*`, `packages/db`, or `packages/storage`; `packages/compiler` cannot import from `apps/*` or `packages/db`).
- Minimal compilable stubs for all 6 packages (`@arti/shared`, `@arti/db`, `@arti/storage`, `@arti/compiler`, `@arti/mcp-stdio`, `@arti/cli`) and all 5 apps (`@arti/api`, `@arti/preview`, `@arti/web`, `@arti/mcp`, `@arti/inspector`).
- Initial `packages/shared` exports: canonical `ARTIFACT_MIME_TYPES` union & Zod enum for all 11 supported types (`application/vnd.arti.react`, `text/html`, `image/svg+xml`, `text/vnd.mermaid`, `text/markdown`, `text/mdx`, `text/code`, `text/csv`, `application/json`, `application/vnd.arti.vega-lite`, `text/vnd.slides`) and shared error-envelope schema.
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running `typecheck`, `lint`, `check:boundaries`, and `test`.
- **Out of scope:** DB tables/migrations (Phase 01), storage adapters (Phase 01), HTTP routes (Phase 02), auth logic (Phase 03), preview renderers (Phase 04+), UI screens (Phase 07).

## Core invariants
1. **Strict TypeScript everywhere**: No `any`, `noUncheckedIndexedAccess` enabled, ESM (`"type": "module"`) across all packages and apps.
2. **Acyclic package graph**: `apps/*` → `packages/*` → `packages/shared`; `packages/shared` has zero runtime dependencies outside `zod`.
3. **Self-hostable-first defaults**: `.env.example` boots locally with `AUTH_MODE=local`, PGlite, and Local FS storage without external cloud services.
4. **Deterministic workspace scripts**: Root `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, and `pnpm check:boundaries` succeed cleanly on a fresh checkout.

## Data model / API surface
- **Package dependency DAG**:
  - `@arti/shared` ← (leaf; Zod schemas, MIME constants, error codes)
  - `@arti/storage` ← `@arti/shared`
  - `@arti/db` ← `@arti/shared`
  - `@arti/compiler` ← `@arti/shared`, `@arti/storage`
  - `@arti/api` ← `@arti/shared`, `@arti/db`, `@arti/storage`
  - `@arti/preview` ← `@arti/shared`, `@arti/compiler`
  - `@arti/web` ← `@arti/shared`
  - `@arti/mcp`, `@arti/mcp-stdio`, `@arti/cli`, `@arti/inspector` ← `@arti/shared`
- **`packages/shared/src/mime.ts`**: `ARTIFACT_MIME_TYPES` const tuple (11 types), `ArtifactMimeType` TS union, `artifactMimeTypeSchema` Zod enum, and `isArtifactMimeType()` type guard.
- **`packages/shared/src/errors.ts`**: `ApiErrorCode` enum (`VALIDATION_ERROR`, `NOT_FOUND`, `UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `INTERNAL_ERROR`) and `apiErrorSchema`.

## Tasks
- [x] Write ADRs `docs/adr/0001-*.md` through `docs/adr/0008-*.md` with Context, Decision, Consequences, and Invariants sections.
- [x] Configure root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `.env.example`, and `docker-compose.yml`.
- [x] Implement `scripts/check-boundaries.ts` and unit tests verifying allowed vs forbidden cross-package imports.
- [x] Scaffold `packages/shared` with `mime.ts`, `errors.ts`, `index.ts`, and unit tests covering all 11 MIME types.
- [x] Scaffold minimal compilable stubs (`package.json`, `tsconfig.json`, `src/index.ts`) for `packages/{db,storage,compiler,mcp-stdio,cli}` and `apps/{api,preview,web,mcp,inspector}`.
- [x] Add `.github/workflows/ci.yml` running install, `check:boundaries`, `lint`, `typecheck`, and `test`.
- [x] Run all verification gates and record output in `.phase-status/00.done`.

## Verification gates
- `pnpm install --frozen-lockfile` (or initial lockfile generation)
- `pnpm check:boundaries`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- `pnpm build`
- Output recorded in `.phase-status/00.done`.
