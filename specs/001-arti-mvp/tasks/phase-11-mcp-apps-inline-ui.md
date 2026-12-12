# Phase 11 — MCP Apps inline UI

**Status:** ✅ COMPLETE
**Dependencies:** 05 (`apps/preview` isolated runtime), 10 (`apps/mcp` Streamable HTTP & stdio).
**Type:** Single-file MCP App viewer bundle (`apps/mcp/src/ui/` or `packages/mcp-app-viewer`), MCP resource registration & `_meta.ui` tool wiring (`apps/mcp`, `packages/mcp-stdio`), and CSP/bridge security tests.
**Execution:** Main thread = MCP Apps protocol contracts (`packages/shared/src/mcp-apps.ts`) and end-to-end host-simulation verification; Subagent A = Vite single-file `ui://arti/viewer` React app + `@modelcontextprotocol/ext-apps` host bridge + toolbar; Subagent B = `apps/mcp` + `packages/mcp-stdio` resource registration, `_meta.ui` annotations on artifact tools, and CSP metadata configuration.

## Scope
- **MCP App resource (`ui://arti/viewer`):** Serves a self-contained single-file HTML bundle (`text/html;profile=mcp-app`) built with Vite + `vite-plugin-singlefile` that renders any `arti` artifact inline inside MCP Apps-capable hosts (Claude, ChatGPT, Goose, VS Code, Cursor).
- **Tool `_meta.ui` wiring:** Attach `_meta: { ui: { resourceUri: "ui://arti/viewer" } }` to `create_artifact`, `update_artifact`, `get_artifact`, `revert_artifact`, and `publish_artifact` tool definitions, returning structured `structuredContent` alongside human-readable text fallbacks.
- **Host bridge (`@modelcontextprotocol/ext-apps`):** Implements `ui/initialize`, receives `ui/notifications/tool-input` (for streaming/loading state) and `ui/notifications/tool-result` (for compiled preview URL + metadata), emits `ui/size-changed` for responsive iframe auto-sizing, `ui/open-link` for "Open in Workbench", and `ui/call-server-tool` for inline version switching / refresh.
- **Inline viewer chrome:** Minimal, theme-aware (follows host light/dark theme from `ui/initialize` hostContext) header bar with artifact title, version badge, "Preview / Code" toggle, "Open Fullscreen" (`ui/open-link`), and "Copy Link".
- **Isolated preview framing:** Inside the MCP App iframe, renders the artifact via `<iframe src="<PREVIEW_ORIGIN>/..." sandbox="allow-scripts">` with strict `_meta.ui.csp` declarations (`frameDomains`, `connectDomains`).
- **Graceful degradation:** Hosts that do not support MCP Apps ignore `_meta.ui` and receive complete markdown text output with `workbenchUrl`, `previewUrl`, and version summary.
- **Out of scope:** Inline code editing inside the MCP App viewer (full editing remains in `apps/web`), custom host-specific proprietary extensions outside the standard MCP Apps spec.

## Core invariants
1. **Self-contained viewer bundle:** `ui://arti/viewer` HTML must have zero external script/stylesheet dependencies (all JS/CSS inlined at build time) so it loads reliably inside strict host sandboxes.
2. **Strict CSP allowlisting:** `_meta.ui.csp` declares only `frameDomains: [PREVIEW_ORIGIN]` and `connectDomains: [API_ORIGIN]` (never `*` or `unsafe-eval`); any runtime origin mismatch is rejected.
3. **Dual-format tool responses:** Every UI-enabled tool returns both `content: [{ type: "text", text: ... }]` and `structuredContent: { artifactId, versionId, title, type, previewUrl, workbenchUrl, embedUrl, diagnostics }` so text-only agents and MCP Apps hosts both work identically.
4. **Responsive auto-sizing:** Viewer observes inner content height (clamped to `[240px, 800px]` default with fullscreen expand) and debounces `ui/size-changed` notifications to prevent layout thrashing in chat UIs.
5. **Theme & accessibility parity:** Respects host `theme` (`light | dark`) and `prefers-reduced-motion`, with keyboard-accessible toolbar controls.

## Data model / API surface
- **No DB changes.**
- **Shared schemas (`packages/shared/src/mcp-apps.ts`):** `McpAppArtifactPayload`, `McpAppCspMeta`, `McpAppResourceUri = "ui://arti/viewer"`.
- **MCP Resource (`apps/mcp` & `packages/mcp-stdio`):**
  - URI: `ui://arti/viewer`
  - `mimeType`: `text/html;profile=mcp-app`
  - `_meta.ui.csp`: `{ frameDomains: [env.PREVIEW_ORIGIN], connectDomains: [env.API_ORIGIN], resourceDomains: [] }`
- **Updated MCP Tools (`apps/mcp`):** `create_artifact`, `update_artifact`, `get_artifact`, `revert_artifact`, `publish_artifact` include `_meta.ui.resourceUri = "ui://arti/viewer"` and `structuredContent`.
- **Viewer bundle build:** `apps/mcp/src/ui/` (or `packages/mcp-app-viewer/`) compiles to `dist/viewer.html`, embedded/loaded by `apps/mcp` and `packages/mcp-stdio` at runtime.

## Tasks
- [x] Define `McpAppArtifactPayload`, `McpAppCspMeta`, and `_meta.ui` helper builders in `packages/shared/src/mcp-apps.ts`.
- [x] Scaffold the Vite + React + `vite-plugin-singlefile` viewer app in `apps/mcp/src/ui/` with strict bundle size budget (`< 150 KiB` gzipped) and zero external runtime URLs.
- [x] Implement `@modelcontextprotocol/ext-apps` `App` client handshake (`ui/initialize`, `ontoolinput`, `ontoolresult`, host theme/reduced-motion sync, debounced `sendSizeChanged`, `openLink`, `callServerTool`).
- [x] Build the inline viewer UI components: compiling/skeleton state, isolated `PREVIEW_ORIGIN` iframe, source-code drawer toggle, version selector/badge, copy link button, and structured diagnostic error banner.
- [x] Register `ui://arti/viewer` resource in both `apps/mcp` and `packages/mcp-stdio` with `mimeType: "text/html;profile=mcp-app"` and dynamic `_meta.ui.csp` derived from `PREVIEW_ORIGIN` and `API_ORIGIN`.
- [x] Attach `_meta.ui.resourceUri = "ui://arti/viewer"` and `structuredContent` to `create_artifact`, `update_artifact`, `get_artifact`, `revert_artifact`, and `publish_artifact` while preserving complete markdown `content` text fallbacks.
- [x] Build a mock MCP Apps host test harness in Vitest to verify `ui/initialize` → `ui/notifications/tool-input` → `ui/notifications/tool-result` → iframe `src` matches `PREVIEW_ORIGIN` → `ui/size-changed` → `ui/open-link`.
- [x] Add an automated build assertion test verifying `dist/viewer.html` contains zero external `<script src="http...">` or `<link href="http...">` tags and stays under the size budget.

## Edge cases & acceptance criteria
- **Origin mismatch defense:** If `structuredContent.previewUrl` does not match the configured `PREVIEW_ORIGIN`, the viewer refuses to mount the iframe and displays a security error state.
- **Compile error result:** When `create_artifact` or `update_artifact` returns `isError: true` with compiler diagnostics, the viewer renders the diagnostic list inline without crashing or hanging in loading state.
- **Non-UI MCP host:** A standard MCP client ignoring `_meta.ui` still receives full artifact ID, version, preview URL, workbench URL, and status in `content[0].text`.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/mcp typecheck && pnpm --filter @arti/mcp-stdio typecheck`
- `pnpm --filter @arti/mcp build` (verifies `viewer.html` single-file build succeeds and passes size/no-external-URL assertion)
- `pnpm --filter @arti/mcp test -- mcp-apps`
- `pnpm --filter @arti/mcp-stdio test -- mcp-apps`
- `pnpm biome check .`
