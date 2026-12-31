# Self-Hosting Guide

Arti is designed to be **self-hostable first**: you can run the entire stack locally with zero external dependencies, ship a single all-in-one Docker container for solo/team evaluation, or deploy a full multi-service Docker Compose stack behind Caddy with strict wildcard preview-origin isolation.

---

## 1. Local Development (`pnpm dev`)

For local development or personal use directly from source (Node.js `>= 22`, `pnpm`, zero Docker):

```bash
pnpm install
pnpm dev
```

This starts all 5 services concurrently using zero-config defaults:

- **`apps/web`** (`http://localhost:5173`) — Studio & Share Viewer
- **`apps/api`** (`http://localhost:4000`) — REST API, SSE streaming, Auth & OAuth 2.1
- **`apps/preview`** (`http://localhost:4001`) — Dedicated isolated preview origin
- **`apps/mcp`** (`http://localhost:4002`) — Streamable HTTP MCP (`/mcp`) & MCP Apps (`ui://arti/viewer`)
- **`apps/inspector`** (`http://localhost:4003`) — Headless Playwright inspection, thumbnails, and PDF export

By default, local development uses:
- `AUTH_MODE=local` (zero-login single-user workspace)
- `DATABASE_URL=pglite://./data/pgdata` (embedded PGlite PostgreSQL-compatible database)
- `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR=./data/blobs` (content-addressed SHA-256 files on disk)

Optional: copy `.env.example` to `.env` to override ports, enable `ARTI_API_KEY`, or point at external PostgreSQL/S3.

---

## 2. Single-Container Docker Quickstart

`docker/Dockerfile.all-in-one` packages `apps/web`, `apps/api`, `apps/preview`, and `apps/mcp` into a single minimal, non-root (`UID 1001`) image backed by embedded PGlite and Local FS storage under `/data`.

### Build & Run

```bash
# Build from repository root (or pull a published image)
docker build -f docker/Dockerfile.all-in-one -t arti:latest .

# Run with persistent /data volume
docker run -d \
  --name arti \
  --restart unless-stopped \
  -p 4000:4000 \
  -p 4001:4001 \
  -p 4002:4002 \
  -v arti-data:/data \
  -e AUTH_MODE=local \
  -e DATABASE_URL=pglite:///data/pgdata \
  -e STORAGE_DRIVER=local \
  -e STORAGE_LOCAL_DIR=/data/blobs \
  arti:latest
```

- **Studio & API:** `http://localhost:4000`
- **Isolated Preview Origin:** `http://localhost:4001` (distinct origin by port)
- **Streamable HTTP MCP:** `http://localhost:4002/mcp`

> [!IMPORTANT]
> **Persistence:** Stopping, removing, and recreating the container with the same `-v arti-data:/data` volume preserves all PGlite database tables and content-addressed SHA-256 artifact blobs.
>
> **Network exposure in `local` mode:** If you expose the container beyond `localhost`, set `ARTI_API_KEY=<strong-random-key>` so mutating API and MCP endpoints require `Authorization: Bearer <key>`, or switch to the production multi-user stack below.

---

## 3. Production Docker Compose + Caddy (Origin-Isolated TLS)

For teams or internet-facing deployments, run the multi-service stack in `docker-compose.yml`:

- `postgres` — PostgreSQL 16
- `minio` *(optional `--profile s3`)* — S3-compatible object storage (or configure external AWS S3 / Cloudflare R2)
- `api`, `preview`, `web`, `mcp`, `inspector` — Individual non-root (`UID 1001`) containers with `HEALTHCHECK`
- `caddy` — Automatic HTTPS reverse proxy enforcing **origin isolation** between Studio/API/MCP and previews

### 3.1 DNS Setup

Create two DNS records pointing to your host's public IP:

| Record | Target | Purpose |
|---|---|---|
| `A` / `AAAA` `arti.example.com` | `<server-ip>` | Web Studio, `/v1/*` API, and `/mcp` |
| `A` / `AAAA` `*.preview.arti.example.com` | `<server-ip>` | Dedicated sandboxed `apps/preview` origin |

For wildcard HTTPS certificates (`*.preview.arti.example.com`), Caddy uses ACME DNS-01 (e.g., Cloudflare, Route 53, DigitalOcean). If you do not have wildcard DNS-01 available, you can use a single dedicated subdomain such as `preview.arti.example.com` — Arti still enforces strict cross-origin isolation as long as `PREVIEW_ORIGIN` differs from `WEB_ORIGIN` and `API_ORIGIN`.

### 3.2 Configure Production `.env`

Copy `.env.example` to `.env` and generate strong secrets (**never reuse dev defaults**):

```bash
cp .env.example .env

# Generate 32-byte hex secrets
openssl rand -hex 32   # -> JWT_SECRET
openssl rand -hex 32   # -> INSPECTOR_INTERNAL_TOKEN
openssl rand -hex 24   # -> POSTGRES_PASSWORD
```

Minimum production settings in `.env`:

```dotenv
NODE_ENV=production
LOG_LEVEL=info

AUTH_MODE=multi-user
ALLOW_REGISTRATION=true

# Origins MUST be distinct (WEB_ORIGIN !== PREVIEW_ORIGIN)
WEB_ORIGIN=https://arti.example.com
API_ORIGIN=https://arti.example.com
MCP_ORIGIN=https://arti.example.com
PREVIEW_ORIGIN=https://preview.arti.example.com

# Required production secrets (>= 32 bytes for JWT_SECRET)
JWT_SECRET=<replace-with-openssl-rand-hex-32>
INSPECTOR_INTERNAL_TOKEN=<replace-with-openssl-rand-hex-32>

# PostgreSQL 16+
DATABASE_URL=postgresql://arti:<replace-with-db-password>@postgres:5432/arti

# Storage: "local" (mounted volume) or "s3" (S3 / R2 / MinIO)
STORAGE_DRIVER=s3
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=arti-blobs
S3_ACCESS_KEY_ID=<replace-with-access-key>
S3_SECRET_ACCESS_KEY=<replace-with-secret-key>
S3_FORCE_PATH_STYLE=false

# Internal service wiring
INSPECTOR_URL=http://inspector:4003
EMBED_FRAME_ANCESTORS=https://arti.example.com
```

### 3.3 Fail-Fast Production Startup Guards

When `NODE_ENV=production` or `AUTH_MODE=multi-user`, Arti aborts immediately on boot with an actionable error if any of the following invariants are violated:

1. `JWT_SECRET` is missing, shorter than 32 bytes, or set to a known development default.
2. `DATABASE_URL` is missing (or still using an ephemeral dev default in production).
3. `INSPECTOR_URL` is configured without a non-default `INSPECTOR_INTERNAL_TOKEN`.
4. `PREVIEW_ORIGIN` shares the same origin (`scheme + host + port`) as `WEB_ORIGIN` or `API_ORIGIN`.

### 3.4 Launch & Verify

```bash
# Validate Compose syntax and variable interpolation
docker compose config --quiet

# Start the production stack (add `--profile s3` if using bundled MinIO)
docker compose up -d --build

# Verify liveness and readiness
curl -fsS https://arti.example.com/healthz
curl -fsS https://arti.example.com/readyz
curl -fsS https://preview.arti.example.com/healthz
```

### 3.5 Reverse Proxy Routing (`docker/Caddyfile`)

`docker/Caddyfile` routes traffic cleanly across isolated origins:

- `arti.example.com`:
  - `/v1/*`, `/auth/*`, `/oauth/*`, `/.well-known/*`, `/healthz`, `/readyz` → `api:4000`
  - `/mcp` → `mcp:4002` (with SSE flushing enabled)
  - `/*` → `web:80` (Studio & Share Viewer SPA)
- `preview.arti.example.com`:
  - `/*` → `preview:4001` (serves only isolated artifact previews and static renderer assets)

`apps/inspector` (`:4003`) is kept **internal-only** on the Docker bridge network and is never exposed through Caddy.

### 3.6 Per-artifact Origins and Site Addresses (optional)

By default every artifact renders on `PREVIEW_ORIGIN` in an opaque sandbox: it cannot use `localStorage`, and the browser does not cache its images. With `PREVIEW_ISOLATION=true` each artifact gets its own origin, `https://<artifact ulid>.preview.arti.example.com`, and can do both. With `SITES_ORIGIN` as well, a published artifact can have a readable address, `https://<site name>-<workspace alias>.arti.example.com`.

This needs wildcard certificates, and those need a DNS API. `docker-compose.wildcard.yml` supports Route 53:

1. Point `*.arti.example.com` and `*.preview.arti.example.com` at the server.
2. Create an IAM user whose policy allows `route53:ChangeResourceRecordSets` only for `TXT` records named `_acme-challenge.arti.example.com` and `_acme-challenge.preview.arti.example.com`, plus `route53:ListResourceRecordSets` on the zone and `route53:GetChange`.
3. Add to `.env`:

```bash
COMPOSE_FILE=docker-compose.yml:docker-compose.wildcard.yml
PREVIEW_ISOLATION=true
SITES_ORIGIN=https://arti.example.com
ACME_AWS_ACCESS_KEY_ID=...
ACME_AWS_SECRET_ACCESS_KEY=...
ACME_ROUTE53_ZONE_ID=...
```

**Shared-domain risk:** with its own origin, artifact code can set cookies for the parent domain and read parent-domain cookies that are not `HttpOnly`. Arti's login cookie uses the `__Host-` prefix, which other subdomains cannot override. Check any other application on the same domain, or give previews a separate domain, before letting people you do not trust publish artifacts.

---

## 4. Environment Variables Reference

### Runtime & Observability

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | `development` | `development` or `production`. Enables strict startup validation in `production`. |
| `LOG_LEVEL` | `info` | Pino log level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`. |
| `METRICS_TOKEN` | *(unset)* | Optional Bearer token required to scrape `GET /metrics` (Prometheus exposition format). |

### Ports & Origins

| Variable | Default | Description |
|---|---|---|
| `API_PORT` | `4000` | Listen port for `apps/api`. |
| `PREVIEW_PORT` | `4001` | Listen port for `apps/preview`. |
| `MCP_PORT` | `4002` | Listen port for `apps/mcp`. |
| `INSPECTOR_PORT` | `4003` | Listen port for `apps/inspector`. |
| `WEB_PORT` | `5173` | Dev server port for `apps/web`. |
| `API_ORIGIN` | `http://localhost:4000` | Public base URL of `apps/api`. |
| `PREVIEW_ISOLATION` | `false` | Render each artifact on its own subdomain of `PREVIEW_ORIGIN` (see 3.6). |
| `SITES_ORIGIN` | *(unset)* | Parent origin of readable site addresses (see 3.6). |
| `PREVIEW_ORIGIN` | `http://localhost:4001` | Public base URL of `apps/preview`. **Must differ from `WEB_ORIGIN` and `API_ORIGIN` in production.** |
| `WEB_ORIGIN` | `http://localhost:5173` | Public base URL of `apps/web` (Studio & Share Viewer). |
| `MCP_ORIGIN` | `http://localhost:4002` | Public base URL of `apps/mcp` (used for OAuth 2.1 `resource` metadata). |
| `CORS_ORIGIN` | `*` | Allowed CORS origin(s) for `apps/api` (set to `WEB_ORIGIN` in production). |
| `ENABLE_API_DOCS` | `true` | Serve OpenAPI / interactive docs on `apps/api`. |

### Authentication & Secrets

| Variable | Default | Description |
|---|---|---|
| `AUTH_MODE` | `local` | `local` (single-user zero-login) or `multi-user` (accounts, sessions, API keys, OAuth 2.1). |
| `ARTI_API_KEY` | *(unset)* | Optional static Bearer key for `AUTH_MODE=local` protection or `apps/mcp` upstream auth. |
| `ALLOW_REGISTRATION` | `true` | Allow new user sign-ups in `AUTH_MODE=multi-user`. Set `false` for invite-only/locked instances. |
| `JWT_SECRET` | *(dev fallback)* | HS256 signing secret (`>= 32` bytes) for session JWTs and 5-minute preview capability tokens. **Required in production.** |

### Database & Storage

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `pglite://./data/pgdata` | `pglite://<dir>` for embedded PGlite, or `postgresql://user:pass@host:5432/db` for PostgreSQL 16+. |
| `STORAGE_DRIVER` | `local` | `local` (filesystem) or `s3` (AWS S3, Cloudflare R2, MinIO). |
| `STORAGE_LOCAL_DIR` | `./data/blobs` | Directory for SHA-256 content-addressed blobs when `STORAGE_DRIVER=local`. |
| `S3_ENDPOINT` | *(unset)* | Custom S3 endpoint URL (required for R2 / MinIO; omit for standard AWS S3). |
| `S3_REGION` | `us-east-1` | S3 bucket region (use `auto` for Cloudflare R2). |
| `S3_BUCKET` | *(unset)* | Target S3/R2 bucket name. |
| `S3_ACCESS_KEY_ID` | *(unset)* | S3/R2 access key ID. |
| `S3_SECRET_ACCESS_KEY` | *(unset)* | S3/R2 secret access key. |
| `S3_FORCE_PATH_STYLE` | `false` | Set `true` for MinIO or path-style S3 endpoints. |
| `MAX_ARTIFACT_BYTES` | `5242880` | Maximum text payload of an artifact version in bytes (default 5 MiB). Uploaded images have their own limits below. |
| `MAX_ARTIFACT_ASSET_BYTES` | `10485760` | Largest single uploaded file in bytes. Text files also count towards `MAX_ARTIFACT_BYTES`. Cannot exceed the default (10 MiB). |
| `MAX_ARTIFACT_ASSETS_TOTAL_BYTES` | `52428800` | Largest total of uploaded images in one version, in bytes. Cannot exceed the default (50 MiB). |

### Preview, MCP & Inspector

| Variable | Default | Description |
|---|---|---|
| `ALLOW_PUBLIC_EMBEDS` | `true` | Allow public/unlisted share previews to be embedded in external iframes. |
| `EMBED_FRAME_ANCESTORS` | `*` | CSP `frame-ancestors` allowlist for public embeds (restrict to trusted host origins in production). |
| `MCP_ALLOWED_ORIGINS` | *(unset)* | Comma-separated origin allowlist for Streamable HTTP MCP requests. |
| `INSPECTOR_URL` | *(unset)* | Internal URL of `apps/inspector` (e.g., `http://inspector:4003`). Omit to disable headless inspection gracefully. |
| `INSPECTOR_INTERNAL_TOKEN` | *(dev fallback)* | Shared bearer token authenticating `apps/api` → `apps/inspector` calls. **Required in production when `INSPECTOR_URL` is set.** |
| `INSPECTOR_CONCURRENCY` | `2` | Maximum concurrent Playwright `BrowserContext` jobs (1–32). |
| `INSPECTOR_TIMEOUT_MS` | `15000` | Hard per-job Playwright timeout in milliseconds. |
| `INSPECTOR_MAX_CONSOLE_ENTRIES` | `100` | Maximum console entries captured per inspection run. |
| `INSPECTOR_MAX_SCREENSHOT_BYTES` | `2097152` | Maximum PNG screenshot size in bytes (default 2 MiB). |

---

## 5. Operational Endpoints

Every backend service (`api`, `preview`, `mcp`, `inspector`) exposes:

- `GET /healthz` → `200 { "status": "ok", "service": "...", "version": "...", "uptimeSeconds": 123 }` (process liveness).
- `GET /readyz` → `200` when dependencies (database, blob storage, or Playwright browser pool) are reachable; `503 Service Unavailable` otherwise.
- `GET /metrics` → Prometheus text exposition format (HTTP latency histograms, compile durations, active SSE streams, inspector queue depth). When `METRICS_TOKEN` is set, include `Authorization: Bearer <METRICS_TOKEN>`.

All services handle `SIGTERM` and `SIGINT` gracefully: draining active HTTP requests, closing SSE streams cleanly, releasing database connection pools, and shutting down the Playwright browser pool before exiting.

---

## 6. Backup & Restore Runbook

### 6.1 PostgreSQL + Blob Storage (`scripts/backup.sh` & `scripts/restore-verify.sh`)

Arti includes automated backup and non-destructive restore-verification scripts for production PostgreSQL deployments:

```bash
# Create a timestamped backup (pg_dump + storage manifest + SHA-256 checksums)
DATABASE_URL="postgresql://arti:<password>@localhost:5432/arti" \
STORAGE_LOCAL_DIR="/var/lib/arti/blobs" \
BACKUP_DIR="/var/backups/arti" \
./scripts/backup.sh
```

`scripts/backup.sh` produces a self-contained directory containing:
- `database.sql.gz` (or custom-format `pg_dump`)
- `storage-manifest.json` (inventory and SHA-256 hashes of stored blobs)
- `SHA256SUMS` (integrity manifest for the backup archive)

Always verify backups periodically without touching production data using `scripts/restore-verify.sh`:

```bash
# Restore into an isolated scratch PostgreSQL instance and verify row counts + blob checksums
SCRATCH_DATABASE_URL="postgresql://arti:<password>@localhost:5433/arti_verify" \
./scripts/restore-verify.sh /var/backups/arti/<timestamp>
```

`scripts/restore-verify.sh`:
1. Validates `SHA256SUMS` for the backup bundle.
2. Restores the SQL dump into the scratch database (never mutating production).
3. Verifies expected core table row counts (`users`, `workspaces`, `artifacts`, `artifact_versions`, `artifact_files`).
4. Cross-checks blob SHA-256 checksums against `storage-manifest.json`.

### 6.2 Local PGlite / All-in-One Container Backups

When running with embedded PGlite + Local FS (`AUTH_MODE=local`), all persistent state lives in a single directory (`./data` or the `/data` Docker volume):

```bash
# Stop the container briefly for a consistent PGlite snapshot, then archive the volume
docker stop arti
docker run --rm -v arti-data:/data -v "$(pwd)/backups:/backups" alpine \
  tar -czf "/backups/arti-data-$(date +%Y%m%d-%H%M%S).tar.gz" -C /data .
docker start arti
```
