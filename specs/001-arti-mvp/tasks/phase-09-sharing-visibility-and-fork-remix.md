# Phase 09 — Sharing, visibility, and fork/remix

**Status:** ✅ COMPLETE
**Dependencies:** 02 (auth modes & scoped API keys), 03 (artifact CRUD & versions), 05 (`apps/preview` isolated origin), 06 (`apps/web` workbench).
**Type:** Shared visibility/sharing contracts (`packages/shared`), DB migration (`packages/db`), sharing/publish/fork API (`apps/api`), embed runtime mode (`apps/preview`), and public viewer + share/fork UI (`apps/web`).
**Execution:** Main thread = `packages/shared/src/sharing.ts` contracts, DB migration, and verification; Subagent A = `apps/api` visibility enforcement, publish, share-links, public read endpoints, and fork/remix service + security tests; Subagent B = `apps/preview` embed mode & CSP `frame-ancestors` policy; Subagent C = `apps/web` public view `/s/:slug`, embed view `/embed/:slugOrId`, share modal, and fork/lineage UI.

## Scope
- **Visibility model:** Every artifact has `visibility`: `private` (owner only), `unlisted` (anyone with capability token/link, `noindex`), or `public` (discoverable in gallery, indexable, canonical `/s/:slug` URL).
- **Publish semantics:** `publish` pins an immutable `published_version_id` and transitions visibility to `public` or `unlisted` (configurable). Subsequent draft edits do not alter the published version until re-published.
- **Revocable share links:** Owners can mint, list, and revoke share links (`artifact_share_links`) with optional `expires_at` and optional pinned `version_id` (or "follow published").
- **Embeddable iframe mode:** `/embed/:slugOrId` renders a clean, chrome-minimal viewer (optional `?chrome=none|minimal&version=<id>&theme=light|dark`) backed by the isolated `apps/preview` origin.
- **Fork / Remix with provenance:** Any authorized viewer of a `public` or `unlisted` artifact (or owner of a `private` one) can fork a specific version into a new artifact they own. Stores `forked_from_artifact_id`, `forked_from_version_id`, increments `fork_count`, and exposes a lineage view ("Forked from X").
- **Out of scope:** Fine-grained team/org RBAC, password-protected links, comments/likes/social feeds, and custom vanity domains per user.

## Core invariants
1. **No existence leakage:** Unauthenticated or non-owner requests for `private` artifacts (or revoked/expired share links) must always return `404 Not Found`, never `403 Forbidden`.
2. **High-entropy capability tokens:** Unlisted share tokens are generated with `crypto.randomBytes(24)` (192-bit base64url), stored as SHA-256 hashes in `artifact_share_links.token_hash`, and looked up via hash equality.
3. **Immutable fork isolation:** Forking deep-copies the target version's files and compiler config into a brand-new artifact + version `v1`. Deleting or privatizing the parent never breaks the fork; private parent source is never exposed via lineage metadata.
4. **Origin-isolated embeds:** `/embed/:slugOrId` on `apps/web` frames the compiled artifact strictly from `apps/preview` (`PREVIEW_ORIGIN`). `apps/preview` enforces `sandbox="allow-scripts"` without `allow-same-origin` and sets `X-Robots-Tag: noindex` for unlisted artifacts.
5. **Local mode parity:** In `AUTH_MODE=local`, publishing/sharing works immediately for local URLs and fork creates a new local artifact without requiring login.

## Data model / API surface
- **DB changes (`packages/db`):**
  - `artifacts` additions: `visibility` enum (`private | unlisted | public`, default `private`), `slug` (unique nullable, URL-safe nanoid/slug), `published_version_id` (FK → `artifact_versions.id`), `forked_from_artifact_id` (nullable FK, `ON DELETE SET NULL`), `forked_from_version_id` (nullable FK, `ON DELETE SET NULL`), `fork_count` (int, default 0).
  - New table `artifact_share_links`: `id`, `artifact_id`, `token_hash` (unique), `label`, `pinned_version_id` (nullable), `expires_at` (nullable), `revoked_at` (nullable), `created_by`, `created_at`.
- **API routes (`apps/api`):**
  - `POST /api/v1/artifacts/:id/publish` (`{ visibility?: 'public' | 'unlisted', versionId?: string, slug?: string }`) → returns canonical `publicUrl`, `embedUrl`, `publishedVersionId`.
  - `PATCH /api/v1/artifacts/:id/visibility` → update visibility (`private | unlisted | public`).
  - `POST /api/v1/artifacts/:id/share-links`, `GET /api/v1/artifacts/:id/share-links`, `DELETE /api/v1/artifacts/:id/share-links/:linkId`.
  - `POST /api/v1/artifacts/:id/fork` (`{ versionId?: string, title?: string }`) → returns newly created forked artifact.
  - `GET /api/v1/artifacts/:id/lineage` → returns sanitized parent provenance (omits parent title/slug if parent is now private/deleted) and public direct forks.
  - `GET /api/v1/public/artifacts/:slugOrToken` → public/unlisted resolution endpoint (no auth required for public/valid share token).
- **Web routes (`apps/web`):**
  - `/s/:slug` — clean public artifact view with "Open in Workbench", "Fork / Remix", copy embed snippet, and provenance badge.
  - `/embed/:slugOrId` — minimal iframe-embeddable view.

## Tasks
- [x] Add visibility, publish, share-link, and fork/lineage Zod schemas in `packages/shared/src/sharing.ts` and export from `packages/shared/src/index.ts`.
- [x] Create Drizzle schema updates (`packages/db/src/schema/artifacts.ts`, `packages/db/src/schema/share-links.ts`) and migration with unique indexes on `artifacts.slug` and `artifact_share_links.token_hash`.
- [x] Implement `SharingService` (`publish`, `setVisibility`, `createShareLink`, `listShareLinks`, `revokeShareLink`, `resolvePublicArtifact`) in `apps/api/src/modules/sharing/service.ts` with `404` non-leakage enforcement.
- [x] Implement `ForkService` (`forkArtifact`, `getLineage`) in `apps/api/src/modules/sharing/fork-service.ts` copying version source files in `packages/storage` and atomically incrementing `fork_count`.
- [x] Wire Hono OpenAPI routes in `apps/api/src/modules/sharing/routes.ts` and attach `X-Robots-Tag: noindex, nofollow` headers for `unlisted` resolutions.
- [x] Configure `apps/preview` embed rendering mode (`?chrome=none|minimal&theme=light|dark`) and `Content-Security-Policy: frame-ancestors *` (overridable via `EMBED_FRAME_ANCESTORS`) for public/unlisted embeds.
- [x] Build `ShareDialog` (visibility selector, copy public/unlisted link, embed `<iframe>` snippet generator, active share links list with revoke) and "Fork / Remix" action + provenance badge in `apps/web/src/features/sharing/`.
- [x] Implement `/s/:slug` (public read-only page with "Open in Workbench" and "Fork") and `/embed/:slugOrId` (minimal iframe route) in `apps/web/src/routes/`.
- [x] Write security & integration tests: private artifact returns `404` to anonymous/other users; revoked and expired share links return `404`; publishing pins `published_version_id` while newer drafts remain private; fork deep-copies files and omits private/deleted parent details in lineage.

## Edge cases & acceptance criteria
- **Slug collisions & validation:** Custom slugs must match `/^[a-z0-9][a-z0-9-]{2,63}$/` and reject reserved route segments (`api`, `embed`, `login`, `settings`, `new`); collision returns `409 Conflict`.
- **Unpublish / privatize:** Changing visibility from `public` to `private` immediately invalidates `/s/:slug` (`404`) and `/embed/:slug` (`404`) without deleting version history.
- **Fork of unlisted artifact:** Forking via a valid unlisted share token succeeds and creates a `private` artifact owned by the caller, without exposing the parent's secret share token in lineage.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/db typecheck`
- `pnpm --filter @arti/api typecheck && pnpm --filter @arti/preview typecheck && pnpm --filter @arti/web typecheck`
- `pnpm --filter @arti/api test -- sharing`
- `pnpm --filter @arti/api test -- fork`
- `pnpm --filter @arti/web test -- share`
- `pnpm biome check .`
