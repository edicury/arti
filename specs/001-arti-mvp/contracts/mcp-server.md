# MCP Server & MCP Apps Inline UI Contract

**Spec:** 001  
**Companion to:** [`../spec.md`](../spec.md), [`./rest-api.md`](./rest-api.md), [`./skills-and-cli.md`](./skills-and-cli.md)

`arti` exposes an agent-agnostic Model Context Protocol (MCP) server over two transports backed by the same tool and resource registry:

1. **Streamable HTTP (`apps/mcp`)** — mounted at `/mcp` (`POST`, `GET`, `DELETE`), designed for remote and cloud MCP hosts (ChatGPT, Claude Web, Claude Code remote, Cursor remote, custom agents).
2. **Stdio (`packages/mcp-stdio`, `npx @arti/mcp`)** — lightweight local bridge for desktop/CLI MCP hosts (Claude Desktop, Claude Code, Cursor, Codex, Windsurf), communicating with `apps/api` via `ARTI_API_URL` (default `http://localhost:4000`) and optional `ARTI_API_KEY`.

---

## 1. Transport, Auth & Session Rules

- **Protocol version:** MCP Streamable HTTP (`2025-03-26` / `2025-06-18`) + MCP Apps UI extension (`ui://` resources with `text/html;profile=mcp-app`).
- **Session header:** `apps/mcp` supports `Mcp-Session-Id` for stateful SSE notifications and stateless `POST /mcp` tool invocations.
- **Auth in `AUTH_MODE=local`:** Zero-login by default. If `ARTI_API_KEY` is configured on the server, clients must pass `Authorization: Bearer <ARTI_API_KEY>`.
- **Auth in `AUTH_MODE=multi-user`:**
  - `apps/mcp` acts as an **OAuth 2.1 Resource Server** implementing **RFC 9728**. Unauthenticated requests to `/mcp` receive `401 Unauthorized` with:
    ```http
    WWW-Authenticate: Bearer resource_metadata="https://<api-host>/.well-known/oauth-protected-resource", scope="artifacts:read artifacts:write"
    ```
  - Supports **PKCE S256**, **CIMD** (Client ID Metadata Document), and **DCR** (Dynamic Client Registration) via `apps/api` OAuth endpoints.
  - Also accepts scoped static Bearer API keys (`Authorization: Bearer arti_sk_<secret>`) for headless/CI agents.
- **Delegation rule:** `apps/mcp` never writes to the database or storage directly; every tool forwards the caller's verified principal/token to `apps/api` REST endpoints so ownership, scopes, rate limits, and audit logs remain single-sourced.

---

## 2. MCP Tools (10 Canonical Tools)

### 2.1 Tool & Annotation Matrix

| # | Tool Name | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` | Required Scope | `_meta.ui.resourceUri` |
|---|---|---|---|---|---|---|---|
| 1 | `create_artifact` | `false` | `false` | `false` | `false` | `artifacts:write` | `"ui://arti/viewer"` |
| 2 | `update_artifact` | `false` | `false` | `false` | `false` | `artifacts:write` | `"ui://arti/viewer"` |
| 3 | `get_artifact` | `true` | `false` | `true` | `false` | `artifacts:read` | — |
| 4 | `list_artifacts` | `true` | `false` | `true` | `false` | `artifacts:read` | — |
| 5 | `revert_artifact` | `false` | `false` | `true` | `false` | `artifacts:write` | `"ui://arti/viewer"` |
| 6 | `publish_artifact` | `false` | `false` | `true` | `true` | `artifacts:publish` | — |
| 7 | `delete_artifact` | `false` | `true` | `true` | `false` | `artifacts:delete` | — |
| 8 | `validate_artifact` | `true` | `false` | `true` | `false` | `artifacts:read` | — |
| 9 | `inspect_artifact` | `true` | `false` | `true` | `false` | `inspector:run` | — |
| 10 | `list_runtime_capabilities` | `true` | `false` | `true` | `false` | `artifacts:read` | — |

### 2.2 Tool Input & Output Contracts

All tools return both human-readable `content` blocks (so non-UI MCP clients receive complete URLs and summaries) and machine-readable `structuredContent` matching `packages/contracts`.

#### 1. `create_artifact`
- **Purpose:** Create a new artifact (`v1`) from single-file `content` or multi-file VFS `files`.
- **Input:** `CreateArtifactInputSchema` (`title`, `type`, `content` | `files`, optional `description`, `language`, `entryPath`, `tags`, `message`).
- **Result:**
  - `_meta.ui.resourceUri`: `"ui://arti/viewer"`
  - `structuredContent`: `{ artifact, version }` (includes `studioUrl`, `previewUrl`, `headVersion: 1`)
  - `content`: Text summary with title, ID, MIME type, version, and clickable `studioUrl`.

#### 2. `update_artifact`
- **Purpose:** Create a new immutable version of an existing artifact via full replacement, unified diff, or search-replace patch, and/or update metadata.
- **Input:**
  ```ts
  z.object({
    artifactId: z.string(),
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).nullable().optional(),
    tags: z.array(z.string()).max(20).optional(),
    mutation: ContentMutationSchema.optional(), // mode: "replace" | "unified_diff" | "search_replace"
    baseVersion: z.number().int().positive().optional(),
    message: z.string().max(500).optional(),
  })
  ```
- **Result:**
  - `_meta.ui.resourceUri`: `"ui://arti/viewer"`
  - `structuredContent`: `{ artifact, version, previousVersion }`
  - `content`: Text summary noting new version number and `studioUrl`. Returns `isError: true` on `409 CONFLICT` (`baseVersion` mismatch) or `422` (patch failed to match).

#### 3. `get_artifact`
- **Purpose:** Retrieve artifact metadata and content/files at head or a specific historical `version`.
- **Input:** `{ artifactId: string, version?: number, includeContent?: boolean }` (`includeContent` defaults to `true`).
- **Result:** `structuredContent`: `{ artifact, version }`.

#### 4. `list_artifacts`
- **Purpose:** List artifacts owned by the caller with filtering and cursor pagination.
- **Input:** `{ type?: ArtifactMimeType, visibility?: "private"|"unlisted"|"public", tag?: string, q?: string, limit?: number, cursor?: string }`.
- **Result:** `structuredContent`: `{ items: ArtifactSummary[], nextCursor: string | null }`.

#### 5. `revert_artifact`
- **Purpose:** Restore a prior immutable version as the new head version (idempotent: reverting when head already matches `targetVersion` content hash is a no-op returning current head).
- **Input:** `{ artifactId: string, targetVersion: number, message?: string }`.
- **Result:** `_meta.ui.resourceUri`: `"ui://arti/viewer"`; `structuredContent`: `{ artifact, version, revertedFromVersion }`.

#### 6. `publish_artifact`
- **Purpose:** Change visibility (`private`, `unlisted`, `public`), custom `slug`, optional `password`, `expiresAt`, or `allowFork`. Marked `openWorldHint: true` because publishing exposes the artifact outside the private workspace.
- **Input:** `{ artifactId: string } & PublishArtifactInputSchema`.
- **Result:** `structuredContent`: `{ artifact, shareUrl, visibility, expiresAt }`.

#### 7. `delete_artifact`
- **Purpose:** Soft-delete an artifact. Marked `destructiveHint: true` so hosts prompt for user confirmation.
- **Input:** `{ artifactId: string }`.
- **Result:** `structuredContent`: `{ artifactId, deleted: true, deletedAt }`.

#### 8. `validate_artifact`
- **Purpose:** Fast, stateless compile/TypeScript/import/schema check without creating or modifying any artifact.
- **Input:** `ValidateArtifactInputSchema` (`type`, `content` | `files`, `entryPath?`).
- **Result:** `structuredContent`: `ValidateArtifactResponseSchema` (`valid`, `compileMs`, `diagnostics`, `resolvedImports`).

#### 9. `inspect_artifact`
- **Purpose:** Render an artifact in headless Playwright Chromium (`apps/inspector`) and collect console errors, uncaught exceptions, network/CSP failures, DOM bounds, and an optional PNG screenshot.
- **Input:** `{ artifactId: string } & InspectArtifactInputSchema` (`version?`, `viewport?`, `waitMs?`, `includeScreenshot?`, `fullPage?`).
- **Result:**
  - `structuredContent`: `InspectArtifactResponseSchema` (excluding raw base64 when emitted as an MCP image block to avoid duplication).
  - `content`:
    1. `{ type: "text", text: "<concise diagnostic summary>" }`
    2. When `includeScreenshot: true`: `{ type: "image", data: "<base64-png>", mimeType: "image/png" }` so multimodal agents can visually inspect layout, contrast, and overflow.

#### 10. `list_runtime_capabilities`
- **Purpose:** Return supported MIME types, prebundled React/shadcn/chart packages, `esm.sh` rules, and platform limits.
- **Input:** `{}` (empty object).
- **Result:** `structuredContent`: `RuntimeCapabilitiesResponseSchema`.

---

## 3. MCP Resources

| URI | MIME Type | Purpose |
|---|---|---|
| `arti://runtime/capabilities` | `application/json` | Canonical runtime capabilities JSON (identical payload to `list_runtime_capabilities`) |
| `arti://artifacts/{id}` | `application/json` | Read-only head snapshot of an artifact (metadata + VFS files) |
| `arti://artifacts/{id}/versions/{version}` | `application/json` | Read-only immutable snapshot at `{version}` |
| `ui://arti/viewer` | `text/html;profile=mcp-app` | Self-contained MCP Apps inline viewer shell rendered by capable hosts |

---

## 4. MCP Apps `ui://arti/viewer` Inline UI Contract

### 4.1 Tool Metadata Binding

Tool definitions for `create_artifact`, `update_artifact`, and `revert_artifact` declare:

```json
{
  "_meta": {
    "ui": {
      "resourceUri": "ui://arti/viewer",
      "visibility": ["model", "app"]
    }
  }
}
```

When a host supports MCP Apps, it fetches `resources/read` for `ui://arti/viewer`, renders it inside a sandboxed iframe, and delivers the tool result payload via JSON-RPC over `window.postMessage`.

### 4.2 JSON-RPC 2.0 `postMessage` Lifecycle

| Direction | Method | Purpose |
|---|---|---|
| App → Host | `ui/initialize` | Handshake with `protocolVersion`, `appInfo` (`name: "arti-viewer"`), `appCapabilities` |
| App → Host | `ui/notifications/initialized` | Signals viewer shell is ready to receive tool payloads |
| Host → App | `ui/notifications/tool-input` | Optional early preview of tool arguments while tool is running |
| Host → App | `ui/notifications/tool-result` | Delivers `structuredContent` (`artifact`, `version`, signed `previewUrl`, `studioUrl`, `shareUrl`) |
| Host → App | `ui/notifications/host-context-changed` | Theme (`light`\|`dark`), locale, viewport/container dimensions |
| App → Host | `ui/size-change` | Requests iframe height adjustment (`{ width, height }`) to avoid double scrollbars |
| App → Host | `ui/open-link` | Opens `studioUrl` or `shareUrl` in the user's browser (`{ url }`) |
| App → Host | `tools/call` | Optional user-triggered actions from the viewer toolbar (e.g., `get_artifact` for version switcher, `revert_artifact` on explicit click) |

### 4.3 Security & CSP Contract (`_meta.ui.csp`)

The `ui://arti/viewer` resource declares strict Content Security Policy metadata and **never** executes untrusted user/agent artifact code directly in the viewer shell frame. Instead, the viewer shell embeds the dedicated preview origin (`:4001` / `*.arti-usercontent.com`) in a nested `<iframe sandbox="allow-scripts allow-forms allow-downloads">` using a short-lived signed `previewUrl`.

```json
{
  "uri": "ui://arti/viewer",
  "mimeType": "text/html;profile=mcp-app",
  "_meta": {
    "ui": {
      "csp": {
        "connectDomains": ["https://<api-origin>"],
        "resourceDomains": ["https://<studio-origin>"],
        "frameDomains": ["https://<preview-origin>"],
        "baseUriDomains": []
      },
      "prefersBorder": true
    }
  }
}
```

- `allow-same-origin` is **forbidden** on the nested preview iframe when preview and viewer share a registrable domain; in production, preview runs on a separate origin (`*.arti-usercontent.com`) with `sandbox="allow-scripts allow-forms allow-downloads allow-popups"`.
- No cookies, `localStorage`, or OAuth tokens are ever passed into the preview iframe; authentication for private previews uses single-artifact, short-lived HMAC/JWT preview tokens scoped strictly to `(artifactId, version)`.

### 4.4 Graceful Degradation

Hosts that do not implement MCP Apps ignore `_meta.ui.resourceUri` and display the `content[0].text` summary containing:
- Artifact title, MIME type, and version number
- Direct `studioUrl` (and `shareUrl` if published)
- Any validation/inspection warnings

---

## 5. Error Mapping (REST → MCP)

| REST Status / Code | MCP Response |
|---|---|
| `400` / `422` (`VALIDATION_ERROR`, `UNPROCESSABLE_ENTITY`) | `CallToolResult` with `isError: true`, actionable field/patch diagnostics so the agent can self-correct |
| `401` (`UNAUTHORIZED`) | Streamable HTTP: HTTP `401` + `WWW-Authenticate` (triggers OAuth flow); Stdio: `isError: true` instructing user to configure `ARTI_API_KEY` or run `arti auth login` |
| `403` (`FORBIDDEN`) | `isError: true` naming the missing scope or ownership mismatch |
| `404` (`NOT_FOUND`) | `isError: true` identifying missing `artifactId` or `version` |
| `409` (`CONFLICT`) | `isError: true` reporting current `headVersion` vs supplied `baseVersion` |
| `429` (`RATE_LIMITED`) | `isError: true` with `retryAfterSeconds` |
| `504` (`INSPECTOR_TIMEOUT`) | `isError: true` suggesting simplified render or increased `waitMs` |
