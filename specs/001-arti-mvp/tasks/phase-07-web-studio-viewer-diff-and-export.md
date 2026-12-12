# Phase 07 — Web Studio, viewer, diff, and export

**Status:** ✅ COMPLETE
**Dependencies:** 02 (REST API), 03 (Auth & API keys), 04–06 (Preview origin and all 11 renderers).
**Type:** Desktop-first responsive Web Studio (`apps/web`: Vite + React 19 + TanStack Router + TanStack Query + Tailwind v4 + shadcn/ui), typed API client, iframe bridge integration, version diff, share modal, and export flows.
**Execution:** main thread = `apps/web` Vite/Router/Query/Tailwind v4/shadcn scaffold, typed API client, auth gate (`local` auto-bypass vs `multi-user` login/register/settings), and Studio split-pane viewer + `postMessage` bridge; subagent A = Library dashboard, VFS file tree & code editor, Version History & Diff view, Share dialog + public `/s/:slug` viewer, and Export flows.

## Scope
- **App foundation (`apps/web`, dev port `:3000`)**:
  - Vite + React 19 + TanStack Router (file/code-based typed routes) + TanStack Query + Tailwind v4 + shadcn/ui component library + dark/light theme toggle persisted in `localStorage`.
  - Typed fetch client consuming `@arti/shared` Zod schemas with automatic JWT refresh retry (`POST /v1/auth/refresh` on `401`) in `multi-user` mode and zero-login auto-boot in `local` mode (driven by `GET /v1/config`).
- **Library & Artifact Creation (`/`)**:
  - Searchable, filterable (by MIME type, tag, visibility), sortable artifact gallery with grid/list toggle, MIME type badges, version count, and relative timestamps.
  - "New Artifact" dialog/drawer supporting MIME type picker (all 11 types with starter templates), title, tags, and paste/upload initial content.
- **Artifact Studio & Viewer (`/a/:id` and `/a/:id/v/:version`)**:
  - Resizable split-pane layout: **Preview pane** (`<iframe>` pointed strictly at `previewOrigin` with `sandbox="allow-scripts allow-downloads allow-popups"` and short-lived capability token) + **Code / VFS pane** (multi-file VFS tree, add/rename/delete file, CodeMirror 6 editor with syntax highlighting, Save as new version `Cmd+S`).
  - Preview toolbar: viewport presets (Desktop / Tablet `768px` / Mobile `390px` / Fullscreen), reload, open in new tab, theme sync (`arti:set-theme`), and live Console & Errors drawer fed by `arti:console` / `arti:error` bridge messages.
  - Metadata bar: inline title edit, tags, MIME badge, version switcher dropdown, Fork button, and Delete confirmation.
- **Version History & Diff (`/a/:id/diff`)**:
  - Version timeline sidebar showing version number, timestamp, change summary, and file count.
  - Side-by-side and unified diff viewer across single-file and multi-file VFS changes (added/modified/deleted file badges) powered by `GET /v1/artifacts/:id/diff`.
  - One-click "Restore this version" (calls `POST /v1/artifacts/:id/restore`) and "Fork from this version".
- **Share & Public Viewer (`/s/:slug`)**:
  - Share modal: toggle artifact visibility, create/revoke share links (latest or pinned to current version, optional expiry), copy public URL and `<iframe>` embed snippet.
  - Standalone distraction-free public viewer at `/s/:slug` (no auth required) showing artifact header, preview iframe, optional read-only source tab, and "Fork" CTA (when signed in).
- **Export flows**:
  - Download single file or multi-file VFS as `.zip` archive (client-side `fflate`).
  - Download standalone self-contained HTML bundle (for `text/html`, `text/markdown`, `text/vnd.slides`, and compiled `application/vnd.arti.react`).
  - Export SVG/PNG image via `arti:request-export` bridge command (for SVG, Mermaid, Vega-Lite).
- **Settings & API Keys (`/settings` — shown in `multi-user` mode, minimal info in `local` mode)**:
  - Create/list/revoke scoped Bearer API keys (one-time copy modal on creation), view active OAuth connected apps, and sign out.
- **Out of scope:** MCP HTTP/stdio server (Phase 08), CLI (`packages/cli`), Playwright inspector service (`apps/inspector`), real-time collaborative CRDT editing.

## Core invariants
1. **Strict origin verification in Studio**: The Preview iframe host component validates `event.origin === previewOrigin` on every `message` event and never injects untrusted artifact HTML into the Studio DOM.
2. **Zero-login local mode**: When `GET /v1/config` reports `authMode: 'local'`, `/login` and `/register` redirect straight to `/` with no login friction.
3. **Optimistic-safe editing**: Saving from the Studio passes `baseVersion` so concurrent agent updates trigger a clear `409 Conflict` banner with reload/diff options instead of silently overwriting.
4. **Accessible & responsive**: Keyboard shortcuts (`Cmd+S` save, `Cmd+K` quick-switch/search), dark & light mode parity, no leaked tokens in DOM attributes or console logs.

## Data model / API surface
- **Frontend routes (`apps/web/src/routes/`)**:
  - `/` — Artifact Library & Quick Create
  - `/a/$id` & `/a/$id/v/$version` — Studio Split-Pane Viewer & VFS Editor
  - `/a/$id/diff` — Version History & Diff Explorer
  - `/s/$slug` — Public Share Viewer
  - `/settings` — Profile, API Keys, OAuth Connected Apps
  - `/login`, `/register`, `/oauth/consent` — `multi-user` auth & OAuth 2.1 consent screen
- **Key client modules (`apps/web/src/lib/`)**:
  - `api-client.ts` — typed REST client + automatic token refresh interceptor
  - `preview-bridge.ts` — typed `postMessage` hook (`usePreviewBridge`)
  - `exporter.ts` — ZIP (`fflate`), standalone HTML, and SVG/PNG download helpers

## Tasks
- [x] Scaffold `apps/web` with Vite, React 19, TanStack Router, TanStack Query, Tailwind v4, shadcn/ui primitives, and dark/light theme provider.
- [x] Implement `api-client.ts`, `AuthProvider` (`local` auto-bypass vs `multi-user` JWT + cookie refresh), `/login`, `/register`, `/oauth/consent`, and `/settings` (API keys CRUD).
- [x] Build the Library dashboard (`/`) with search, MIME/tag filters, sort, and New Artifact starter-template modal.
- [x] Build the Studio viewer (`/a/$id`) with `usePreviewBridge`, isolated `<iframe>` preview, viewport toggles, Console/Error drawer, VFS file tree, CodeMirror 6 editor, and conflict-safe version save.
- [x] Build Version History & Diff (`/a/$id/diff`) with side-by-side/unified view, Restore, and Fork actions.
- [x] Build Share dialog, public viewer (`/s/$slug`), and Export utilities (raw file, `.zip`, standalone HTML, SVG/PNG via bridge).
- [x] Write unit & component tests (Vitest + Testing Library) for `api-client` refresh retry, `usePreviewBridge` origin filtering, VFS editor state/conflict handling, diff viewer formatting, and exporter helpers; verify production Vite build (`pnpm --filter @arti/web build`).
- [x] Run verification gates and record output in `.phase-status/07.done`.

## Verification gates
- `pnpm --filter @arti/web typecheck`
- `pnpm --filter @arti/web test`
- `pnpm --filter @arti/web build`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/07.done`.
