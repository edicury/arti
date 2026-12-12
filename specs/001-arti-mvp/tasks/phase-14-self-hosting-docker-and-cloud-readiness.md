# Phase 14 — Self-hosting, Docker, and cloud readiness

**Status:** ✅ COMPLETE
**Dependencies:** 01–13 (all apps and packages).
**Type:** Docker packaging (`docker/`), Compose & reverse proxy templates (`docker-compose.yml`, `Caddyfile`), observability & startup hardening (`apps/api`, `apps/preview`, `apps/mcp`, `apps/inspector`), backup/restore scripts (`scripts/`), and deployment/security documentation (`docs/`).
**Execution:** Main thread = startup config/security invariants, health/metrics contract, and final end-to-end container smoke test; Subagent A = multi-stage Dockerfiles (per-service + all-in-one single-container image) + `docker-compose.yml` + Caddy wildcard preview routing; Subagent B = structured logging, `/healthz` + `/readyz` + `/metrics`, graceful shutdown, rate limiting, and `scripts/backup.sh` + `scripts/restore-verify.sh`; Subagent C = `docs/self-hosting.md`, `docs/deployment-cloud.md`, `docs/security-model.md`, and `.env.example`.

## Scope
- **One-command self-hosting (single container):** `docker/Dockerfile.all-in-one` bundles `apps/api`, `apps/preview`, `apps/web`, and `apps/mcp` with PGlite + local filesystem storage (`AUTH_MODE=local`) so users can run `docker run -p 4000:4000 -p 4001:4001 -v arti-data:/data ghcr.io/arti/arti:latest` with zero external dependencies.
- **Production Docker Compose stack:** Per-service multi-stage Dockerfiles (`api`, `preview`, `web`, `mcp`, `inspector`) + `docker-compose.yml` wiring Postgres 16, optional MinIO/S3, and Caddy reverse proxy demonstrating **origin isolation** (`arti.example.com` for web/API/MCP vs `*.preview.arti.example.com` for `apps/preview`).
- **Observability & production hardening:**
  - Structured JSON logging (Pino) with request ID correlation and automatic redaction of `Authorization`, `Cookie`, `apiKey`, and OAuth tokens.
  - Standardized `GET /healthz` (liveness), `GET /readyz` (DB + storage readiness), and `GET /metrics` (Prometheus format: HTTP latency, compile durations, active SSE streams, inspector queue depth).
  - Graceful `SIGTERM`/`SIGINT` shutdown draining HTTP, SSE streams, DB pools, and Playwright browser pool.
  - Configurable rate limiting on auth, compile, stream, and public endpoints.
- **Backup & restore scripts:** `scripts/backup.sh` (`pg_dump` + storage manifest + SHA-256 checksum) and `scripts/restore-verify.sh` (scratch restore verification).
- **Cloud-readiness docs:** `docs/self-hosting.md`, `docs/deployment-cloud.md` (stateless horizontal scaling with Postgres + S3/R2 + Redis Pub/Sub SSE broker + wildcard `*.arti-usercontent.com` TLS), and `docs/security-model.md`.
- **Out of scope:** Managed cloud control plane, billing/Stripe, Terraform/CDK deployment execution, and Kubernetes Helm charts (documented as future cloud path only).

## Core invariants
1. **Fail-fast production config:** When `AUTH_MODE=multi-user` or `NODE_ENV=production`, startup aborts with a clear error if `JWT_SECRET` (< 32 bytes), `DATABASE_URL`, or `INSPECTOR_INTERNAL_TOKEN` (when `INSPECTOR_URL` is set) are missing, or if `PREVIEW_ORIGIN` shares the same origin (scheme + host + port) as `WEB_ORIGIN`/`API_ORIGIN`.
2. **Non-root minimal containers:** All Docker images run as non-root `UID 1001`, use `pnpm deploy` / pruned production `node_modules`, contain zero build secrets or `.env` files, and declare `HEALTHCHECK`.
3. **Zero-config local boot preserved:** `AUTH_MODE=local` with PGlite and local FS storage boots cleanly with zero required env vars.
4. **Secret-free telemetry:** Logs, error responses, and `/metrics` labels never emit API keys, JWTs, OAuth codes/tokens, password hashes, or private artifact source code.
5. **Reproducible backup integrity:** `scripts/restore-verify.sh` verifies row counts and storage checksums against a scratch Postgres instance without mutating production data.

## Data model / API surface
- **No DB schema changes.**
- **Operational endpoints (every service: `api`, `preview`, `mcp`, `inspector`):**
  - `GET /healthz` → `200 { status: "ok", service, version, uptimeSeconds }`.
  - `GET /readyz` → `200` when dependencies (DB/storage/browser pool) are reachable, `503` otherwise.
  - `GET /metrics` → Prometheus text exposition format (optionally gated by `METRICS_TOKEN`).
- **Files & artifacts:**
  - `docker/Dockerfile.all-in-one`, `docker/Dockerfile.api`, `docker/Dockerfile.preview`, `docker/Dockerfile.web`, `docker/Dockerfile.mcp`, `docker/Dockerfile.inspector`
  - `docker-compose.yml`, `docker-compose.dev.yml`, `docker/Caddyfile`, `.env.example`
  - `scripts/backup.sh`, `scripts/restore-verify.sh`
  - `docs/self-hosting.md`, `docs/deployment-cloud.md`, `docs/security-model.md`

## Tasks
- [x] Add shared Pino logger (with secret redaction for `Authorization`, `Cookie`, `apiKey`, `token`), `/healthz`, `/readyz`, `/metrics`, and graceful `SIGTERM`/`SIGINT` shutdown utility in `packages/shared/src/observability.ts` and wire into `apps/api`, `apps/preview`, `apps/mcp`, and `apps/inspector`.
- [x] Enforce fail-fast production startup validation (including `PREVIEW_ORIGIN !== WEB_ORIGIN` isolation check, `JWT_SECRET` >= 32 bytes, `DATABASE_URL`, and `INSPECTOR_INTERNAL_TOKEN`) in `packages/shared/src/env.ts` and all service entrypoints.
- [x] Add configurable rate limiting middleware in `apps/api` and `apps/mcp` (in-memory store for single-node, pluggable Redis store interface for multi-node cloud).
- [x] Author multi-stage Dockerfiles for all 5 services (`docker/Dockerfile.api`, `docker/Dockerfile.preview`, `docker/Dockerfile.web`, `docker/Dockerfile.mcp`, `docker/Dockerfile.inspector`) plus `docker/Dockerfile.all-in-one` (non-root `UID 1001`, `HEALTHCHECK`, pruned prod deps).
- [x] Author `docker-compose.yml` (Postgres 16, optional MinIO/S3, Caddy), `docker-compose.dev.yml`, `docker/Caddyfile` (wildcard `*.preview.<domain>` routing + TLS), and complete `.env.example` documenting every env var.
- [x] Write `scripts/backup.sh` (`pg_dump` + storage manifest + SHA-256 checksum) and `scripts/restore-verify.sh` (non-destructive scratch DB restore verification).
- [x] Write `docs/self-hosting.md` (single-container & Compose guides), `docs/deployment-cloud.md` (stateless scaling, S3/R2, Redis Pub/Sub, `*.arti-usercontent.com` TLS), and `docs/security-model.md`.
- [x] Write unit/integration tests for fail-fast production env validation, origin-isolation guard, Pino secret redaction, `/healthz` + `/readyz` + `/metrics` responses, and graceful shutdown.

## Edge cases & acceptance criteria
- **Same-origin misconfiguration:** Setting `WEB_ORIGIN=https://arti.example.com` and `PREVIEW_ORIGIN=https://arti.example.com` in production exits immediately with a non-zero code and actionable remediation message.
- **Unhealthy dependency:** When Postgres or storage is unreachable, `/healthz` stays `200` (process alive) while `/readyz` returns `503 Service Unavailable`.
- **Single-container persistence:** Stopping and recreating the all-in-one container with the same `/data` volume preserves all PGlite records and stored artifact bundles.

## Verification gates
- `pnpm typecheck`
- `pnpm test`
- `pnpm biome check .`
- `docker compose config --quiet` (validates Compose syntax and env interpolation)
- `docker build -f docker/Dockerfile.all-in-one -t arti:smoke .` and smoke-test `/healthz`, `/readyz`, artifact creation, and preview rendering on `:4000` / `:4001`.
- Secret-scan check: verify `.env.example`, `docker/`, and `docs/` contain zero real credentials or tokens.
