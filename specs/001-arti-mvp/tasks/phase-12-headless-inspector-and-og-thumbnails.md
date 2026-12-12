# Phase 12 — Headless inspector and OG thumbnails

**Status:** ✅ COMPLETE
**Dependencies:** 04 (`packages/compiler`), 05 (`apps/preview` isolated runtime), 09 (public sharing), 10 (`apps/mcp` `inspect_artifact` tool).
**Type:** Dedicated Playwright Chromium worker (`apps/inspector`), inspection/thumbnail schemas (`packages/shared` + `packages/db`), storage integration (`packages/storage`), API & MCP wiring (`apps/api` + `apps/mcp`), and OG meta tags (`apps/web`).
**Execution:** Main thread = `packages/shared/src/inspector.ts` contracts, DB migration, and end-to-end verification; Subagent A = `apps/inspector` Playwright worker pool, SSRF network blocker, runtime diagnostics collector, and screenshot/thumbnail renderer + tests; Subagent B = `apps/api` inspect/thumbnail endpoints + background thumbnail trigger + `apps/mcp` `inspect_artifact` wiring; Subagent C = `apps/web` OG `<meta>` tags on `/s/:slug` + gallery thumbnail cards + inspection panel.

## Scope
- **Headless inspector service (`apps/inspector`):** Standalone Hono + Playwright Chromium service that loads compiled artifacts from `PREVIEW_ORIGIN` inside ephemeral, isolated browser contexts to capture:
  - Runtime console messages (`log`, `warn`, `error`) and uncaught `pageerror` stack traces.
  - Failed network/resource requests (status >= 400 or blocked requests).
  - DOM & layout health metrics: root bounding box (detects blank/zero-height renders), horizontal overflow check, rendered element count, and compact accessibility tree summary.
  - Viewport screenshots (`desktop` `1280x720`, `mobile` `390x844`, PNG/WebP) stored in `packages/storage` and optionally returned as base64 image content for multimodal agents.
- **Automated OG & gallery thumbnails:** Generates `1200x630` WebP/PNG thumbnails on artifact creation/update/publish (async best-effort, non-blocking to save) and stores them in `packages/storage` under `thumbnails/<artifactId>/<versionId>.webp`.
- **MCP `inspect_artifact` full wiring:** Replaces Phase 10's stub so agents can call `inspect_artifact(artifactId, { viewport, waitMs, includeScreenshot })` in a self-healing build → inspect → fix loop.
- **Public Open Graph tags:** `/s/:slug` serves `<meta property="og:image">`, `og:title`, `og:description`, and `twitter:card="summary_large_image"` backed by the generated thumbnail.
- **Out of scope:** Interactive user-scripted Playwright macros/clicks, video recording, and visual regression diffing across versions.

## Core invariants
1. **Strict SSRF & egress isolation:** Every Playwright page attaches a route interceptor that allows requests **only** to `PREVIEW_ORIGIN` (and `data:`/`blob:`). All requests to `localhost`, loopback, RFC 1918 private ranges, cloud metadata (`169.254.169.254`), or arbitrary public internet hosts are aborted immediately and logged as blocked.
2. **Ephemeral context isolation:** Every inspection or thumbnail job creates a fresh incognito `BrowserContext` with zero shared cookies, localStorage, or cache, and closes it in a `finally` block.
3. **Bounded worker pool & timeouts:** Enforce `INSPECTOR_CONCURRENCY` (default `2`), `INSPECTOR_TIMEOUT_MS` (default `15000`), max console entries (`100`), max screenshot size (`2 MiB`), and internal shared-secret auth (`INSPECTOR_INTERNAL_TOKEN`) between `apps/api` and `apps/inspector`.
4. **Graceful degradation:** If `INSPECTOR_URL` is unset or `apps/inspector` is offline (e.g., lightweight local mode without Chromium), artifact CRUD/publish still succeeds, gallery falls back to a deterministic SVG placeholder, and `inspect_artifact` returns a clear `INSPECTOR_UNAVAILABLE` error.
5. **No private thumbnail leakage:** `GET /api/v1/artifacts/:id/thumbnail` enforces the exact same visibility/auth rules as the artifact itself (`404` for private artifacts to unauthorized callers).

## Data model / API surface
- **DB changes (`packages/db`):**
  - `artifact_versions` additions: `thumbnail_storage_key` (nullable text), `thumbnail_status` enum (`pending | ready | failed | skipped`, default `pending`).
  - New table `artifact_inspections`: `id`, `artifact_id`, `version_id`, `viewport`, `status` (`passed | issues_detected | failed`), `console_errors_count`, `page_errors_count`, `blank_render` (boolean), `report_json` (JSONB), `screenshot_storage_key` (nullable), `duration_ms`, `created_at`.
- **Internal inspector API (`apps/inspector`, `:4003`):**
  - `POST /internal/inspect` (`{ previewUrl, viewport, waitMs, captureScreenshot }`) → `InspectionReport` + optional screenshot buffer.
  - `POST /internal/thumbnail` (`{ previewUrl, width: 1200, height: 630 }`) → WebP/PNG image bytes.
  - `GET /health` → Chromium browser pool health & active job count.
- **Public/API routes (`apps/api`):**
  - `POST /api/v1/artifacts/:id/inspect` → triggers inspection, persists `artifact_inspections` row, returns report + screenshot URL.
  - `GET /api/v1/artifacts/:id/thumbnail` → streams WebP/PNG with `ETag` + `Cache-Control` (auth-checked).
  - `GET /api/v1/artifacts/:id/inspections/:inspectionId/screenshot` → auth-checked screenshot download.
- **MCP tool (`apps/mcp`):** `inspect_artifact` returns structured JSON diagnostics + MCP `image` content block when `includeScreenshot: true`.

## Tasks
- [x] Define `InspectionReport`, `InspectArtifactInput`, `ViewportPreset`, and `ThumbnailStatus` Zod schemas in `packages/shared/src/inspector.ts`.
- [x] Add `artifact_versions` thumbnail columns and `artifact_inspections` Drizzle table in `packages/db/src/schema/inspector.ts` and generate migration.
- [x] Scaffold `apps/inspector` with Hono, Playwright Chromium browser pool (lazy init + auto-restart on crash), concurrency semaphore (`INSPECTOR_CONCURRENCY`), and `INSPECTOR_INTERNAL_TOKEN` auth middleware.
- [x] Implement SSRF-blocking Playwright route interceptor in `apps/inspector/src/ssrf.ts` (strict `PREVIEW_ORIGIN` allowlist + loopback/RFC 1918/metadata IP block) and runtime diagnostics collector (console, pageerror, failed requests, blank-render check, horizontal overflow check, compact a11y tree summary).
- [x] Implement `POST /internal/inspect`, `POST /internal/thumbnail`, and `GET /health` endpoints in `apps/inspector/src/routes.ts`.
- [x] Wire `InspectorClient`, `POST /api/v1/artifacts/:id/inspect`, `GET /api/v1/artifacts/:id/thumbnail`, `GET /api/v1/artifacts/:id/inspections/:inspectionId/screenshot`, and non-blocking post-compile thumbnail generation in `apps/api`.
- [x] Complete `inspect_artifact` in `apps/mcp/src/tools/inspect-artifact.ts` returning structured diagnostics + MCP `image` content block when `includeScreenshot: true`.
- [x] Update `apps/web` gallery cards to display thumbnails (with deterministic SVG fallback), add OG `<meta>` tags on `/s/:slug`, and add an "Inspect" diagnostics drawer in the workbench.
- [x] Write unit & integration tests: SSRF blocker (verifying `169.254.169.254`, `127.0.0.1`, `10.0.0.1`, and external domains are aborted), blank-render + console-error detection on a broken test artifact, thumbnail auth isolation (`404` on private), graceful fallback when inspector is offline, and `inspect_artifact` MCP round-trip.

## Edge cases & acceptance criteria
- **Infinite loop / hung render:** An artifact with `while (true) {}` or unresolved network stall is terminated cleanly at `INSPECTOR_TIMEOUT_MS`, releasing its browser context and concurrency slot without crashing the worker.
- **Zero-size / blank root:** An artifact that mounts an empty `<div id="root"></div>` or throws before first paint sets `blankRender: true` and `status: "issues_detected"`.
- **Internal endpoint protection:** Requests to `apps/inspector` missing or failing `X-Inspector-Token` return `401 Unauthorized`.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/inspector typecheck && pnpm --filter @arti/api typecheck && pnpm --filter @arti/mcp typecheck && pnpm --filter @arti/web typecheck`
- `pnpm --filter @arti/inspector test`
- `pnpm --filter @arti/api test -- inspector`
- `pnpm --filter @arti/mcp test -- inspect_artifact`
- `pnpm biome check .`
