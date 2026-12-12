# Phase 03 — Auth, API keys, and OAuth 2.1 Resource Server

**Status:** ✅ COMPLETE
**Dependencies:** 02 (Core REST API and versioning).
**Type:** Auth DB schema + migrations (`packages/db`), auth contracts (`packages/shared`), dual-mode auth engine, API keys, and OAuth 2.1 Resource Server in `apps/api`.
**Execution:** main thread = auth contracts, DB schema/migrations, `AUTH_MODE=local` + `AUTH_MODE=multi-user` (Argon2id, JWT, rotating `HttpOnly` refresh cookies), and workspace authorization middleware; subagent A = scoped Bearer API keys + OAuth 2.1 Resource Server (RFC 9728, PKCE S256, CIMD + DCR) and security test suite.

## Scope
- **Dual-mode auth (`AUTH_MODE=local | multi-user`)**:
  - `AUTH_MODE=local` (default for zero-friction self-hosting): no login wall; browser requests resolve to the seeded `local-owner` user and `wks_local` workspace. If `ARTI_API_KEY` is configured, non-browser/Bearer requests validate against it using constant-time comparison.
  - `AUTH_MODE=multi-user`: full multi-tenant authentication & per-user workspace isolation.
- **Email/password & session auth (`multi-user`)**:
  - Sign-up (`POST /v1/auth/register`, gated by `ALLOW_REGISTRATION=true|false`), sign-in (`POST /v1/auth/login`), sign-out (`POST /v1/auth/logout`), current user (`GET /v1/auth/me`), and refresh (`POST /v1/auth/refresh`).
  - Password hashing via **Argon2id** (`@node-rs/argon2` or `argon2`).
  - Short-lived access JWT (15 min, signed with `JWT_SECRET` / Ed25519 key) + rotating single-use refresh token stored in `HttpOnly; SameSite=Lax; Path=/v1/auth` cookie (`Secure` in prod). Refresh token replay revokes the entire session family.
  - Per-IP and per-account login rate limiting + lockout backoff.
- **Scoped Bearer API Keys**:
  - Format `arti_live_<8-char-prefix>_<32-byte-random>` (only the SHA-256 hash is persisted; plaintext returned once on creation).
  - Granular scopes: `artifacts:read`, `artifacts:write`, `artifacts:delete`, `shares:write`, `keys:manage`.
  - CRUD endpoints: `POST /v1/api-keys`, `GET /v1/api-keys`, `DELETE /v1/api-keys/:id`; updates `last_used_at` asynchronously.
- **OAuth 2.1 Resource Server & Authorization endpoints (for MCP / external AI agents)**:
  - RFC 9728 Protected Resource Metadata at `GET /.well-known/oauth-protected-resource`.
  - RFC 8414 Authorization Server Metadata at `GET /.well-known/oauth-authorization-server`.
  - Authorization Code flow with mandatory **PKCE S256** (`GET/POST /oauth/authorize`, `POST /oauth/token`, `POST /oauth/revoke`), strict `redirect_uri` exact matching, and audience (`resource`) binding.
  - Client registration supporting both **DCR** (Dynamic Client Registration, RFC 7591 `POST /oauth/register`) and **CIMD** (Client ID Metadata Documents — HTTPS URL `client_id` fetched, validated, and cached with SSRF protection).
  - Unauthenticated requests to protected endpoints return `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"`.
- **Workspace & ownership authorization**:
  - Enforced across all `/v1/artifacts*`, `/v1/shares*`, and `/v1/api-keys*` routes; public `/v1/public/shares/:slug` remains anonymously readable for non-expired links.
  - `GET /v1/config` public endpoint exposing `{ authMode, registrationEnabled, previewOrigin }` for the Studio UI.
- **Out of scope:** Social OAuth login (Google/GitHub), MFA/TOTP, team RBAC beyond personal workspaces, email delivery (password reset emails deferred).

## Core invariants
1. **Zero secrets in DB or logs**: Passwords use Argon2id; refresh tokens, API keys, OAuth auth codes, and OAuth tokens are stored strictly as SHA-256 hashes; never logged.
2. **Refresh family reuse detection**: Presenting an already-rotated refresh token immediately revokes all tokens in that `family_id` and returns `401`.
3. **Strict scope & tenant isolation**: A valid token for User A or a read-only API key (`artifacts:read`) can never read User B's private artifacts or perform `artifacts:write` mutations.
4. **PKCE S256 mandatory & SSRF-safe CIMD**: OAuth rejects `plain` PKCE or missing `code_challenge`; CIMD fetcher rejects private/loopback IPs and non-HTTPS URLs.

## Data model / API surface
- **New tables (`packages/db/src/schema/auth.ts`)**:
  - `users`: `id`, `email` (UNIQUE), `name`, `password_hash`, `created_at`, `updated_at`.
  - `sessions`: `id`, `user_id` (FK), `family_id`, `refresh_token_hash` (UNIQUE), `replaced_by_session_id`, `user_agent`, `ip_address`, `expires_at`, `revoked_at`, `created_at`.
  - `api_keys`: `id`, `user_id` (FK), `workspace_id` (FK), `name`, `key_prefix`, `key_hash` (UNIQUE), `scopes` (`jsonb`), `expires_at`, `last_used_at`, `revoked_at`, `created_at`.
  - `oauth_clients`: `client_id` (PK), `registration_type` (`dcr | cimd`), `client_name`, `redirect_uris` (`jsonb`), `grant_types` (`jsonb`), `metadata_cached_until`, `created_at`.
  - `oauth_auth_codes`: `code_hash` (PK), `client_id` (FK), `user_id` (FK), `workspace_id` (FK), `redirect_uri`, `scope`, `resource`, `code_challenge`, `code_challenge_method`, `expires_at`, `consumed_at`, `created_at`.
  - `oauth_tokens`: `id`, `token_hash` (UNIQUE), `token_type` (`access | refresh`), `client_id` (FK), `user_id` (FK), `workspace_id` (FK), `scope`, `resource`, `expires_at`, `revoked_at`, `created_at`.
- **Auth & OAuth endpoints**:
  - `GET /v1/config`
  - `POST /v1/auth/register`, `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout`, `GET /v1/auth/me`
  - `POST /v1/api-keys`, `GET /v1/api-keys`, `DELETE /v1/api-keys/:id`
  - `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-authorization-server`
  - `POST /oauth/register`, `GET /oauth/authorize`, `POST /oauth/authorize`, `POST /oauth/token`, `POST /oauth/revoke`

## Tasks
- [x] Add auth, API key, and OAuth 2.1 Zod schemas and scope constants to `packages/shared/src/auth.ts`.
- [x] Add `users`, `sessions`, `api_keys`, `oauth_clients`, `oauth_auth_codes`, `oauth_tokens` to `packages/db` + generate Drizzle migration.
- [x] Implement Argon2id password service, JWT signer/verifier, and rotating refresh session service with reuse detection in `apps/api/src/auth/`.
- [x] Implement scoped API key service and `authMiddleware` supporting `AUTH_MODE=local`, `AUTH_MODE=multi-user` (cookie/JWT, Bearer API key, Bearer OAuth token), and scope enforcement.
- [x] Implement OAuth 2.1 Resource Server metadata (RFC 9728 / 8414), PKCE S256 authorize/token/revoke endpoints, DCR, and SSRF-guarded CIMD resolver.
- [x] Wire ownership/workspace checks into all Phase 02 artifact/version/share routes.
- [x] Write security & integration tests: local mode zero-login + static key; register/login/refresh rotation + replay revocation; API key scope enforcement; OAuth PKCE S256 + DCR + mocked CIMD; cross-user isolation (User A cannot read/modify/delete User B's artifacts).
- [x] Run verification gates and record output in `.phase-status/03.done`.

## Verification gates
- `pnpm --filter @arti/db test`
- `pnpm --filter @arti/api test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/03.done`.
