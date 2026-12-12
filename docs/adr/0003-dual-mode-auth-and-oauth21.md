# ADR-0003: Dual-Mode Authentication and OAuth 2.1 Resource Server

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` serves two primary deployment profiles: solo developers self-hosting locally who expect zero-signup startup, and multi-user teams or cloud deployments requiring strict tenant isolation, browser session security, scoped automation tokens, and standards-compliant remote MCP authentication. Maintaining two separate authorization codepaths risks privilege-escalation bugs.

## Decision

1. **Unified Authorization Middleware with `AUTH_MODE` Toggle:**
   - **`AUTH_MODE=local` (default):** Injects a deterministic synthetic local owner context so Studio and local agents work immediately with zero login friction. When `ARTI_LOCAL_API_KEY` is configured, mutating API/MCP requests require `Authorization: Bearer <key>` while loopback Studio remains accessible. Binding to `0.0.0.0` without `ARTI_LOCAL_API_KEY` emits a prominent startup warning.
   - **`AUTH_MODE=multi-user`:** Enforces full tenant isolation across all endpoints using the same `actor` / `ownerId` middleware contract.
2. **Passwords & Web Sessions (`multi-user`):**
   - Passwords are hashed with **Argon2id** (`memoryCost >= 64 MiB`, `timeCost >= 3`, `parallelism >= 1`). Login, registration, and recovery responses are non-enumerating.
   - Browser sessions use short-lived JWT access tokens (`15 min`) paired with rotating `HttpOnly`, `Secure`, `SameSite=Lax` refresh cookies (`7–30 days`). Refresh-token replay triggers immediate family revocation.
3. **Scoped Personal API Keys:** Format `arti_pat_<prefix>_<secret>`. Only `prefix` and `SHA-256(secret)` are stored; plaintext is returned once at creation. Keys enforce explicit scopes (`artifacts:read`, `artifacts:write`, `artifacts:inspect`, `artifacts:publish`, `artifacts:delete`), optional expiry, and instant revocation.
4. **OAuth 2.1 Resource Server (Remote MCP):**
   - Expose **RFC 9728** (`/.well-known/oauth-protected-resource`) and Authorization Server Metadata (`/.well-known/oauth-authorization-server`).
   - Enforce **PKCE S256** (reject implicit and `plain` challenges) and strict `resource` indicator binding.
   - Support **Client ID Metadata Documents (CIMD)** as the primary client identification mechanism, with **Dynamic Client Registration (DCR)** fallback for legacy MCP clients.

## Consequences

- **Positive:** Solo self-hosters get instant local ergonomics without sacrificing production-grade multi-tenant security; remote MCP hosts (Claude, Cursor, Codex, Antigravity, Windsurf, OpenCode) authenticate via standard OAuth 2.1 discovery.
- **Negative:** Implementing refresh-token family tracking, CIMD fetch/caching, and DCR adds surface area in Phase 03 that requires dedicated security and cross-tenant regression tests.

## Invariants

1. `actorId` is always derived from the verified auth credential (session, API key, OAuth token, or local owner) — never from request body or query parameters.
2. Private artifacts return `404 Not Found` (non-enumerating) to unauthenticated or non-owner callers; unlisted share slugs require `>= 128 bits` of entropy and emit `X-Robots-Tag: noindex`.
3. Plaintext passwords, raw API key secrets, JWTs, cookies, and preview tokens are never logged or returned in error payloads.
4. Every mutating REST and MCP endpoint is covered by cross-tenant isolation tests in `AUTH_MODE=multi-user`.
