# Arti MCP Tools & Resources Reference

The canonical MCP tools return both a human-readable `content` text summary (plus an `image/png` block for `inspect_artifact` when screenshots are enabled) and machine-readable `structuredContent`.

---

## Tool Summary & Annotations

| Tool | Read-Only | Destructive | Idempotent | Open-World | Inline UI (`_meta.ui`) |
|---|---|---|---|---|---|
| `create_artifact` | No | No | No | No | `ui://arti/viewer` |
| `update_artifact` | No | No | No | No | `ui://arti/viewer` |
| `get_artifact` | Yes | No | Yes | No | `ui://arti/viewer` |
| `list_artifacts` | Yes | No | Yes | No | — |
| `revert_artifact` | No | No | Yes | No | `ui://arti/viewer` |
| `publish_artifact` | No | No | Yes | Yes | `ui://arti/viewer` |
| `delete_artifact` | No | Yes | Yes | No | — |
| `validate_artifact` | Yes | No | Yes | No | — |
| `inspect_artifact` | Yes | No | Yes | No | — |
| `create_artifact_asset_upload_ticket` | No | No | No | No | — |
| `list_runtime_capabilities` | Yes | No | Yes | No | — |
| `create_folder` | No | No | No | No | — |
| `list_folders` | Yes | No | Yes | No | — |
| `update_folder` | No | No | Yes | No | — |
| `delete_folder` | No | Yes | Yes | No | — |
| `publish_folder` | No | No | Yes | Yes | — |

---

## Tool Parameters & Outputs

### 1. `create_artifact`
Create a new versioned artifact (`v1`). Provide **either** `content` **or** `files` (not both).
- **Inputs:**
  - `title` (`string`, 1–200, required)
  - `mimeType` (`ArtifactMimeType`, required)
  - `content` (`string`, optional) — single-file source (stored at `entrypoint` or MIME default)
  - `files` (`Record<string, string>`, optional) — multi-file VFS map (relative safe paths, e.g. `{"App.tsx": "...", "data.ts": "..."}`)
  - `entrypoint` (`string`, optional) — override default entrypoint (e.g. `App.tsx`)
  - `description` (`string`, max 2000, optional)
  - `visibility` (`"private" | "unlisted" | "public"`, optional)
  - `tags` (`string[]`, max 20, optional)
  - `folderId` (`string | null`, optional) — place the artifact in a folder (`fld_...`) or `null` for workspace root
  - `changeSummary` (`string`, max 500, optional)
- **Output (`structuredContent`):** `{ artifactId, versionId, versionNumber, artifact, version, files, workbenchUrl, studioUrl, previewUrl }`.

### 2. `update_artifact`
Update metadata and/or create a new immutable version. Provide at least one metadata field or version mutation.
- **Inputs:**
  - `artifactId` (`string`, required)
  - Metadata (optional): `title`, `description` (nullable), `tags`, `visibility`, `folderId` (nullable — move to a folder or `null` for root)
  - Version mutation (optional): `content`, `files` (full snapshot), `upsertFiles` (`Record<string, string>`), `deleteFiles` (`string[]`), `entrypoint`. Uploaded images persist through all of these except `deleteFiles`.
  - Concurrency / history (optional): `baseVersion` (`number >= 1`, fails with `409 CONFLICT` on mismatch), `changeSummary`
- **Output (`structuredContent`):** `{ artifactId, artifact?, version?, files?, workbenchUrl, studioUrl, previewUrl? }`.

### 3. `get_artifact`
Fetch metadata, version manifest, file contents, and URLs.
- **Inputs:**
  - `artifactId` (`string`, required)
  - `version` (`number | string`, optional) — specific version number or version ID; defaults to head
  - `includeContent` (`boolean`, optional; defaults to `true` over stdio and to omitting contents over HTTP)
  - `paths` (`string[]`, optional) — limit the returned contents to these files
- **Output (`structuredContent`):** `{ artifact, version, files, contents?, notes?, workbenchUrl, studioUrl, previewUrl }`. Uploaded images are listed in `files` with type and size, never in `contents`; asking for one by `paths` returns a note.

### 4. `list_artifacts`
Search and paginate artifacts in the active workspace.
- **Inputs (all optional):** `q` (search query), `mimeType`, `tag`, `visibility`, `folderId` (folder ID `fld_...` or `"root"` for unfiled artifacts), `sort`, `order` (`"asc" | "desc"`), `cursor`, `limit` (`1–100`).
- **Output (`structuredContent`):** `{ items, nextCursor, hasMore }`.

### 5. `revert_artifact`
Restore a prior immutable version by appending it as the new head version.
- **Inputs:**
  - `artifactId` (`string`, required)
  - `targetVersion` (`number | string`, required)
  - `changeSummary` (`string`, max 500, optional)
- **Output (`structuredContent`):** `{ artifactId, revertedFromVersion, version, files, workbenchUrl, studioUrl, previewUrl }`.

### 6. `publish_artifact`
Publish an artifact and return canonical share and embed URLs. Only call when explicitly requested by the user.
- **Inputs:**
  - `artifactId` (`string`, required)
  - `visibility` (`"public" | "unlisted"`, optional)
  - `version` (`number | string`, optional) — pin a specific version
  - `slug` (`string`, optional) — URL-safe slug (`^[a-z0-9][a-z0-9-]{2,63}$`)
  - `siteName` (`string | null`, optional) — readable address `https://<siteName>-<workspace alias>.<domain>`, returned as `siteUrl`. Unique within the workspace; `null` removes it. Needs sites enabled on the server and an alias set in Settings.
- **Output (`structuredContent`):** `{ artifact, publishedVersionId, slug, shareUrl, publicUrl, embedUrl, visibility }`.

### 7. `delete_artifact`
Soft-delete an owned artifact. Destructive — confirm user intent before invoking.
- **Inputs:** `artifactId` (`string`, required).
- **Output (`structuredContent`):** `{ artifactId, deleted: true, deletedAt }`.

### 8. `validate_artifact`
Stateless dry-run compile, TypeScript/esbuild, import, JSON, CSV, Vega-Lite, and slide-deck check.
- **Inputs:**
  - `mimeType` (`ArtifactMimeType`, required)
  - `content` (`string`, optional) or `files` (`Record<string, string>`, optional) — provide exactly one
  - `entrypoint` (`string`, optional)
  - `assetPaths` (`string[]`, optional) — uploaded image paths that the source may import
- **Output (`structuredContent`):** `{ valid, compileMs?, diagnostics, resolvedImports? }`. Returns `isError: true` when `valid` is `false`. Each diagnostic includes `{ severity, file?, line?, column?, message, hint? }`.

### 9. `inspect_artifact`
Render a persisted artifact in headless Playwright Chromium and check runtime health and layout.
- **Inputs:**
  - `artifactId` (`string`, required)
  - `version` (`number | string`, optional)
  - `viewport` (`"desktop" | "mobile" | { width: 320..3840, height: 240..2160 }`, optional)
  - `waitMs` (`0–30000`, optional)
  - `includeScreenshot` (`boolean`, optional; defaults to attaching PNG image block when available)
  - `fullPage` (`boolean`, optional)
- **Output (`structuredContent`):** `{ status, inspectionId?, artifactId?, versionId?, version?, report?, screenshotUrl?, consoleErrors?, uncaughtExceptions?, networkErrors?, domBounds?, durationMs?, hasScreenshot }`.
  - `status` is one of `"ok" | "passed" | "issues_detected" | "failed" | "inspector_unavailable"`.
  - Check `report.layout.blankRender` for blank renders and `consoleErrors` / `uncaughtExceptions` / `networkErrors` for runtime failures.

### `create_artifact_asset_upload_ticket`
Mint a single-use URL for uploading files from disk into an existing artifact with `curl`. Accepts UTF-8 text files (code, CSS, JSON, SVG, and so on, including the entrypoint) and PNG, JPEG, GIF, WebP, or AVIF images. Only the given paths are added or replaced. Requires `artifacts:write`.
- **Inputs:**
  - `artifactId` (`string`, required)
  - `paths` (`string[]`, at least 1, required) — destination paths. A path with an image extension must contain that image type; any other path must contain UTF-8 text. Paths containing `=`, `%22`, `%0A`, or `%0D` are rejected because curl cannot send them as field names.
  - `changeSummary` (`string`, max 500, optional)
  - `baseVersion` (`number`, optional) — the upload fails with 409 unless this is still the latest version
  - `maxBytes` (`number`, optional, max 25 MiB) — limit for the whole upload
  - `ttlSeconds` (`30–300`, optional, default `120`)
- **Output (`structuredContent`):** `{ ticket, uploadUrl, expiresAt, artifactId, paths, maxBytes, maxAssetBytes, allowedMimeTypes, uploadCommand }`.
- **Upload:** run `uploadCommand` after pointing each `@` path at the local file. The multipart field name is the destination path, e.g. `-F 'assets/hero.avif=@./hero.avif'`. Send exactly the ticket's paths in one request; it creates one new version. A failed upload does not use up the ticket.

### 10. `list_runtime_capabilities`
Return supported MIME types, prebundled libraries, limits, and sandbox CSP rules.
- **Inputs:** `{}` (empty object).
- **Output (`structuredContent`):** `{ supportedMimeTypes, prebundledLibraries, limits, sandboxCsp }`.

### 11. `create_folder`
Create a new folder in the active workspace to organize artifacts and nested subfolders.
- **Inputs:**
  - `name` (`string`, 1–120, required)
  - `parentId` (`string | null`, optional) — parent folder ID (`fld_...`) or `null` for root
  - `visibility` (`"private" | "unlisted" | "public"`, optional)
  - `slug` (`string`, optional) — URL-safe custom slug (`^[a-z0-9][a-z0-9-]{2,63}$`)
- **Output (`structuredContent`):** `{ folder }`.

### 12. `list_folders`
List all folders in the active workspace as both a flat list and a nested folder tree.
- **Inputs:** `{}` (empty object).
- **Output (`structuredContent`):** `{ items, tree }` (plus an indented folder tree summary in `content`).

### 13. `update_folder`
Update a folder's name, parent folder, visibility, or custom slug. Provide at least one field to update.
- **Inputs:**
  - `id` (`string`, required) — folder ID (`fld_...`)
  - `name` (`string`, 1–120, optional)
  - `parentId` (`string | null`, optional) — move under a parent folder or `null` for root
  - `visibility` (`"private" | "unlisted" | "public"`, optional)
  - `slug` (`string | null`, optional) — custom slug or `null` to clear
- **Output (`structuredContent`):** `{ folder }`.

### 14. `delete_folder`
Delete a folder from the active workspace. Destructive — confirm user intent before invoking.
- **Inputs:** `id` (`string`, required) — folder ID (`fld_...`).
- **Output (`structuredContent`):** `{ folderId, deleted: true, deletedAt? }`.

### 15. `publish_folder`
Publish a folder with `public` or `unlisted` visibility and return its canonical share URL. Only call when explicitly requested by the user.
- **Inputs:**
  - `id` (`string`, required) — folder ID (`fld_...`)
  - `visibility` (`"public" | "unlisted"`, optional)
  - `slug` (`string`, optional) — URL-safe custom slug (`^[a-z0-9][a-z0-9-]{2,63}$`)
- **Output (`structuredContent`):** `{ folder, slug, publicUrl, shareUrl, visibility }`.

---

### 16. `list_boards`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Purpose:** List workspace boards (optionally filtered by `folderId`) with per-column card counts and `needsInputCount`.

### 17. `create_board`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Create a new Kanban board (`title`, optional `description`, `folderId`, `specArtifactId`, `visibility`).

### 18. `get_board`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Purpose:** Fetch full board details including cards and card events.

### 19. `create_card`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Create a card on a board with `column`, `priority`, `tags`, `linkedArtifactIds`, `externalLinks`, `specPhaseId`, and optional `blocked`/`blockedReason`/`blockedByCardIds`.

### 20. `update_card`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Update a card's fields, column, position, `agentStatus`, `progressNote`, `blocked` state, or links.

### 21. `claim_card`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Claim a board card for an agent with a time-limited lease.

### 22. `request_input`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Pause a card in `needs_input` with a structured `text`, `choice`, or `approval` question for a human.

### 23. `submit_for_review`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Move a card into `in_review` with a summary and linked artifact deliverables.

### 24. `sync_board_from_spec`
- **Annotations:** `readOnlyHint: false`, `idempotentHint: true`
- **Purpose:** Sync board cards from a linked specification artifact.

---

### `get_card`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Purpose:** Fetch one card (`boardId`, `cardId`) with its full description, attachments, and recent events.

### `list_card_attachments`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Purpose:** List attachment metadata for a card. Never returns file bytes.

### `get_card_attachment`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Purpose:** Fetch attachment metadata or, with `mode: "content"`, bounded inline content for images and text files.

### `add_card_attachment`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Add an attachment to a card. For larger files, use `create_card_attachment_upload_ticket`.

### `create_card_attachment_upload_ticket`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Purpose:** Mint a short-lived, single-use multipart upload URL for one card attachment (up to 20 MiB).

### `remove_card_attachment`
- **Annotations:** `destructiveHint: true`, `idempotentHint: true`
- **Purpose:** Soft-delete a card attachment. Confirm user intent first.

---

### 25. `export_workspace_backup`
- **Annotations:** `readOnlyHint: true`, `idempotentHint: true`
- **Input:**
  - `outputPath` (`string`, optional) — Local file path to save the `.zip` archive (always supported in `@arti/mcp-stdio`; supported in `@arti/mcp` only in `local` auth mode).
  - `versions` (`"latest" | "all"`, optional, default `"latest"`) — Include only latest artifact versions or full version history.
  - `includeDeleted` (`boolean`, optional, default `false`) — Include soft-deleted artifacts/boards.
  - `includeBase64` (`boolean`, optional) — Include base64-encoded `.zip` payload in the JSON result (defaults `false` when `outputPath` is set, `true` otherwise).
- **Output (`structuredContent`):** `{ filename, sizeBytes, versions, downloadUrl, savedPath?, archiveBase64? }`.

### 26. `import_workspace_backup`
- **Annotations:** `readOnlyHint: false`, `destructiveHint: false`
- **Input:**
  - `filePath` (`string`, optional) — Local `.zip` backup path (mutually exclusive with `archiveBase64`; local mode only in `@arti/mcp`).
  - `archiveBase64` (`string`, optional) — Base64-encoded `.zip` backup payload.
  - `conflictPolicy` (`"skip" | "create_copy" | "merge"`, optional, default `"skip"`) — How to handle existing folders, artifacts, and boards.
  - `targetApiUrl` (`string`, optional) — Optional remote Arti API base URL (e.g. `https://arti.oudapp.io`) to import directly into.
  - `targetApiKey` (`string`, optional) — Bearer token / API key for `targetApiUrl`.
- **Output (`structuredContent`):** `{ conflictPolicy, sourceWorkspace, summary, idMaps, warnings }`.

---

## MCP Resources

### `arti://runtime/capabilities`
- **MIME Type:** `application/json`
- **Contents:** Identical JSON payload to `list_runtime_capabilities` (`supportedMimeTypes`, `prebundledLibraries`, `limits`, `sandboxCsp`).

### `ui://arti/viewer`
- **MIME Type:** `text/html;profile=mcp-app`
- **Purpose:** Self-contained MCP Apps inline viewer shell rendered by capable hosts when `create_artifact`, `update_artifact`, `get_artifact`, `revert_artifact`, or `publish_artifact` completes.
- **Security:** Never executes artifact code in the viewer shell frame; embeds the isolated preview origin in a nested sandboxed `<iframe>` (`allow-scripts allow-forms allow-downloads`) with strict `_meta.ui.csp`. Non-UI hosts safely ignore `_meta.ui` and render the `content[0].text` summary with clickable URLs.

---

## Error Handling

All MCP errors set `isError: true` and return structured `{ error: { status, code, message, details?, requestId?, retryAfterSeconds? } }`:
- `401 UNAUTHORIZED` — Re-authenticate via OAuth 2.1 or set `ARTI_API_KEY`.
- `403 FORBIDDEN` — Missing scope (`artifacts:read`, `artifacts:write`, `artifacts:publish`, `artifacts:delete`, `inspector:run`) or ownership mismatch.
- `404 NOT_FOUND` — Check `artifactId` and `version`.
- `409 CONFLICT` — Re-fetch latest version via `get_artifact` and retry with updated `baseVersion`.
- `429 RATE_LIMITED` — Wait `retryAfterSeconds` before retrying.
- `504 INSPECTOR_TIMEOUT` — Simplify render or increase `waitMs`.
