# Phase 10 — MCP server (Streamable HTTP and stdio)

**Status:** ✅ COMPLETE
**Dependencies:** 02 (auth modes & API keys), 03 (artifact CRUD/versions), 04 (`packages/compiler` validate), 09 (publish & visibility).
**Type:** OAuth 2.1 Resource Server (`packages/db` + `apps/api`), Streamable HTTP MCP server (`apps/mcp`), stdio MCP bridge package (`packages/mcp-stdio`, `npx @arti/mcp`), and shared tool schemas (`packages/shared`).
**Execution:** Main thread = `packages/shared/src/mcp.ts` tool/resource schemas, DB migration for OAuth 2.1 tables, and end-to-end verification; Subagent A = OAuth 2.1 Resource Server (RFC 9728, PKCE S256, CIMD + DCR) in `apps/api`/`apps/mcp`; Subagent B = `apps/mcp` Streamable HTTP transport (`/mcp`) + all 10 MCP tools + `arti://runtime/capabilities` resource + tests; Subagent C = `packages/mcp-stdio` (`npx @arti/mcp`) stdio bridge + tests.

## Scope
- **Streamable HTTP MCP server (`apps/mcp`):** Implements the MCP Streamable HTTP transport (`POST /mcp`, `GET /mcp` for SSE server-initiated messages, `DELETE /mcp` for session teardown) using `@modelcontextprotocol/sdk`.
- **All 10 canonical MCP tools:**
  1. `create_artifact` — create + compile a new artifact (returns `artifactId`, `versionId`, `previewUrl`, `workbenchUrl`, compile diagnostics).
  2. `update_artifact` — update files/metadata, creating a new immutable version (supports full replace or file patch).
  3. `get_artifact` — fetch metadata, source files, and latest/pinned version URLs.
  4. `list_artifacts` — filter/paginate artifacts by query, tag, visibility, or type.
  5. `revert_artifact` — restore a prior version as a new head version.
  6. `publish_artifact` — publish artifact (`public` or `unlisted`) and return canonical share/embed URLs.
  7. `delete_artifact` — soft/hard delete an owned artifact.
  8. `validate_artifact` — dry-run compile & lint without persisting (returns structured errors/warnings).
  9. `inspect_artifact` — run headless browser inspection (returns structured stub with `inspector_unavailable` notice until Phase 12 wires `apps/inspector`, or delegates directly if `INSPECTOR_URL` is configured).
  10. `list_runtime_capabilities` — return supported artifact types, pinned libraries/versions, compiler limits, and sandbox CSP rules.
- **MCP Resource:** `arti://runtime/capabilities` (JSON) mirroring `list_runtime_capabilities` for clients that preload resources.
- **Auth parity:**
  - `AUTH_MODE=local`: zero-login default (or optional static `ARTI_API_KEY` Bearer token).
  - `AUTH_MODE=multi-user`: scoped Bearer API keys **and** OAuth 2.1 Resource Server (RFC 9728 `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, PKCE `S256` mandatory, Client ID Metadata Document (CIMD) + Dynamic Client Registration (DCR) fallback).
- **Stdio package (`packages/mcp-stdio`):** Zero-config `npx @arti/mcp` binary bridging local stdio MCP clients (Claude Desktop, Cursor, Codex, Windsurf) to any local or remote `arti` instance via HTTP API / Streamable HTTP.
- **Out of scope:** MCP Apps inline UI (`ui://arti/viewer`, covered in Phase 11) and Playwright inspector implementation (Phase 12).

## Core invariants
1. **Single source of truth:** All 10 MCP tools call the canonical `apps/api` service layer or typed HTTP client—never duplicating compilation, storage, or authorization logic.
2. **Strict OAuth 2.1 compliance:** In `AUTH_MODE=multi-user`, unauthenticated `/mcp` requests return `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource"`; PKCE `S256` is required (plain rejected); redirect URIs are strictly matched; tokens are scoped (`artifacts:read`, `artifacts:write`, `artifacts:publish`, `artifacts:delete`) and stored hashed.
3. **Clean stdio framing:** `packages/mcp-stdio` must never write logs or banners to `stdout`; all diagnostics go strictly to `stderr`.
4. **Actionable tool errors:** Validation/compile failures return structured MCP tool results (`isError: true` with line/column diagnostics and fix hints) rather than opaque 500 stack traces so agents can self-correct.
5. **MCP tool annotations:** Every tool declares accurate MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).

## Data model / API surface
- **DB tables (`packages/db`, multi-user OAuth 2.1):**
  - `oauth_clients` (`client_id`, `client_name`, `redirect_uris`, `registration_type` `cimd | dcr`, `metadata_json`, `created_at`).
  - `oauth_authorization_codes` (`code_hash`, `client_id`, `user_id`, `redirect_uri`, `code_challenge`, `scope`, `expires_at`, `used_at`).
  - `oauth_tokens` (`token_hash`, `refresh_token_hash`, `client_id`, `user_id`, `scope`, `expires_at`, `revoked_at`).
- **HTTP endpoints (`apps/mcp`):**
  - `POST /mcp`, `GET /mcp`, `DELETE /mcp` (Streamable HTTP, `Mcp-Session-Id` header).
  - `GET /.well-known/oauth-protected-resource` (RFC 9728).
  - `GET /.well-known/oauth-authorization-server` (RFC 8414).
  - `POST /oauth/register` (DCR), `GET/POST /oauth/authorize` (consent + PKCE S256), `POST /oauth/token` (auth code + refresh rotation), `POST /oauth/revoke`.
- **Stdio CLI (`packages/mcp-stdio`):** `arti-mcp [--url <http://localhost:4000>] [--api-key <key>]` (also reads `ARTI_API_URL`, `ARTI_API_KEY`).

## Tasks
- [x] Define Zod input/output schemas and MCP tool metadata/annotations for all 10 tools and `arti://runtime/capabilities` in `packages/shared/src/mcp.ts`.
- [x] Add `oauth_clients`, `oauth_authorization_codes`, and `oauth_tokens` Drizzle tables in `packages/db/src/schema/oauth.ts` and generate migration.
- [x] Implement OAuth 2.1 Resource Server & Authorization endpoints in `apps/api/src/modules/oauth/` (RFC 9728 metadata, RFC 8414 metadata, CIMD URL fetch with SSRF/private-IP blocking, DCR `/oauth/register`, PKCE `S256` verification, token rotation & revocation) gated on `AUTH_MODE=multi-user`.
- [x] Add OAuth consent route (`/oauth/authorize`) in `apps/web` displaying client name, requested scopes, and Approve/Deny actions.
- [x] Build `apps/mcp` Streamable HTTP server (`POST/GET/DELETE /mcp`) with `Mcp-Session-Id` lifecycle management, auth middleware (`AUTH_MODE=local` vs Bearer API key / OAuth 2.1), and strict `Origin` header validation against DNS rebinding.
- [x] Implement all 10 MCP tools and `arti://runtime/capabilities` resource in `apps/mcp/src/tools/` delegating to `apps/api` services/client.
- [x] Build `packages/mcp-stdio` (`@arti/mcp`) executable package with `bin: { "arti-mcp": "./dist/index.js" }`, stdio transport, `stderr`-only logger, and typed HTTP client bridge to `arti`.
- [x] Write integration tests for Streamable HTTP session lifecycle, all 10 tools (happy path + compile error + scope denial), OAuth 2.1 PKCE `S256` + RFC 9728 `WWW-Authenticate` challenge flow, and stdio JSON-RPC round-trip over a spawned child process (asserting zero non-JSON-RPC bytes on `stdout`).

## Edge cases & acceptance criteria
- **PKCE enforcement:** Authorization requests missing `code_challenge` or using `code_challenge_method=plain` are rejected with `400 invalid_request`.
- **CIMD SSRF protection:** Client ID Metadata Document URLs resolving to loopback/RFC 1918/link-local IPs or non-HTTPS schemes are rejected.
- **Session cleanup:** `DELETE /mcp` terminates the active MCP session immediately and returns `204`; expired/unknown `Mcp-Session-Id` returns `404` per Streamable HTTP spec.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/mcp typecheck && pnpm --filter @arti/mcp-stdio typecheck`
- `pnpm --filter @arti/mcp test`
- `pnpm --filter @arti/mcp-stdio test`
- `pnpm --filter @arti/api test -- oauth`
- `pnpm biome check .`
- Smoke check: connect MCP Inspector (`@modelcontextprotocol/inspector`) to both `http://localhost:4002/mcp` and `npx @arti/mcp`, verify all 10 tools and `arti://runtime/capabilities` list and execute cleanly.
