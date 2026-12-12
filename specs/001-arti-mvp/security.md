# Security, Isolation, Auth & Operations

## 1. Threat model
`arti` renders untrusted, LLM-generated HTML, JavaScript, SVG, and React code inside users' browsers and headless Chromium workers. The primary threats are:
1. **Cross-Site Scripting (XSS) & session theft:** Malicious artifact JS attempting to steal Studio cookies, JWTs, `localStorage`, or invoke authenticated `/v1/*` API mutations on behalf of the viewer.
2. **Clickjacking & UI redressing:** Untrusted artifacts impersonating Studio chrome or capturing user credentials.
3. **Server-Side Request Forgery (SSRF):** Artifacts loaded by `apps/inspector` (Playwright) attempting to probe `127.0.0.1`, Docker internal DNS, or cloud metadata endpoints (`169.254.169.254`).
4. **Cross-tenant data access (`AUTH_MODE=multi-user`):** One user reading, modifying, inspecting, or deleting another user's private artifacts or API keys.
5. **Resource exhaustion & DoS:** Infinite JS loops, memory bombs, zip/blob bombs, or unbounded concurrent Playwright renders.
6. **Credential leakage:** API keys, OAuth tokens, or secrets logged to stdout, exposed in error payloads, or passed into preview iframes.

## 2. Preview origin isolation & sandboxing
Untrusted artifact code **never** executes on the `apps/web` (Studio) or `apps/api` origin.

| Deployment Mode | Studio / API Origin | Isolated Preview Origin |
|---|---|---|
| Local dev / simple self-host | `http://localhost:3000` / `:4000` | `http://localhost:4001` (distinct origin by port) |
| Self-host with wildcard DNS | `https://arti.example.com` | `https://<artifact-id>.arti.local` or `https://<artifact-id>.preview.example.com` |
| Hosted cloud (future) | `https://arti.dev` | `https://<artifact-id>.arti-usercontent.com` |

### Iframe sandbox & header rules
- Every preview `<iframe>` in `apps/web` and `ui://arti/viewer` MUST set:
  ```html
  sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"
  ```
- **NEVER** combine `allow-scripts` with `allow-same-origin` on any iframe sharing the Studio origin. Even on the separate `apps/preview` origin, `allow-same-origin` is omitted by default (unique opaque origin per iframe) unless a specific renderer requires Storage/ESM origin semantics on per-artifact subdomains (`<id>.arti-usercontent.com`).
- `apps/preview` sets `Cross-Origin-Resource-Policy: cross-origin`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`.
- Private artifact previews are authorized via short-lived, single-artifact, version-scoped HMAC/JWT **preview tokens** (TTL ≤ 5 minutes) passed only to `apps/preview` to fetch blobs from `apps/api`/storage — never the user's session cookie or Bearer API key.

## 3. Content Security Policy (CSP) matrix
`apps/preview` emits a strict CSP header tailored to the artifact type:

| Artifact Type | `script-src` | `connect-src` | `img-src` | `style-src` | `object-src` / `base-uri` |
|---|---|---|---|---|---|
| `application/vnd.arti.react`, `text/mdx` | `'self' 'unsafe-inline' https://esm.sh` *(or self-hosted mirror)* | `'none'` *(opt-in allowlist)* | `'self' data: blob: https:` | `'self' 'unsafe-inline'` | `'none'` / `'none'` |
| `text/html` | `'self' 'unsafe-inline' https://esm.sh` | `'none'` *(opt-in allowlist)* | `'self' data: blob: https:` | `'self' 'unsafe-inline'` | `'none'` / `'none'` |
| `image/svg+xml` (static) | `'none'` | `'none'` | `'self' data:` | `'unsafe-inline'` | `'none'` / `'none'` |
| `text/vnd.mermaid`, `text/markdown`, `text/code`, `text/csv`, `application/json`, `application/vnd.arti.vega-lite`, `text/vnd.slides` | `'self'` (built-in renderer bundle only) | `'none'` | `'self' data: blob: https:` | `'self' 'unsafe-inline'` | `'none'` / `'none'` |

- `frame-ancestors` on `apps/preview` restricts embedding to configured `STUDIO_ORIGIN` and allowed MCP Apps host origins (configurable via `PREVIEW_FRAME_ANCESTORS`).
- `connect-src 'none'` by default prevents artifacts from exfiltrating data or making unauthorized external network calls; self-host operators can configure an explicit allowlist if needed.

## 4. Authentication & authorization

### Dual auth modes (`AUTH_MODE`)
1. **`AUTH_MODE=local` (default):**
   - Zero-login single-user mode backed by a deterministic local owner record.
   - Optional `ARTI_LOCAL_API_KEY`: when set, mutating API/MCP requests require `Authorization: Bearer <key>` while local Studio remains accessible on loopback.
   - Startup emits a clear warning if bound to `0.0.0.0` in `local` mode without `ARTI_LOCAL_API_KEY`.
2. **`AUTH_MODE=multi-user`:**
   - **Passwords:** Argon2id (`memoryCost >= 64 MiB`, `timeCost >= 3`, `parallelism >= 1`). Non-enumerating login/register/recovery responses.
   - **Web sessions:** Short-lived JWT access tokens (15 min) + rotating `HttpOnly`, `Secure`, `SameSite=Lax` refresh cookies (7–30 days) with reuse detection and immediate family revocation on replay.
   - **Personal Bearer API keys:** Format `arti_pat_<prefix>_<secret>`. Only `prefix` and `SHA-256(secret)` are stored; plaintext is shown once at creation. Keys carry explicit scopes (`artifacts:read`, `artifacts:write`, `artifacts:inspect`, `artifacts:publish`, `artifacts:delete`), optional expiry, and instant revocation.
   - **OAuth 2.1 Resource Server (for remote MCP clients):**
     - Implements **RFC 9728** (`/.well-known/oauth-protected-resource`) and Authorization Server Metadata (`/.well-known/oauth-authorization-server`).
     - Enforces **PKCE S256** (no implicit or plain code challenge) and strict `resource` indicator binding.
     - Supports **Client ID Metadata Documents (CIMD)** as the primary client identification mechanism, with **Dynamic Client Registration (DCR)** fallback for clients that do not yet support CIMD.

## 5. Visibility, tenancy & data isolation
- Every artifact has an `ownerId` and `visibility` (`private` | `unlisted` | `public`).
- **Private:** Accessible only to `ownerId` (or local user). Unauthenticated or non-owner requests return `404 Not Found` (non-enumerating).
- **Unlisted:** Accessible read-only via a high-entropy random share slug (`>= 128 bits`, e.g., 22-char base64url). Never listed in public endpoints or search engines (`X-Robots-Tag: noindex`).
- **Public:** Accessible read-only via share slug and eligible for public owner gallery views.
- Mutations (`update`, `delete`, `publish`, `revoke-share`) always derive `actorId` from the verified session/API key/OAuth token — never from request body parameters.
- In `multi-user` mode on PostgreSQL, `owner_id` scoping is enforced in service queries and designed for Postgres Row-Level Security (`SET LOCAL app.user_id`) parity; CI includes a cross-tenant isolation test suite across REST and MCP endpoints.

## 6. Headless inspector hardening (`apps/inspector`)
`apps/inspector` executes untrusted artifacts inside Chromium and is treated as a high-risk workload:
- Runs in a separate process/container as an **unprivileged non-root user** with read-only root filesystem (except `/tmp`) and dropped Linux capabilities.
- Each `inspect_artifact` / thumbnail / PDF job runs in a fresh, ephemeral `BrowserContext` destroyed immediately after completion (zero persistent cookies, cache, or storage).
- **SSRF protection:** Playwright route interception + DNS resolution check blocks all requests to private/reserved IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`) except the explicitly configured `PREVIEW_INTERNAL_ORIGIN` (and optional `esm.sh` CDN allowlist).
- **Strict budgets:** Hard navigation timeout (`10s`), total job timeout (`20s`), bounded concurrency queue (default `2`–`4` workers), and per-context memory watchdog to kill runaway infinite-loop scripts.
- `apps/inspector` holds **no database credentials** and **no user API keys**; it receives only a short-lived signed preview URL from `apps/api`.

## 7. Input validation, quotas & abuse controls
- All REST, MCP, and CLI inputs are validated with shared Zod schemas (`packages/shared`).
- Strict limits enforced before storage writes: max 64 files/version, 5 MiB/file, 20 MiB/version, max 500 concurrent SSE streams/node.
- Rate limiting per IP, per API key, and per user (stricter limits on auth endpoints, `inspect_artifact`, and PDF/PNG exports).
- Static SVGs pass through DOMPurify; Markdown passes through `rehype-sanitize`; Mermaid enforces `securityLevel: 'strict'`.
- Structured audit logs record actor, action, artifact ID, and version while redacting `Authorization` headers, cookies, API keys, and preview tokens.

## 8. Operations, secrets & backup lifecycle
- Required secrets (`JWT_SECRET`, `PREVIEW_TOKEN_SECRET`, `DB_URL`, `S3_*`) are injected exclusively via environment variables / secret managers; never committed to git.
- Self-hosted Docker Compose documents automated PostgreSQL (`pg_dump`) + blob storage backup and restore verification; local PGlite + Local FS backups are a single directory snapshot.
- Soft-deleted artifacts enter a configurable retention window before blob garbage collection sweeps unreferenced SHA-256 blobs.
