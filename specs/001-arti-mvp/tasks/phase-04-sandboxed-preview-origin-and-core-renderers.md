# Phase 04 — Sandboxed preview origin and core renderers

**Status:** ✅ COMPLETE
**Dependencies:** 02 (Core REST API and versioning), 03 (Auth, API keys, and OAuth 2.1).
**Type:** Isolated preview HTTP server (`apps/preview`), preview capability tokens (`apps/api`), typed `postMessage` bridge (`packages/shared`), and core renderers (`text/html`, `image/svg+xml`, `text/vnd.mermaid`, `text/markdown`, `text/mdx` baseline, `text/code`).
**Execution:** main thread = `packages/shared` bridge protocol, `apps/api` signed preview-token minting, `apps/preview` Hono server, CSP/security headers, and origin isolation; subagent A = client-side renderer runtime + HTML, SVG, Mermaid, Markdown/MDX, and Code renderers + unit/DOM tests.

## Scope
- **Dedicated isolated preview origin (`apps/preview`)**:
  - Runs on its own origin (`http://localhost:4001` in dev; `https://<artifact-id>.arti-usercontent.com` or `https://preview.<domain>` in prod), strictly separate from `apps/web` (`:3000`) and `apps/api` (`:4000`).
  - Never receives Studio session cookies; fetches artifact manifests/files from `apps/api` (or direct DB/Storage in single-container self-host mode) using a short-lived signed capability token or public share slug.
- **Signed Preview Capability Tokens (`apps/api`)**:
  - `POST /v1/artifacts/:id/preview-token` (accepts optional `version`) mints a short-lived HMAC/JWT capability token (5 min TTL, scoped strictly to `(artifactId, versionNumber)`).
  - `apps/preview` validates the token before serving `/p/:artifactId/:version?token=...` or resolves public shares at `/s/:slug`.
- **Security headers & per-type CSP**:
  - Strict `Content-Security-Policy` tailored per artifact family: `default-src 'none'`, per-request cryptographic nonce for Arti runtime bootstrap, `frame-ancestors <WEB_ORIGIN>` (or `*` for public embeds when enabled), `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`.
  - `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- **Typed `postMessage` host↔iframe bridge (`packages/shared/src/bridge.ts`)**:
  - Zod-validated discriminated union for iframe→host (`arti:ready`, `arti:resize`, `arti:error`, `arti:console`, `arti:export-result`) and host→iframe (`arti:set-theme`, `arti:request-export`, `arti:reload`).
  - Strict `event.origin` verification on both sides; never uses `targetOrigin: "*"` for authenticated previews.
- **Core renderers (6 of 11 MIME types)**:
  - `text/html`: serves sanitized or sandboxed HTML document with injected Arti bridge & console/error capture script; resolves relative VFS asset paths (`/p/:artifactId/:version/assets/*`).
  - `image/svg+xml`: DOMPurify-sanitized SVG rendered inside an interactive pan/zoom/reset + checkerboard background viewport with raw SVG export.
  - `text/vnd.mermaid`: Mermaid.js renderer with live light/dark theme switching, pan/zoom, syntax error overlay, and SVG export.
  - `text/markdown` & `text/mdx` (static fallback before Phase 05 React MDX): GFM tables/tasklists, KaTeX math, Shiki syntax-highlighted code blocks, prose typography, DOMPurify sanitization.
  - `text/code`: Shiki syntax highlighting with language auto-detection from entrypoint extension/metadata, line numbers, soft-wrap toggle, and copy-to-clipboard button.
- **Out of scope:** `application/vnd.arti.react` compilation & interactive MDX components (Phase 05), `text/csv` / `application/json` / `application/vnd.arti.vega-lite` / `text/vnd.slides` (Phase 06), Studio UI chrome (Phase 07).

## Core invariants
1. **Strict origin separation**: Untrusted artifact scripts never execute on the Studio (`apps/web`) or API (`apps/api`) origin; iframe `sandbox` excludes `allow-same-origin` whenever possible and relies on the separate preview origin when scripts run.
2. **Scoped capability tokens**: A preview token for Artifact A v2 cannot fetch Artifact A v3 or Artifact B, and cannot call any mutation endpoint on `apps/api`.
3. **No blank-screen failures**: Malformed SVG, Mermaid syntax errors, or runtime exceptions inside the iframe render a structured error card AND emit `arti:error` over the bridge.
4. **Theme parity**: All built-in renderers honor `arti:set-theme` (`light` | `dark`) without reloading the iframe.

## Data model / API surface
- **API addition (`apps/api`)**:
  - `POST /v1/artifacts/:id/preview-token` → `{ token, expiresAt, previewUrl }`
- **Preview routes (`apps/preview`)**:
  - `GET /health`
  - `GET /p/:artifactId/:version` (requires `?token=...`) — renders artifact HTML shell
  - `GET /p/:artifactId/:version/assets/:path{.*}` (requires valid token) — serves VFS assets (CSS, JS, images, JSON) with safe `Content-Type`
  - `GET /s/:slug` & `GET /s/:slug/assets/:path{.*}` — renders public/unlisted share link
  - `GET /_arti/runtime/*` — serves versioned preview bridge & renderer bundles
- **Bridge schema (`packages/shared/src/bridge.ts`)**:
  - `PreviewToHostMessage` & `HostToPreviewMessage` Zod discriminated unions.

## Tasks
- [x] Define `packages/shared/src/bridge.ts` Zod schemas and origin-validation helpers for host↔iframe messaging.
- [x] Add `POST /v1/artifacts/:id/preview-token` and preview-token verification helper in `apps/api`.
- [x] Build `apps/preview` Hono server with capability-token guard, per-type CSP builder, security headers, and VFS asset proxy route.
- [x] Build the injected browser bridge script (`console.log/warn/error` forwarding, `window.onerror` / `unhandledrejection`, `ResizeObserver`, `arti:set-theme` listener).
- [x] Implement renderers for `text/html`, `image/svg+xml`, `text/vnd.mermaid`, `text/markdown` (+ static `text/mdx`), and `text/code`.
- [x] Write unit and HTTP tests verifying CSP headers, nonce uniqueness, expired/mismatched preview token rejection (`401`/`403`), SVG XSS sanitization, VFS asset path traversal blocking, and bridge message parsing.
- [x] Run verification gates and record output in `.phase-status/04.done`.

## Verification gates
- `pnpm --filter @arti/shared test`
- `pnpm --filter @arti/api test`
- `pnpm --filter @arti/preview typecheck`
- `pnpm --filter @arti/preview test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/04.done`.
