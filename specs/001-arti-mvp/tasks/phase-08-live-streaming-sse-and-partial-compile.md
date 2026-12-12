# Phase 08 — Live streaming SSE and partial compile

**Status:** ✅ COMPLETE
**Dependencies:** 03 (artifact CRUD & immutable versions), 04 (`packages/compiler`), 05 (`apps/preview` sandbox), 06 (`apps/web` workbench).
**Type:** Shared streaming contracts (`packages/shared`), DB migration (`packages/db`), incremental/partial compile mode (`packages/compiler`), SSE broker & stream endpoints (`apps/api`), live preview hot-swap (`apps/preview`), and real-time viewer/editor UI (`apps/web`).
**Execution:** Main thread = `packages/shared/src/streaming.ts` contracts, DB migration, and final integration/verification; Subagent A = `apps/api` stream session service, SSE broker, and REST/SSE routes + tests; Subagent B = `packages/compiler` partial/incremental compile mode with debounce, cancellation, and last-good-frame retention + tests; Subagent C = `apps/preview` hot-swap bundle receiver and `apps/web` `useArtifactStream` hook + live streaming UI.

## Scope
- **Stream sessions:** Agents and CLI/API clients can open a live streaming session on an artifact, push incremental file/code chunks (`append` or `replace`), and finalize into an immutable `artifact_version` (or abort cleanly).
- **Server-Sent Events (SSE):** `GET /api/v1/artifacts/:id/stream` streams real-time code deltas, compile status, compiled preview bundle notifications, and completion events to all authorized viewers with `Last-Event-ID` replay support.
- **Debounced partial compile:** Server-side debounced compilation (default 250 ms, configurable) runs `packages/compiler` in partial mode during streaming. Syntax/type errors mid-stream emit `compile.failed` diagnostics while preserving the **last good compiled frame** in `apps/preview`.
- **Event fan-out adapter:** Pluggable `StreamBroker` interface with an in-memory `EventEmitter` + bounded ring buffer implementation for single-node/local mode, and a Redis Pub/Sub adapter interface hook for multi-node cloud deployments.
- **Workbench live UX:** `apps/web` displays a "Live" indicator badge, auto-scrolling streaming code view (with pause-on-scroll), live preview hot-swap without full iframe reload flicker, and transition to the finalized version on `stream.completed`.
- **Out of scope:** Multi-user collaborative CRDT editing (Yjs/Automerge), WebSocket bidirectional transport, and cross-artifact streaming.

## Core invariants
1. **Last-good-frame preservation:** A partial syntax or bundler error mid-stream must never blank out or crash `apps/preview`; the preview retains the last successful bundle until the next valid compile succeeds.
2. **Monotonic event ordering:** Every SSE event carries a strictly increasing `seq` (`id: <sessionId>:<seq>`) per session; `Last-Event-ID` replays missed events from the bounded ring buffer (default 200 events) or emits a `stream.resync` snapshot if evicted.
3. **Immutable version boundary:** Streaming chunks mutate only the ephemeral draft buffer; an immutable `artifact_versions` row is created atomically only when `complete` succeeds (and discarded on `abort` or idle TTL expiry).
4. **Bounded resources:** Enforce max chunk size (256 KiB), max total draft size (5 MiB), max concurrent stream sessions per artifact (1 active writer), and idle session timeout (120 s) with automatic cleanup.
5. **Auth & visibility parity:** SSE connections enforce the exact same read authorization as `GET /api/v1/artifacts/:id` (private artifacts require owner/valid token; `AUTH_MODE=local` allows local access).

## Data model / API surface
- **DB table (`packages/db`):** `artifact_stream_sessions` (`id`, `artifact_id`, `created_by`, `status` enum `active | completed | aborted | expired`, `base_version_id`, `result_version_id`, `last_seq`, `started_at`, `updated_at`, `ended_at`).
- **Shared contracts (`packages/shared/src/streaming.ts`):** Zod schemas for `StreamChunkInput`, `StreamEvent` discriminated union:
  - `stream.started`, `chunk.appended`, `compile.started`, `compile.succeeded` (includes `ephemeralBundleUrl`, `durationMs`), `compile.failed` (structured diagnostics), `stream.completed` (includes `versionId`), `stream.aborted`, `stream.resync`, `heartbeat`.
- **API routes (`apps/api`):**
  - `POST /api/v1/artifacts/:id/stream/start` → creates active session (`409` if already active).
  - `POST /api/v1/artifacts/:id/stream/:sessionId/chunk` → appends/replaces file content, schedules debounced compile.
  - `POST /api/v1/artifacts/:id/stream/:sessionId/complete` → runs final strict compile, persists immutable `artifact_version`, emits `stream.completed`.
  - `POST /api/v1/artifacts/:id/stream/:sessionId/abort` → cancels pending compile, cleans ephemeral bundle, emits `stream.aborted`.
  - `GET /api/v1/artifacts/:id/stream` → `text/event-stream` (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`), 15 s heartbeat comments.
- **Preview bridge (`apps/preview`):** `postMessage` event `arti:preview:hot-swap` with ephemeral bundle URL + nonce, updating the mounted iframe root cleanly when supported, or falling back to atomic iframe swap.

## Tasks
- [x] Define Zod schemas and TypeScript types for stream sessions, chunks, and SSE events in `packages/shared/src/streaming.ts` and export from `packages/shared/src/index.ts`.
- [x] Add `artifact_stream_sessions` Drizzle schema in `packages/db/src/schema/streaming.ts` and generate migration compatible with both Postgres and PGlite.
- [x] Implement `compilePartial()` in `packages/compiler/src/partial.ts` with `AbortSignal` cancellation, configurable debounce window (default `250ms`), and structured syntax/bundler diagnostics without throwing uncaught exceptions.
- [x] Implement `StreamBroker` interface (`publish`, `subscribe`, `replaySince`, `close`) and `InMemoryStreamBroker` (per-session ring buffer of 200 events + `Last-Event-ID` replay + idle 120s TTL reaper) in `apps/api/src/modules/streaming/broker.ts`.
- [x] Implement `StreamSessionService` (`apps/api/src/modules/streaming/service.ts`) enforcing single-writer lock (`409 Conflict`), 256 KiB chunk limit, 5 MiB draft limit, debounced compile trigger, and atomic version persistence on `complete`.
- [x] Wire Hono OpenAPI routes (`start`, `chunk`, `complete`, `abort`, SSE `stream`) in `apps/api/src/modules/streaming/routes.ts` with auth/visibility middleware and 15 s SSE heartbeat comments.
- [x] Serve ephemeral preview bundles from `apps/preview` keyed by `sessionId` + `compileSeq` with automatic cleanup on session end/expiry.
- [x] Add `arti:preview:hot-swap` message handler in `apps/preview` that swaps compiled output cleanly and retains the last good rendered frame whenever `compile.failed` arrives.
- [x] Build `useArtifactStream` hook (`EventSource` + reconnect/backoff + `Last-Event-ID`) and live streaming UI (Live badge, streaming code panel with pause-on-scroll / follow-live toggle, diagnostic pill, smooth transition to finalized version) in `apps/web/src/features/streaming/`.
- [x] Write unit tests for `InMemoryStreamBroker` replay/eviction/reaper and `compilePartial` cancellation/debounce.
- [x] Write API integration tests covering: start → chunk → partial compile error (last-good-frame retained) → fix chunk → compile success → complete creates immutable version; concurrent writer returns `409`; unauthorized SSE returns `404`/`401`; abort discards draft.

## Edge cases & acceptance criteria
- **Disconnect & reconnect:** Client reconnecting with `Last-Event-ID` receives all missed events in order; if the event was evicted from the ring buffer, server emits `stream.resync` containing the current draft snapshot and latest `ephemeralBundleUrl`.
- **Mid-stream error:** Pushing truncated TSX (e.g., unclosed JSX tag) emits `compile.failed` with line/column diagnostics and does not overwrite the last valid `ephemeralBundleUrl`.
- **Idle timeout:** A writer that stops sending chunks for 120 s transitions to `expired`, emits `stream.aborted`, releases the writer lock, and cleans up ephemeral storage.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/compiler typecheck`
- `pnpm --filter @arti/api typecheck && pnpm --filter @arti/preview typecheck && pnpm --filter @arti/web typecheck`
- `pnpm --filter @arti/compiler test`
- `pnpm --filter @arti/api test -- streaming`
- `pnpm --filter @arti/web test -- stream`
- `pnpm biome check .`
- Manual smoke: stream a React TSX artifact in 10 chunks with an intentional mid-stream syntax error; verify `apps/web` shows live chunks, keeps the last good preview frame during the error, and finalizes into a persisted version.
