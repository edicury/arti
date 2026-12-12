# ADR-0007: Database Parity Across PostgreSQL and Embedded PGlite

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` targets two contrasting operational environments: zero-dependency local self-hosting (where requiring a separate PostgreSQL server creates friction for individual developers) and production multi-user/cloud deployments (which require PostgreSQL 16+ concurrency, durability, backups, and Row-Level Security). Supporting SQLite locally and PostgreSQL in production introduces divergent SQL dialects, differing `JSONB`/timestamp semantics, and dual migration chains.

## Decision

1. **Single PostgreSQL Dialect via Drizzle ORM (`packages/db`):** Define all domain tables (`User`, `Session`, `RefreshToken`, `ApiKey`, `OAuthClient`, `OAuthAuthorizationCode`, `OAuthToken`, `Artifact`, `ArtifactVersion`, `ArtifactFile`, `Blob`, `ShareLink`, `ForkLink`, `StreamSession`, `InspectionRun`, `ArtifactThumbnail`, `ExportJob`, `AuditEvent`) using Drizzle's `pg-core` schema and a single SQL migration set.
2. **Dual Driver Abstraction:**
   - **PGlite (`@electric-sql/pglite`, default for local self-host):** Embedded single-directory PostgreSQL (`DATA_DIR/pgdata`) requiring zero external services; enabled automatically when `DATABASE_URL` is omitted or uses `pglite://`.
   - **PostgreSQL 16+ (`postgres` driver, Docker/cloud):** Standard networked PostgreSQL via `DATABASE_URL=postgres://...` (provisioned in `docker-compose.yml` for local integration testing and production deployments).
3. **Compatibility & Tenancy Boundaries:**
   - Schema uses standard PostgreSQL types supported identically by PGlite and PostgreSQL 16+ (`uuid`/`text`, `integer`, `bigint`, `boolean`, `timestamp with time zone`, `jsonb`, standard indexes and foreign keys). Avoid extensions unavailable in PGlite unless gated behind an optional capability check.
   - `owner_id` scoping is enforced in every service query and structured for PostgreSQL Row-Level Security (`SET LOCAL app.user_id`) parity in `AUTH_MODE=multi-user`.
4. **Driver Encapsulation & Parity Testing:** `packages/db` never leaks driver-specific SQL outside the package. CI runs the full migration and repository test suite against PGlite by default and verifies PostgreSQL 16 parity in integration jobs.

## Consequences

- **Positive:** One Drizzle schema and one SQL migration history serve both single-command local runs and scaled PostgreSQL deployments; backups are a directory snapshot in PGlite and standard `pg_dump` in PostgreSQL.
- **Negative:** PGlite is single-process and unsuitable for multi-replica writes; schema authors must avoid PostgreSQL extensions not compiled into PGlite.

## Invariants

1. `packages/db` maintains a single `pg-core` schema and single SQL migration directory that applies cleanly to both PGlite and PostgreSQL 16+.
2. Default `.env.example` boots with PGlite and zero external database services.
3. No package or app outside `packages/db` imports `@electric-sql/pglite` or `postgres` directly.
4. Multi-user deployments (`AUTH_MODE=multi-user` with multiple replicas) require networked PostgreSQL and enforce `owner_id` isolation on every query.
