# Phase 01 — Database, storage, and domain core

**Status:** ✅ COMPLETE
**Dependencies:** 00 (ADRs and monorepo scaffold).
**Type:** Domain contracts (`packages/shared`), Drizzle ORM schema + Postgres/PGlite dual driver (`packages/db`), content-addressed blob storage (`packages/storage`), and unit/integration tests.
**Execution:** main thread = `packages/shared` domain contracts + `packages/db` Drizzle schema, migrations, and dual driver; subagent A = `packages/storage` (`StorageAdapter`, `LocalFsStorageAdapter`, `S3StorageAdapter`, SHA-256 hashing, and tests).

## Scope
- `packages/shared`:
  - Complete Zod domain contracts for `Workspace`, `Artifact`, `ArtifactVersion`, `ArtifactFile`, `ShareLink`, `BlobMeta`, cursor pagination (`CursorPage<T>`), and artifact metadata (title, description, tags, entrypoint, MIME type, visibility `private | unlisted | public`).
  - Artifact MIME metadata registry (`MIME_REGISTRY`): default filename/entrypoint (`App.tsx`, `index.html`, `diagram.mmd`, `deck.md`, etc.), renderer family, allowed file extensions, and max payload limits.
  - Pure VFS path validator (`normalizeVfsPath`): rejects absolute paths, `..` traversal, null bytes, backslashes, and duplicate case-insensitive collisions.
  - ID generators (`art_`, `ver_`, `wks_`, `shr_` prefixed ULID/nanoid helpers) and deterministic SHA-256 content-tree hash (`computeVersionTreeHash`).
- `packages/db`:
  - Drizzle PostgreSQL schema in `packages/db/src/schema/`: `workspaces`, `artifacts`, `artifact_versions`, `artifact_files`, `blobs`, `share_links`, `idempotency_keys`, `audit_events`.
  - Drizzle migrations (`drizzle-kit generate`) stored in `packages/db/drizzle/`.
  - Dual database client factory (`createDbClient(config)`): connects to PostgreSQL (`pg` / `postgres` driver) when `DATABASE_URL` is `postgres://...`, or embedded **PGlite** (`@electric-sql/pglite`) when `DATABASE_URL` is `pglite://...` (file-backed or `memory://` for tests).
  - Programmatic migration runner (`migrateDb(db)`) working identically on both PGlite and PostgreSQL.
  - Seed helper creating the default `local` workspace (`wks_local`) idempotently.
- `packages/storage`:
  - `StorageAdapter` interface (`put`, `get`, `getStream`, `head`, `delete`, `healthcheck`).
  - Content-addressed SHA-256 key scheme (`blobs/<sha[0..2]>/<sha[2..4]>/<sha>`) with streaming SHA-256 verification on write and optional verify-on-read.
  - `LocalFsStorageAdapter`: atomic writes (temp file + `rename`), directory sharding, strict root-directory containment check.
  - `S3StorageAdapter`: AWS S3 / Cloudflare R2 / MinIO support via `@aws-sdk/client-s3` (custom endpoint, path-style toggle, bucket prefix).
  - Factory `createStorageAdapter(env)` selecting `local` vs `s3` from validated config.
- **Out of scope:** HTTP endpoints (Phase 02), user/auth/OAuth tables (Phase 03), compiler cache wiring (Phase 05), garbage collection cron (Phase 08+).

## Core invariants
1. **Immutable versions**: Rows in `artifact_versions` and `artifact_files` are append-only; updating an artifact always inserts a new monotonically increasing `version_number` (`UNIQUE(artifact_id, version_number)`).
2. **Content-addressed deduplication**: Identical file payloads map to one `blobs.sha256` row and one storage object; `put` is idempotent.
3. **PGlite / PostgreSQL SQL parity**: Every Drizzle schema feature and migration runs cleanly on both embedded PGlite and PostgreSQL 16 without dialect forks.
4. **No path traversal**: Neither VFS paths nor Local FS blob keys can escape their root namespace.

## Data model / API surface
- **Tables (`packages/db/src/schema/`)**:
  - `workspaces`: `id`, `slug` (UNIQUE), `name`, `owner_id` (nullable in local mode, FK wired in Phase 03), `created_at`, `updated_at`.
  - `artifacts`: `id`, `workspace_id` (FK), `owner_id`, `title`, `description`, `mime_type`, `entrypoint`, `visibility`, `tags` (`jsonb`), `latest_version_number`, `latest_version_id`, `forked_from_artifact_id`, `forked_from_version_id`, `deleted_at`, `created_at`, `updated_at`.
  - `artifact_versions`: `id`, `artifact_id` (FK), `version_number` (`integer`), `parent_version_id`, `tree_hash` (SHA-256 of sorted `(path, blob_sha256)` pairs), `change_summary`, `total_bytes`, `file_count`, `created_by`, `created_at`.
  - `artifact_files`: `version_id` (FK), `path`, `blob_sha256` (FK → `blobs.sha256`), `size_bytes`, `mime_type`, PK `(version_id, path)`.
  - `blobs`: `sha256` (PK, 64-char hex), `size_bytes`, `content_type`, `created_at`.
  - `share_links`: `id`, `slug` (UNIQUE), `artifact_id` (FK), `pinned_version_id` (nullable = tracks latest), `expires_at`, `revoked_at`, `created_at`.
  - `idempotency_keys`: `key` (PK), `workspace_id`, `request_hash`, `status_code`, `response_body` (`jsonb`), `expires_at`, `created_at`.
  - `audit_events`: `id`, `workspace_id`, `actor_id`, `action`, `resource_type`, `resource_id`, `metadata` (`jsonb`), `created_at`.
- **Storage interface (`packages/storage/src/types.ts`)**:
  - `putBlob(content: Uint8Array | string, contentType?: string): Promise<{ sha256: string; sizeBytes: number; created: boolean }>`
  - `getBlob(sha256: string): Promise<Uint8Array | null>`
  - `headBlob(sha256: string): Promise<{ exists: boolean; sizeBytes?: number }>`
  - `deleteBlob(sha256: string): Promise<void>`

## Tasks
- [x] Implement domain Zod schemas, `MIME_REGISTRY`, VFS path normalization, ID helpers, and `computeVersionTreeHash` in `packages/shared`.
- [x] Author Drizzle schema tables, relations, and indexes in `packages/db/src/schema/` and generate initial SQL migration via `drizzle-kit`.
- [x] Implement `createDbClient` (PGlite + PostgreSQL), `migrateDb`, and `seedLocalWorkspace` in `packages/db`.
- [x] Implement `StorageAdapter`, `LocalFsStorageAdapter`, `S3StorageAdapter`, and `createStorageAdapter` in `packages/storage`.
- [x] Write unit tests for `packages/shared` (VFS path edge cases, MIME registry, tree hashing) and `packages/storage` (dedup, atomic writes, traversal rejection, S3 mocked client).
- [x] Write integration tests in `packages/db` against in-memory PGlite (migrations, unique constraints, version monotonicity, blob FK integrity) and conditional PostgreSQL parity test when `DATABASE_URL` is reachable.
- [x] Run verification gates and record output in `.phase-status/01.done`.

## Verification gates
- `pnpm --filter @arti/shared test`
- `pnpm --filter @arti/storage test`
- `pnpm --filter @arti/db test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/01.done`.
