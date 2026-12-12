# Cloud-Readiness & Horizontal Scaling Blueprint

Arti is engineered so that moving from a single self-hosted node to a horizontally scaled, multi-region cloud deployment requires **configuration and infrastructure adapters — not application forks**.

> [!NOTE]
> Managed cloud control planes, billing/Stripe integration, Terraform/CDK modules, and Helm charts are intentionally out of scope for the MVP repository. This document defines the target architecture and extension seams built into the codebase today.

---

## 1. Stateless Service Topology

All HTTP services are stateless by design once externalized to managed PostgreSQL, S3/R2, and Redis:

```mermaid
flowchart TB
  Edge["CDN / Edge TLS\narti.dev + *.arti-usercontent.com"]

  subgraph Stateless["Horizontally Scalable Replicas"]
    Web["apps/web (Static SPA / CDN)"]
    API["apps/api x N"]
    Preview["apps/preview x N"]
    MCP["apps/mcp x N"]
  end

  subgraph IsolatedWorkers["Isolated Worker Pool"]
    Inspector["apps/inspector x M\n(No DB / No User Secrets)"]
  end

  subgraph ManagedData["Managed State"]
    PG[("Managed PostgreSQL 16+\nPgBouncer + RLS")]
    S3[("S3 / Cloudflare R2\nSHA-256 Blobs")]
    Redis[("Managed Redis\nStreamBroker + RateLimitStore")]
  end

  Edge --> Web
  Edge --> API
  Edge --> MCP
  Edge --> Preview
  API --> PG
  API --> S3
  API --> Redis
  MCP --> API
  Preview -. "5-min signed token" .-> API
  API -. "signed preview URL" .-> Inspector
  Inspector -. "strict allowlist" .-> Preview
```

### Scaling Characteristics per Service

| Service | Scaling Dimension | Statefulness | Notes |
|---|---|---|---|
| `apps/web` | Global CDN / static edge | Stateless | Built static bundle; inject runtime origins via config endpoint (`GET /v1/config`). |
| `apps/api` | CPU / SSE connections | Stateless with Redis | Scale behind an HTTP/1.1 or HTTP/2 load balancer supporting long-lived SSE streams. |
| `apps/preview` | CPU / compile throughput | Stateless | Fetches immutable blobs via signed capability tokens; safe to cache immutable version assets aggressively. |
| `apps/mcp` | Concurrent MCP calls | Stateless | Streamable HTTP (`/mcp`) creates per-request stateless MCP server instances; no sticky sessions required. |
| `apps/inspector` | Memory / Chromium workers | Ephemeral contexts | Scale horizontally on isolated worker nodes with bounded `INSPECTOR_CONCURRENCY` (2–4 per pod) and strict egress firewall rules. |

---

## 2. Managed PostgreSQL 16+ & Row-Level Security (RLS)

Arti uses Drizzle ORM (`packages/db`) with identical PostgreSQL dialect parity between local PGlite and production PostgreSQL 16+.

- **Connection Pooling:** Place PgBouncer (transaction pooling mode) or AWS RDS Proxy / Neon Pooler in front of managed PostgreSQL so N replicas of `apps/api` do not exhaust DB connections.
- **Tenant Isolation & RLS Parity:** Every workspace-scoped table (`artifacts`, `artifact_versions`, `artifact_files`, `api_keys`, `shares`) carries `workspace_id` / `owner_id`. Application services enforce explicit workspace predicates on every query, and the schema is structured for PostgreSQL Row-Level Security (`SET LOCAL app.user_id = ...` / `SET LOCAL app.workspace_id = ...`) as defense-in-depth in multi-tenant cloud deployments.
- **Read Replicas:** Read-heavy share viewer metadata queries (`GET /v1/shares/:slug`) and artifact listings can be routed to read replicas without affecting version-commit consistency.

---

## 3. Content-Addressed Object Storage (S3 / Cloudflare R2)

Switch from Local FS to S3-compatible object storage purely via environment variables:

```dotenv
STORAGE_DRIVER=s3
S3_BUCKET=arti-prod-blobs
S3_REGION=auto
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_ACCESS_KEY_ID=<from-secret-manager>
S3_SECRET_ACCESS_KEY=<from-secret-manager>
S3_FORCE_PATH_STYLE=false
```

Because `packages/storage` addresses every blob by its **SHA-256 content hash**:
- **Zero-cost deduplication:** Unchanged files across versions and forks share a single immutable object key.
- **Immutable CDN caching:** Content-addressed blobs can be cached with `Cache-Control: public, max-age=31536000, immutable` once authorized.
- **Retention & Garbage Collection:** Soft-deleted artifacts remain recoverable during a configurable retention window before an asynchronous sweeper deletes unreferenced SHA-256 blobs from S3/R2.

---

## 4. Redis Pub/Sub Hooks: `StreamBroker` & `RateLimitStore`

Single-node deployments use in-memory implementations for zero-config startup. When scaling `apps/api` or `apps/mcp` to multiple replicas, swap two clean interfaces to Redis:

### 4.1 `StreamBroker` (Cross-Node SSE Fan-Out)

`apps/api/src/modules/streaming/broker.ts` defines the `StreamBroker` interface:

```ts
export interface StreamBroker {
  publish(artifactId: string, event: StreamEvent): void;
  subscribe(artifactId: string, listener: StreamEventListener): () => void;
  replaySince(artifactId: string, sessionId: string, lastSeq: number): ReplayResult;
  close(artifactId: string): void;
}
```

- **Single-node default:** `InMemoryStreamBroker` maintains per-artifact listener sets and a bounded per-session ring buffer (`maxBufferSize = 200`) for `Last-Event-ID` reconnect replay.
- **Multi-node cloud implementation (`RedisStreamBroker`):**
  - Publish events to a Redis Stream (`XADD arti:stream:<artifactId>:<sessionId> MAXLEN ~ 200 * ...`) and fan out via Redis Pub/Sub (`PUBLISH arti:events:<artifactId> ...`).
  - Serve `replaySince()` via `XRANGE` so a client reconnecting to a *different* `apps/api` replica seamlessly catches up without missed chunks.

### 4.2 `RateLimitStore` (Distributed Abuse Controls)

- **Single-node default:** In-memory sliding-window / lockout buckets (`LoginRateLimiter` in `apps/api/src/auth/rate-limiter.ts` and HTTP rate-limit middleware across `apps/api` and `apps/mcp`).
- **Multi-node cloud implementation (`RedisRateLimitStore`):** Back rate-limit counters and login lockout timestamps with atomic Redis `INCR` + `PEXPIRE` (or sliding-window Lua scripts) so brute-force, compile, stream, and export limits hold consistently across all replicas.

---

## 5. Wildcard Preview Domain (`*.arti-usercontent.com`) & TLS

For maximum browser-level isolation in multi-tenant cloud environments, serve each artifact on its own subdomain under a **separate registrable domain** (different eTLD+1 from the Studio):

| Surface | Origin | Purpose |
|---|---|---|
| Studio, API & MCP | `https://arti.dev` | Authenticated application, cookies, OAuth 2.1, REST, MCP |
| Artifact Previews | `https://<artifact-id>.arti-usercontent.com` | Untrusted rendered artifacts (distinct site, zero shared cookies/storage) |

Why a separate registrable domain matters:
- **Cookie & Site Isolation:** Browsers treat `arti-usercontent.com` as a completely separate site (eTLD+1) from `arti.dev`, preventing `SameSite` cookie leakage, `document.domain` tricks, and shared storage partitioning.
- **Per-Artifact Subdomains:** Isolating `<artifact-a>.arti-usercontent.com` from `<artifact-b>.arti-usercontent.com` prevents two rendered artifacts from sharing `localStorage`, IndexedDB, or Service Workers even if an embed opts into origin semantics.
- **TLS Provisioning:** Terminate wildcard TLS (`*.arti-usercontent.com`) at the edge (Cloudflare, AWS ACM + CloudFront/ALB, or Caddy with ACME DNS-01) and forward `Host` headers to `apps/preview`.
- **CSP Alignment:** Configure `EMBED_FRAME_ANCESTORS` on `apps/preview` to allow `https://arti.dev` and any approved MCP Apps host origins.

---

## 6. Observability, Health Probes & Graceful Shutdown

### 6.1 Structured JSON Logging (Pino)

All services emit single-line JSON logs via Pino suitable for Datadog, Grafana Loki, CloudWatch, or OpenTelemetry collectors:
- **Correlation:** Every HTTP request carries a request ID (`X-Request-Id`) propagated across `api` → `preview` / `inspector` calls.
- **Automatic Redaction:** `Authorization`, `Cookie`, `Set-Cookie`, `apiKey`, `plaintextKey`, `password`, OAuth codes/tokens, and preview capability tokens are redacted before serialization.

### 6.2 Prometheus `/metrics`

Each service exposes `GET /metrics` in Prometheus text exposition format (protect with `METRICS_TOKEN` in production):
- HTTP request count and latency histograms (by method, route template, and status class — never raw artifact IDs or user IDs in high-cardinality labels).
- Compiler (`packages/compiler`) build duration and error counters.
- Active SSE stream gauges (`apps/api`).
- Inspector queue depth, active Chromium contexts, and timeout/SSRF-block counters (`apps/inspector`).

### 6.3 Kubernetes / Load-Balancer Probes & Draining

Configure orchestrators using the standardized health contract:

| Probe | Endpoint | Expected Behavior |
|---|---|---|
| **Liveness** | `GET /healthz` | Returns `200` while the event loop is alive; does **not** fail on transient DB/storage blips. |
| **Readiness** | `GET /readyz` | Returns `200` only when Postgres/PGlite, blob storage, or Playwright browser pool are healthy; returns `503` otherwise to pull the pod out of rotation. |
| **Shutdown** | `SIGTERM` / `SIGINT` | Stops accepting new connections, drains in-flight requests and SSE streams, closes DB pools and Playwright browsers cleanly. Set `terminationGracePeriodSeconds: 30` (or higher for active SSE draining). |
