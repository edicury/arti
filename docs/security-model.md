# Security Model

Arti executes and renders untrusted, LLM-generated HTML, JavaScript, SVG, Markdown/MDX, and React code inside users' browsers and headless Chromium workers. Security is enforced through **defense in depth**: origin isolation, cryptographic CSP nonces, short-lived capability tokens, strict authentication & OAuth 2.1 controls, SSRF egress blocking, and secret-free telemetry.

---

## 1. Threat Model

| Threat | Primary Defenses |
|---|---|
| **XSS & Session Theft** | Dedicated `apps/preview` origin, sandboxed `<iframe>`, per-type CSP with cryptographic nonces, zero cookies/API keys passed to preview. |
| **Clickjacking & UI Redressing** | `frame-ancestors` CSP restrictions, `X-Content-Type-Options: nosniff`, strict `postMessage` bridge validation. |
| **SSRF (Playwright & OAuth CIMD)** | Strict origin allowlist in `apps/inspector` (`PREVIEW_ORIGIN`, `data:`, `blob:` only) and private-IP blocking on OAuth CIMD metadata fetches. |
| **Cross-Tenant Data Access** | Server-derived `actorId`/`workspaceId`, non-enumerating `404` on private artifacts, scoped API keys, Postgres RLS-ready schema. |
| **Credential Theft & Replay** | Argon2id password hashing, rotating `HttpOnly` refresh cookies with family reuse detection, SHA-256 hashed API keys, OAuth 2.1 PKCE `S256`. |
| **Resource Exhaustion / DoS** | File count & byte limits, bounded Playwright concurrency semaphore & hard timeouts, configurable rate limiting. |
| **Credential Leakage** | Pino automatic secret redaction, secret-free `/metrics` labels, non-root minimal containers with zero baked secrets. |

---

## 2. Dedicated Preview Origin Isolation

Untrusted artifact code **never** executes on the `apps/web` (Studio) or `apps/api` origin.

| Deployment Mode | Studio / API Origin | Isolated Preview Origin |
|---|---|---|
| Local dev / single-container | `http://localhost:5173` / `:4000` | `http://localhost:4001` (distinct origin by port) |
| Self-hosted production | `https://arti.example.com` | `https://preview.arti.example.com` or `https://<id>.preview.arti.example.com` |
| Cloud / multi-tenant | `https://arti.dev` | `https://<artifact-id>.arti-usercontent.com` (separate eTLD+1) |

### Startup Enforcement
In `NODE_ENV=production` or `AUTH_MODE=multi-user`, Arti performs a **fail-fast startup check** and refuses to boot if `PREVIEW_ORIGIN` shares the same origin (`scheme + host + port`) as `WEB_ORIGIN` or `API_ORIGIN`.

### Iframe Sandbox Rules
- Every preview `<iframe>` in `apps/web` and `ui://arti/viewer` sets:
  ```html
  sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox"
  ```
- `allow-same-origin` is **never** combined with `allow-scripts` on any iframe sharing the Studio origin, and is omitted by default on the preview origin so each iframe receives a unique opaque origin.
- **Exception, `PREVIEW_ISOLATION=true`:** each artifact renders on its own origin, a subdomain named after its ID, and Studio adds `allow-same-origin`. The preview server enforces the separation whatever the iframe allows: an artifact origin serves only that artifact, pages requested on the shared origin are redirected or forced into an opaque origin with a CSP `sandbox` directive, and unknown subdomains get a 404. Readable site addresses only frame the artifact's own origin, so an artifact that takes over a name does not inherit stored data.
- Communication between Studio and preview uses a typed, origin-checked `postMessage` bridge (ready, resize, console capture, runtime errors, theme sync).

---

## 3. Per-Type Content Security Policy (CSP) & Cryptographic Nonces

`apps/preview` (`apps/preview/src/csp.ts`) generates a fresh **128-bit cryptographic nonce** (`randomBytes(16).toString("base64")`) per response and emits a strict CSP tailored to the artifact's MIME type.

### Base Directives (All Artifact Types)

```http
default-src 'none';
base-uri 'none';
form-action 'none';
object-src 'none';
frame-ancestors <configured STUDIO/embed origins>;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:;
font-src 'self' data: https:;
```

### Per-Type `script-src` & `connect-src` Matrix

| Artifact MIME Type(s) | `script-src` | `connect-src` | Additional Sanitization |
|---|---|---|---|
| `application/vnd.arti.react`, `text/mdx` | `'nonce-<n>' 'self' <esm.sh/CDN> https://cdn.jsdelivr.net blob:` | `'none'` | VFS compiled against pinned allowlisted packages |
| `application/vnd.arti.vega-lite` | `'nonce-<n>' https://cdn.jsdelivr.net` | `'none'` | Declarative Vega-Lite JSON schema |
| `text/vnd.mermaid` | `'nonce-<n>' https://cdn.jsdelivr.net` | *(covered by `default-src 'none'`)* | Mermaid `securityLevel: 'strict'` |
| `text/html` | `'nonce-<n>' 'self'` | *(covered by `default-src 'none'`)* | Executed inside sandboxed iframe |
| `image/svg+xml`, `text/markdown`, `text/code`, `text/csv`, `application/json`, `text/vnd.slides` | `'nonce-<n>'` | *(covered by `default-src 'none'`)* | DOMPurify for static SVG; `rehype-sanitize` for Markdown |

### Additional Preview Security Headers

Every preview response sets:
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Cross-Origin-Resource-Policy: cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `X-Robots-Tag: noindex, nofollow`

---

## 4. Signed 5-Minute Preview Capability Tokens

`apps/preview` never receives user session cookies, JWT access tokens, or personal API keys.

To render a private artifact (or to invoke `apps/inspector`), `apps/api` mints a short-lived, single-artifact, version-scoped **HS256 capability JWT** (`apps/api/src/auth/preview-token.ts`, verified in `apps/preview/src/token.ts`):

- **Default TTL:** `300` seconds (**5 minutes**).
- **Required claims:**
  - `purpose: "preview"` (prevents token confusion with user access tokens)
  - `artifactId` (bound to a single artifact)
  - `versionNumber` (bound to an exact immutable version)
  - `workspaceId` (bound to the owning workspace)
- **Enforcement:** `apps/preview` strictly validates `alg: "HS256"`, `purpose === "preview"`, expiry, and claim types before fetching blobs from `apps/api`. A leaked preview token cannot read other artifacts, mutate state, or access user accounts.
- **Uploaded images:** The preview iframe has an opaque origin and cannot use cookies, so a private preview loads its images from `/p/<artifactId>/<version>/t/<token>/assets/<path>`. The token in the path is a separate `purpose: "preview_asset"` JWT, minted by `apps/preview` only while serving a page whose own preview token was valid. It cannot open the page or call the API, and outside HTML artifacts it opens only images. It stays the same for a 12-hour window so that browsers can reuse cached images, and therefore remains valid for 12 to 24 hours. Every request still checks with the API that the artifact exists. `apps/preview` redacts it from its error logs, `Referrer-Policy: no-referrer` keeps it out of referrers, and the HTML export removes the `<base>` element that carries it. Code inside the artifact can read the token, which grants access only to that artifact version until it expires.

### Private Site Passwords

A private artifact with a site address shows a password page there. The page and its API response reveal neither the title nor the ID, but they do confirm that the address is in use.

- **Storage and guessing:** passwords have at least 8 characters and are stored as Argon2id hashes. Five wrong guesses from one IP address within 15 minutes lock that address out of the site. Attempts are counted in the memory of the API process.
- **Session:** a correct password sets an `HttpOnly`, `__Host-` cookie on the site address, valid for 7 days. It holds a signed token tied to the artifact and the current password, so changing the password signs every visitor out.
- **Access:** each visit exchanges the cookie for a 5-minute preview token for the published version. Removing the site name, changing the password, or deleting the artifact stops new visits; images already loaded can be fetched again for up to 24 hours by whoever holds their URLs.

### File Upload Tickets

`POST /v1/artifacts/{id}/assets/upload-ticket` requires `artifacts:write` and returns a signed URL, so an agent can upload text files and images with `curl` without putting an API key in the command or file content in the model context.

- **Scope:** An HS256 JWT with `purpose: "artifact_asset_upload"`, bound to one workspace, one artifact, a digest of the exact set of paths, and a byte limit. The upload must contain exactly those paths.
- **Lifetime:** 120 seconds by default, 300 at most. A ticket works for one successful upload; a failed upload releases it. Used tickets are tracked in the memory of the API process, so this check does not span replicas or restarts.
- **Content checks:** At an image extension (PNG, JPEG, GIF, WebP, AVIF) the file's leading bytes must match that type. Any other file, SVG included, must be UTF-8 text without NUL bytes and is stored exactly as if it had been sent through `files`, with the same sandboxing when rendered. Other binary formats are refused.

---

## 5. Dual-Mode Authentication (`local` vs `multi-user`)

### `AUTH_MODE=local` (Default)
- Zero-login single-user mode backed by a deterministic local owner/workspace record.
- Optional `ARTI_API_KEY`: when set, mutating API/MCP requests require `Authorization: Bearer <key>`.
- Startup logs a prominent warning if bound to a non-loopback address in `local` mode without `ARTI_API_KEY`.

### `AUTH_MODE=multi-user`
- Full user accounts, workspaces, session cookies, scoped personal API keys, and OAuth 2.1 Resource Server.
- Registration can be disabled via `ALLOW_REGISTRATION=false`.
- Enforces fail-fast startup validation (`JWT_SECRET >= 32` bytes, `DATABASE_URL`, distinct `PREVIEW_ORIGIN`).

---

## 6. Password Hashing, Web Sessions & Reuse Detection

- **Argon2id Password Hashing:** Passwords are hashed with `@node-rs/argon2` (`ARGON2ID`, `memoryCost: 19_456`, `timeCost: 2`, `parallelism: 1`) and verified in constant time. Login, registration, and error paths are non-enumerating.
- **Login Rate Limiting:** `LoginRateLimiter` tracks failed attempts per email and IP address (default 5 attempts per 15-minute window) with exponential lockout backoff.
- **Short-Lived Access JWTs + Rotating Refresh Cookies:**
  - Browser sessions receive a short-lived JWT access token (`15 min`) paired with an `HttpOnly`, `SameSite=Lax` (`Secure` over HTTPS) refresh cookie.
  - Every refresh rotates the refresh token within a tracked **token family** (stored as SHA-256 hashes, never plaintext).
  - **Reuse Detection:** Presenting an already-rotated refresh token immediately revokes the entire token family, terminating both the attacker's and victim's compromised session.

---

## 7. Scoped Personal API Keys

Personal API keys follow the structured format:

```text
arti_live_<8-hex-prefix>_<high-entropy-secret>
```

- **Storage:** Only `keyPrefix` (for UI identification) and `SHA-256(fullKey)` are stored in the database. The plaintext key is displayed **once** at creation time.
- **Least-Privilege Scopes (`packages/shared/src/auth.ts`):**
  - `artifacts:read` — Read artifacts, versions, diffs, and inspect
  - `artifacts:write` — Create, update, revert, and stream artifacts
  - `artifacts:delete` — Soft-delete artifacts
  - `shares:write` — Publish, update visibility, and revoke/rotate share slugs
  - `keys:manage` — Create, list, and revoke personal API keys
- **Lifecycle:** Keys support optional expiration (`expiresAt`), `lastUsedAt` tracking, and instant revocation (`revokedAt`).

---

## 8. OAuth 2.1 Resource Server (Remote MCP Clients)

In `AUTH_MODE=multi-user`, `apps/api` and `apps/mcp` implement an OAuth 2.1 Resource Server (`apps/api/src/auth/oauth-service.ts`) tailored for remote MCP hosts:

- **Discovery (RFC 9728 & RFC 8414):**
  - `GET /.well-known/oauth-protected-resource` advertises `resource`, `authorization_servers`, `scopes_supported`, and `bearer_methods_supported: ["header"]`.
  - `GET /.well-known/oauth-authorization-server` advertises authorization, token, registration, and revocation endpoints plus `code_challenge_methods_supported: ["S256"]` and `client_id_metadata_document_supported: true`.
- **Mandatory PKCE `S256` & Resource Binding:** Plain code challenges and implicit grants are rejected. Authorization codes (10-minute TTL, single-use) and tokens are bound to `client_id`, `redirect_uri`, `code_challenge`, and the target `resource` indicator.
- **SSRF-Safe CIMD + DCR Fallback:**
  - **Client ID Metadata Documents (CIMD):** URL-based `client_id` documents are fetched with strict HTTPS + SSRF validation (rejecting loopback, RFC 1918 private ranges, link-local/metadata IPs, and non-HTTPS schemes) and cached for 1 hour.
  - **Dynamic Client Registration (DCR):** Supported as a fallback for MCP clients that do not yet implement CIMD, with strict `redirect_uris` and `grant_types` validation.
- **Token Security:** OAuth access tokens (1-hour TTL) and rotating refresh tokens (30-day TTL) are stored as SHA-256 hashes and support RFC 7009 revocation.

---

## 9. Visibility & Cross-Tenant Isolation

- **`private`:** Accessible only to the owning workspace/user. Unauthenticated or cross-tenant requests return `404 Not Found` (non-enumerating).
- **`unlisted`:** Read-only access via a high-entropy share slug; excluded from public listings and served with `X-Robots-Tag: noindex, nofollow`.
- **`public`:** Read-only access via share slug.
- **Authoritative Identity:** All mutating endpoints derive `userId` and `workspaceId` strictly from the verified session, API key, or OAuth token — never from client-supplied request bodies.

---

## 10. Headless Playwright SSRF & Egress Blocking (`apps/inspector`)

`apps/inspector` renders untrusted artifacts in headless Chromium and is isolated as a high-risk workload:

- **Strict Egress Allowlist (`apps/inspector/src/ssrf.ts`):**
  - Both the top-level target (`assertAllowedPreviewTarget`) and every Playwright intercepted network request (`isAllowedInspectorRequestUrl`) allow **only**:
    1. Exact origin match against the configured `PREVIEW_ORIGIN` (`http:` / `https:`)
    2. `data:` URLs
    3. `blob:` URLs
  - **Everything else is blocked by default:** loopback (`127.0.0.0/8`, `::1`), RFC 1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), cloud metadata endpoints (`169.254.169.254`), IPv6 ULA/link-local (`fc00::/7`, `fe80::/10`), non-HTTP schemes (`file:`, `ws:`, `ftp:`), and arbitrary public internet hosts.
- **Ephemeral Isolation:** Every inspection, thumbnail, or PDF job runs in a fresh `BrowserContext` that is immediately destroyed on completion (zero persistent cookies, cache, or storage).
- **Zero Privileges & Bounded Resources:**
  - `apps/inspector` holds **no database credentials** and **no user API keys**; it accepts only signed preview URLs from `apps/api` authenticated via `INSPECTOR_INTERNAL_TOKEN`.
  - Protected by a bounded concurrency semaphore (`INSPECTOR_CONCURRENCY`, default `2`), hard job timeouts (`INSPECTOR_TIMEOUT_MS`, default `15000ms`), and byte caps (`INSPECTOR_MAX_SCREENSHOT_BYTES`).
  - Runs as non-root `UID 1001` in its container image.

---

## 11. Secret-Free Telemetry & Container Hardening

- **Zero Phone-Home Telemetry:** Self-hosted instances send zero analytics, crash reports, or update pings to external servers.
- **Log & Metric Redaction:** Pino automatically redacts `Authorization`, `Cookie`, `Set-Cookie`, `apiKey`, `plaintextKey`, `password`, OAuth codes/tokens, and preview capability tokens. Error responses and Prometheus `/metrics` labels never emit secrets or private artifact source code.
- **Minimal Non-Root Containers:** All Dockerfiles (`docker/Dockerfile.*`) use multi-stage builds with pruned production dependencies, run as non-root `UID 1001`, declare `HEALTHCHECK`, and contain zero `.env` files or build-time secrets.
