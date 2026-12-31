---
name: arti
description: >-
  Create, update, validate, visually inspect, and publish interactive artifacts
  (React 19/TSX apps, HTML, SVG, Mermaid diagrams, Markdown/MDX, Vega-Lite charts,
  CSV/JSON data views, and slide decks) via the Arti MCP server or `@arti/cli`.
  Use whenever a task benefits from a live visual preview, dashboard, diagram,
  presentation, or shareable web artifact.
license: MIT
compatibility: >-
  Works with any MCP-capable host (Streamable HTTP `/mcp` or `npx @arti/mcp` stdio),
  shell-capable agents via `@arti/cli` (`npx @arti/cli`), or zero-dependency `curl`.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Arti — Interactive Artifact Authoring Workflow

Use Arti to turn ideas, data, diagrams, and UI prototypes into live, versioned, sandboxed artifacts with clickable workbench and preview URLs.

## 1. Tool Selection & Fallback Tree

Choose the highest-fidelity interface available in your environment:

1. **MCP Tools (Preferred):** If Arti MCP tools are registered in your session (`create_artifact`, `update_artifact`, `validate_artifact`, `inspect_artifact`, etc.), use them directly. Mutating tools (`create_artifact`, `update_artifact`, `revert_artifact`) automatically render inline inside MCP Apps-capable hosts via `ui://arti/viewer`.
2. **Arti CLI (`@arti/cli`):** If MCP tools are unavailable but shell access is available, run `arti` (or `npx @arti/cli`) with `--json` for machine-readable output and deterministic exit codes (`0`/`1`/`2`/`3`). See [references/cli-reference.md](references/cli-reference.md).
3. **Zero-Dependency `curl` Fallback:** If neither MCP nor Node/CLI is available, use `scripts/arti-cli.sh` (`create`, `validate`, `publish`, `get`) against `ARTI_API_URL` (default `http://localhost:4000`) with optional `ARTI_API_KEY`.

## 2. Canonical MCP Surface

The canonical MCP tools exposed by Arti:

| Tool | Purpose |
|---|---|
| `list_runtime_capabilities` | Discover supported MIME types, pinned packages, size limits, and sandbox CSP |
| `create_artifact` | Create a new artifact (`v1`) from `content` or multi-file `files` map (optionally in a `folderId`) |
| `update_artifact` | Update metadata (including `folderId`) and/or commit a new immutable version (`content`, `files`, `upsertFiles`, `deleteFiles`) |
| `get_artifact` | Fetch metadata, files, and URLs for head or a specific `version` |
| `list_artifacts` | Search and filter workspace artifacts (including by `folderId` or `"root"`) with cursor pagination |
| `revert_artifact` | Restore a prior immutable version as the new head version |
| `publish_artifact` | Publish with `public` or `unlisted` visibility and return share/embed URLs |
| `delete_artifact` | Soft-delete an owned artifact (destructive; confirm intent first) |
| `validate_artifact` | Dry-run compile/schema check without creating or mutating versions |
| `inspect_artifact` | Render in headless Chromium; return console/network errors, layout bounds, and PNG screenshot |
| `create_artifact_asset_upload_ticket` | Mint a single-use URL and curl command for uploading files from disk (code, other text, images) into an existing artifact |
| `create_folder` | Create a new folder (optionally nested under `parentId`) to organize artifacts |
| `list_folders` | List all workspace folders as both a flat list and a nested folder tree |
| `update_folder` | Update a folder's `name`, `parentId`, `visibility`, or custom `slug` |
| `delete_folder` | Delete a folder from the workspace (destructive; confirm intent first) |
| `publish_folder` | Publish a folder with `public` or `unlisted` visibility and return its canonical share URL |
| `list_boards` | List workspace boards with card counts and needs-input badges |
| `create_board` | Create a new Kanban board (optionally linked to a folder or spec artifact) |
| `get_board` | Fetch a board with all its cards and card events |
| `get_card` | Fetch one card with its full description, attachments, and recent events |
| `create_card` | Create a card on a board with priority, tags, linked artifacts, and blocker fields |
| `update_card` | Update a card's column, position, metadata, blocked state, or linked artifacts |
| `claim_card` | Claim a board card with an agent lease |
| `request_input` | Move a card to `needs_input` with a structured question for human review |
| `submit_for_review` | Move a card to `in_review` with linked deliverables |
| `sync_board_from_spec` | Sync cards on a board from a linked `arti:specs` artifact |
| `list_card_attachments` | List attachment metadata for a card |
| `get_card_attachment` | Fetch attachment metadata or bounded inline content |
| `add_card_attachment` | Add a small attachment to a card |
| `create_card_attachment_upload_ticket` | Mint a single-use upload URL for a card attachment (up to 20 MiB) |
| `remove_card_attachment` | Soft-delete a card attachment (destructive) |
| `export_workspace_backup` | Export all workspace folders, artifacts/VFS files, and boards/cards into a portable `.zip` backup |
| `import_workspace_backup` | Import a `.zip` workspace backup (local file or base64, optionally to a remote `targetApiUrl`) with `skip`, `create_copy`, or `merge` conflict handling |

MCP Resources:
- `arti://runtime/capabilities` — JSON snapshot identical to `list_runtime_capabilities`.
- `ui://arti/viewer` — Self-contained MCP Apps inline viewer (`text/html;profile=mcp-app`) bound to `create_artifact`, `update_artifact`, `get_artifact`, `revert_artifact`, and `publish_artifact`.

See [references/mcp-tools.md](references/mcp-tools.md) for exact parameters and return shapes.

## 3. Artifact Type Selection (11 Canonical MIME Types)

Pick the simplest MIME type that cleanly satisfies the user's goal:

| MIME Type | Default Entry | Use When |
|---|---|---|
| `application/vnd.arti.react` | `App.tsx` | Interactive apps, dashboards, calculators, forms, multi-file React 19 + Tailwind v4 UIs |
| `text/html` | `index.html` | Self-contained HTML/CSS/JS pages with full inline `<script>`, `onclick` handlers, relative VFS `<script src="...">`, and CDN scripts (`https://cdn.jsdelivr.net`, `https://esm.sh`) |
| `image/svg+xml` | `diagram.svg` | Crisp vector illustrations, icons, badges, or custom geometric diagrams |
| `text/vnd.mermaid` | `diagram.mmd` | Flowcharts, sequence diagrams, ERDs, Gantt charts, state machines |
| `text/markdown` | `README.md` | Structured prose, reports, specs, or documentation with tables/code blocks |
| `text/mdx` | `index.mdx` | Rich narrative docs embedding interactive React components |
| `text/code` | `main.ts` | Syntax-highlighted standalone code snippets (TS, Python, Go, SQL, Rust, etc.) |
| `text/csv` | `data.csv` | Tabular datasets rendered in an interactive sortable/filterable data grid |
| `application/json` | `data.json` | Structured JSON payloads rendered in an interactive tree/table explorer |
| `application/vnd.arti.vega-lite` | `chart.vl.json` | Declarative statistical charts (bar, line, scatter, heatmap, layered specs) |
| `text/vnd.slides` | `slides.md` | Multi-slide presentation decks separated by `---` |

## 4. Mandatory Quality & Verification Loop

Follow this loop for every non-trivial artifact:

1. **Check capabilities once per session:** Call `list_runtime_capabilities` (or read `arti://runtime/capabilities`) before authoring React/MDX so imports stay within pinned packages, `esm.sh`, and built-in `@/components/ui/*` modules. See [references/runtime-libs.md](references/runtime-libs.md).
2. **Author or patch cleanly:**
   - Use `create_artifact` for `v1` (start from [assets/starter-react.tsx](assets/starter-react.tsx) for React).
   - For follow-up edits, prefer `update_artifact` with `upsertFiles` / `deleteFiles` and `baseVersion` instead of rewriting untouched files.
   - For photos and other raster images, follow [Images](#images) below. Never put base64 image data in tool arguments.
3. **Validate before committing complex edits:** Run `validate_artifact` to catch syntax, TypeScript, import, JSON, CSV, Vega-Lite, or slide-deck errors without polluting version history.
4. **Inspect rendered output:** After creating or updating a visual artifact, call `inspect_artifact` (with `includeScreenshot: true` when you can view images).
   - Check `consoleErrors`, `uncaughtExceptions`, `networkErrors`, and `report.layout.blankRender` / horizontal overflow.
   - If issues are found, patch via `update_artifact` and re-inspect. Cap automated self-healing at **3 iterations**; if still failing, report the exact diagnostic to the user.
   - If `inspect_artifact` returns `status: "inspector_unavailable"`, rely on `validate_artifact` and note that headless visual inspection is disabled.
5. **Publish only when asked:** Never call `publish_artifact` with `visibility: "public"` or `"unlisted"` unless the user explicitly asks to share or publish. Always return the `workbenchUrl` / `previewUrl` (and `shareUrl` if published).

### Files already on disk
When code or other text files already exist on disk, upload them instead of repeating their content in `files` or `upsertFiles`:
1. Create the artifact if it does not exist yet. A minimal entrypoint is enough; the upload can replace it.
2. Call `create_artifact_asset_upload_ticket` with the `artifactId` and every destination path, e.g. `["App.tsx", "src/chart.tsx", "assets/hero.avif"]`. Pass `baseVersion` to get a 409 instead of overwriting someone else's newer version.
3. Run the returned `curl` command with each `@` path pointing at the local file.

Only the given paths are added or replaced; remove files with `deleteFiles`. Text must be UTF-8. Other binary files, such as fonts and PDFs, are rejected.

### Images

1. Call `create_artifact` with source that references each image by relative path:
   - HTML, React, MDX: `<img src="assets/hero.avif">`
   - Markdown, MDX, slides: `![Hero](assets/hero.avif)`
   - CSS: `url(...)`
   - React, MDX: `import hero from "./assets/hero.avif"`
2. Call `create_artifact_asset_upload_ticket` with the `artifactId` and every path, e.g. `["assets/hero.avif"]`.
3. Run the returned `curl` command, pointing each `@` path at the local file. All files in the request become one new version.

Rules:
- PNG, JPEG, GIF, WebP, and AVIF only: up to 10 MiB per file, 25 MiB and 100 files per upload, 50 MiB per version. A server can set lower size limits.
- SVG is text: put it in `files`.
- Uploaded images persist across later `content` / `files` updates. Remove them with `deleteFiles`.
- Until the upload finishes, React/MDX source that imports a missing image does not compile. Pass `assetPaths` to `validate_artifact` to check such source first.
- With the CLI, use `arti upload <id> <file...>` instead of steps 2 and 3.

## 5. Design Quality Bar & Responsive Layout

- **Responsive from `320px` to full-screen:** Artifacts render inside narrow MCP Apps inline iframes (`>=320px`) as well as desktop workbenches (`1440px+`). Use fluid containers (`w-full max-w-5xl mx-auto p-4 sm:p-6`), responsive grids (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`), and avoid fixed pixel widths that trigger horizontal scrollbars.
- **Grid spacing hygiene:** Never combine `space-y-*` with `grid` on the same element, and never rely on unscoped sibling top-margin rules (e.g., `.card + .card { margin-top: 16px }`) on cards reused inside CSS grids — both leave column 1 flush while shifting columns 2..N downward. Use `gap-*` (or `display: flex; flex-direction: column; gap: ...`) instead.
- **Theme-aware semantic tokens:** Use Tailwind v4 semantic classes (`bg-background`, `text-foreground`, `bg-card`, `text-muted-foreground`, `border-border`, `bg-primary`) so light and dark themes look intentional automatically.
- **Sandbox-safe by design:** Preview iframes enforce `connect-src 'none'` for React/MDX/Vega-Lite. Never call external `fetch()` APIs from inside an artifact; embed realistic sample data or accept user input/file uploads locally.
- **Zero dead controls:** Every button, filter, tab, and form input should work smoothly with real state, clear empty states, and accessible labels.

## 6. Reference Index

- [references/mcp-tools.md](references/mcp-tools.md) — Exact input/output schemas for the MCP tools and resources.
- [references/cli-reference.md](references/cli-reference.md) — `@arti/cli` (`arti`) commands, `--json`, stdin piping, and exit codes.
- [references/runtime-libs.md](references/runtime-libs.md) — Pinned React 19 / `esm.sh` packages, Tailwind v4 tokens, all 22 `@/components/ui/*` modules, and CSP limits.
- [assets/starter-react.tsx](assets/starter-react.tsx) — Golden React 19 + Tailwind v4 + shadcn starter template.
- [scripts/arti-cli.sh](scripts/arti-cli.sh) — Zero-dependency `curl` fallback script.
