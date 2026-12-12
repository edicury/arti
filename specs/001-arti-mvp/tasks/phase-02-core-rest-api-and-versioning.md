# Phase 02 — Core REST API and versioning

**Status:** ✅ COMPLETE
**Dependencies:** 01 (Database, storage, and domain core).
**Type:** Hono + `@hono/zod-openapi` REST API (`apps/api`), artifact/versioning/diff/fork/share services, OpenAPI 3.1 spec generation, and PGlite-backed HTTP integration tests.
**Execution:** main thread = Hono app bootstrap, env config, middleware (request ID, structured logging, error handler, idempotency), OpenAPI wiring, and artifact/version services; subagent A = diff, fork, restore, share-link routes, and HTTP integration test suite.

## Scope
- `apps/api` server built on **Hono** + **`@hono/zod-openapi`** on default port `:4000` (`API_PORT`).
- Auto-generated OpenAPI 3.1 JSON at `GET /openapi.json` and interactive API docs at `GET /docs` (disabled or gated in prod if `ENABLE_API_DOCS=false`).
- Full Artifact lifecycle:
  - Create artifact with either single-file `content: string` (stored at default entrypoint for `mimeType`) OR multi-file VFS `files: Record<string, string>` + optional `entrypoint`.
  - List artifacts with cursor pagination, full-text search on title/description, filters (`mimeType`, `tag`, `visibility`), and sort (`updatedAt`, `createdAt`, `title`).
  - Get artifact metadata + latest version summary; update mutable metadata (`title`, `description`, `tags`, `visibility`); soft-delete (`DELETE /v1/artifacts/:id`).
- Immutable Versioning & VFS operations:
  - Create new version (`POST /v1/artifacts/:id/versions`) with full snapshot (`content` or `files`) or patch operations (`upsertFiles`, `deleteFiles` relative to `baseVersion`), optimistic concurrency via `baseVersion` / `If-Match` returning `409 CONFLICT` on mismatch.
  - List versions (`GET /v1/artifacts/:id/versions`), get specific version manifest (`GET /v1/artifacts/:id/versions/:version`), read individual VFS file (`GET /v1/artifacts/:id/versions/:version/files/*`).
  - Restore prior version (`POST /v1/artifacts/:id/restore`) — creates a *new* version pointing to the restored tree (never mutates history).
  - Fork artifact (`POST /v1/artifacts/:id/fork`) — clones target version's blob references into a new artifact (zero blob duplication) recording `forked_from_artifact_id` and `forked_from_version_id`.
  - Structured version diff (`GET /v1/artifacts/:id/diff?from=v1&to=v2`) returning added/removed/modified files and unified line hunks.
- Share links & public resolution:
  - Create/list/revoke share links (`POST /v1/artifacts/:id/shares`, `DELETE /v1/shares/:shareId`) pinned to a version or tracking latest, with optional `expiresAt`.
  - Public read-only resolution (`GET /v1/public/shares/:slug` and `GET /v1/public/shares/:slug/files/*`).
- Request hygiene: `Idempotency-Key` header support on `POST` mutations (same key + same payload replays response; different payload returns `409 CONFLICT`), payload size limits (`MAX_ARTIFACT_BYTES`, default 5 MB; `MAX_FILES_PER_VERSION`, default 100), and health/readiness probes (`GET /v1/health`, `GET /v1/ready`).
- **Out of scope:** Multi-user auth / JWT / OAuth 2.1 (Phase 03; all routes run under a temporary `localWorkspaceContext` middleware swapped cleanly in Phase 03), preview HTML rendering (Phase 04), MCP server (Phase 08).

## Core invariants
1. **Single source of truth for contracts**: Every route's request params, query, body, and response are validated by `@hono/zod-openapi` using schemas imported from `@arti/shared`.
2. **Atomic version commits**: Blobs are written to `StorageAdapter` before the DB transaction inserts `blobs`, `artifact_versions`, `artifact_files`, and updates `artifacts.latest_version_*`.
3. **Never rewrite history**: Restore and rollback always append version `N + 1` with `parent_version_id` set to current latest.
4. **Zero-copy forks**: Forking reuses existing `blob_sha256` references without rewriting storage objects.

## Data model / API surface
- **Health & Meta**: `GET /v1/health`, `GET /v1/ready`, `GET /openapi.json`, `GET /docs`.
- **Artifacts**:
  - `POST /v1/artifacts` — create artifact + version 1 (`201 Created`)
  - `GET /v1/artifacts` — cursor-paginated list (`q`, `mimeType`, `tag`, `visibility`, `cursor`, `limit`)
  - `GET /v1/artifacts/:id` — artifact + latest version manifest (optional `?includeFiles=true`)
  - `PATCH /v1/artifacts/:id` — update title/description/tags/visibility
  - `DELETE /v1/artifacts/:id` — soft-delete artifact (`204 No Content`)
- **Versions, Files, Diff, Fork, Restore**:
  - `GET /v1/artifacts/:id/versions` — version history list
  - `POST /v1/artifacts/:id/versions` — commit new immutable version (`201 Created`)
  - `GET /v1/artifacts/:id/versions/:version` — version manifest + file list
  - `GET /v1/artifacts/:id/versions/:version/files/:path{.*}` — raw file content with `ETag: "<sha256>"` and `Cache-Control: immutable`
  - `GET /v1/artifacts/:id/diff` — structured diff between `from` and `to` versions
  - `POST /v1/artifacts/:id/restore` — append restored version
  - `POST /v1/artifacts/:id/fork` — create zero-copy forked artifact
- **Shares**:
  - `POST /v1/artifacts/:id/shares`, `GET /v1/artifacts/:id/shares`, `DELETE /v1/shares/:shareId`
  - `GET /v1/public/shares/:slug` — resolves active non-expired share link

## Tasks
- [x] Add request/response OpenAPI Zod DTOs to `packages/shared/src/api/`.
- [x] Build `apps/api` Hono factory (`createApp({ db, storage, config })`), Zod env parser, pino logger, CORS, request ID, and normalized error handler.
- [x] Implement `ArtifactService` and `VersionService` (single-file & VFS creation, blob dedup, optimistic concurrency, restore, zero-copy fork, unified diff via `diff`).
- [x] Implement `IdempotencyMiddleware` backed by `idempotency_keys` table with payload SHA-256 conflict detection.
- [x] Wire all `/v1/*` OpenAPI routes and mount `/openapi.json` + `/docs`.
- [x] Write comprehensive HTTP integration tests (`apps/api/src/**/*.test.ts`) using Hono `app.request()` over in-memory PGlite + temp `LocalFsStorageAdapter` covering CRUD, VFS patching, `409` baseVersion conflict, idempotent replay/conflict, diff, restore, fork, share expiry/revocation, and OpenAPI schema validity.
- [x] Run verification gates and record output in `.phase-status/02.done`.

## Verification gates
- `pnpm --filter @arti/api typecheck`
- `pnpm --filter @arti/api test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/02.done`.
