# Agent Skills & CLI Contract

**Spec:** 001  
**Companion to:** [`../spec.md`](../spec.md), [`./rest-api.md`](./rest-api.md), [`./mcp-server.md`](./mcp-server.md)

`arti` provides two complementary agent interfaces beyond HTTP MCP:

1. **Agent Skills Package (`@arti/skills`)** — a portable `SKILL.md` + progressive-disclosure reference bundle that teaches any skill-capable coding agent (Claude Code, Cursor, Codex, OpenClaw, Gemini CLI) how to choose artifact types, author clean code against the runtime, self-heal errors, and publish.
2. **CLI (`@arti/cli`, binary `arti`)** — a scriptable, pipe-friendly command-line interface with deterministic `--json` output for shell-first agents, CI pipelines, and developers.

---

## 1. Agent Skills Package (`@arti/skills`) — Progressive Disclosure Contract

### 1.1 Directory Layout

```text
packages/skills/
└── arti/
    ├── SKILL.md
    └── references/
        ├── react-runtime.md
        ├── data-and-slides.md
        ├── cli-reference.md
        └── self-healing-checklist.md
```

### 1.2 Progressive Disclosure Tiers

| Tier | File(s) | Token Budget | Loaded When | Contents |
|---|---|---|---|---|
| **Tier 1 (Discovery)** | `SKILL.md` YAML frontmatter | ≤ 100 tokens | Always indexed at agent startup | `name`, `description` (explicit trigger phrases for creating/updating/inspecting/publishing interactive artifacts), `compatibility` |
| **Tier 2 (Core Guide)** | `SKILL.md` body | ≤ 2,500 tokens | Triggered when user asks for a UI, chart, diagram, deck, or artifact | Artifact-type decision matrix (all 11 MIME types), canonical MCP tool workflow, CLI fallback rules, max-3-iteration self-healing loop, links to Tier 3 references |
| **Tier 3 (Deep References)** | `references/*.md` | On-demand | Read only for the specific artifact type or failure mode | Prebundled React/shadcn APIs & VFS conventions, Vega-Lite/Mermaid/Slides syntax, full CLI flags, common compile/CSP/layout fixes |

### 1.3 `SKILL.md` Frontmatter Contract

```yaml
---
name: arti
description: >-
  Create, iterate, validate, visually inspect, and publish interactive artifacts
  (React/TSX apps, HTML, SVG, Mermaid diagrams, Markdown/MDX, Vega-Lite charts,
  CSV/JSON explorers, and slide decks) using the Arti MCP server or `arti` CLI.
  Use whenever a task benefits from a live visual preview, interactive dashboard,
  diagram, presentation, or shareable web artifact.
license: MIT
compatibility: >-
  Works with any MCP-capable host (via `arti` MCP server) or shell-capable agent
  (via `arti` CLI with `--json`).
metadata:
  package: "@arti/skills"
  spec-version: "1"
---
```

### 1.4 Canonical Agent Workflow Encoded in `SKILL.md`

1. **Discover runtime:** Call `list_runtime_capabilities` (or read `arti://runtime/capabilities` / run `arti capabilities --json`) once per session before authoring `application/vnd.arti.react` so imports stick to prebundled packages (`react`, `lucide-react`, `recharts`, `shadcn/ui`) or allowed `esm.sh` packages.
2. **Choose the minimal MIME type:** Prefer `text/vnd.mermaid` for flowcharts, `application/vnd.arti.vega-lite` for standard statistical charts, `text/vnd.slides` for decks, and `application/vnd.arti.react` for interactive apps/dashboards.
3. **Create or patch:** Use `create_artifact` for `v1`; prefer `update_artifact` with `search_replace` or `unified_diff` for iterative edits rather than rewriting entire files.
4. **Validate before/after complex edits:** Call `validate_artifact` to catch TypeScript/esbuild/import errors quickly without polluting version history.
5. **Inspect visually when layout matters:** Call `inspect_artifact` (with `includeScreenshot: true` for visual agents) and run a bounded self-healing loop (max **3** repair attempts) to resolve console errors, uncaught exceptions, CSP/network failures, or horizontal overflow (`domBounds.overflowX`).
6. **Publish only when requested:** Never call `publish_artifact` with `visibility: "public"` unless the user explicitly asks to share/publish.

### 1.5 Skill Installation

`npx @arti/skills install` (also exposed as `arti skills install`) copies `arti/` into the detected agent skill directory:
- `--target auto` (default): detects project `.agents/skills/`, `.claude/skills/`, `.cursor/skills/`, or falls back to `~/.agents/skills/`.
- `--global`: installs into user-home skill directory.
- `--json`: reports installed path and files written.

---

## 2. CLI Contract (`@arti/cli`, binary `arti`)

### 2.1 Global Flags & Configuration Precedence

Precedence (highest to lowest): **CLI flags** > **Environment variables** > **Config file (`~/.config/arti/config.json`)** > **Defaults**.

| Flag | Env Var | Default | Description |
|---|---|---|---|
| `--api-url <url>` | `ARTI_API_URL` | `http://localhost:4000` | Base URL of `apps/api` |
| `--api-key <key>` | `ARTI_API_KEY` | *(none)* | Bearer API key (or OAuth token) |
| `--json` | `ARTI_JSON=1` | `false` | Emit strict machine-readable JSON to `stdout`; all human logs go to `stderr` |
| `-q, --quiet` | — | `false` | Suppress non-essential output (prints ID or URL only) |
| `--no-color` | `NO_COLOR` | `false` | Disable ANSI colors |
| `--config <path>` | `ARTI_CONFIG` | `~/.config/arti/config.json` | Custom config file path |

### 2.2 Command Surface

| Command | Arguments & Key Flags | Purpose |
|---|---|---|
| `arti auth login` | `--api-url`, `--token <key>` (non-interactive) | Authenticate against `multi-user` instance (browser PKCE or API key) and save credentials |
| `arti auth logout` | — | Clear stored token and revoke session |
| `arti auth status` | `--json` | Show current `apiUrl`, `authMode`, principal, and scopes |
| `arti create [file\|-]` | `--title <str>` (req), `--type <mime>` (req or inferred from ext), `--dir <vfs-dir>`, `--entry <path>`, `--language <lang>`, `--tag <t>` (repeatable), `--message <m>`, `--stream`, `--open`, `--json` | Create new artifact (`v1`) from file, `stdin` (`-`), or multi-file directory |
| `arti update <id> [file\|-]` | `--patch <diff-file>`, `--find <str> --replace <str> [--replace-all] [--path <vfs-path>]`, `--dir <vfs-dir>`, `--title`, `--base-version <n>`, `--message <m>`, `--stream`, `--json` | Create new immutable version via full replace, unified diff, or search-replace |
| `arti get <id>` | `--version <n>`, `--out <file\|dir>`, `--raw`, `--json` | Fetch artifact metadata and content/files |
| `arti list` | `--type <mime>`, `--visibility <v>`, `--tag <t>`, `--query <q>`, `--limit <n>`, `--cursor <c>`, `--json` | List artifacts |
| `arti diff <id>` | `--from <v1>`, `--to <v2>`, `--json` | Show unified diff between two versions |
| `arti revert <id>` | `--to <version>` (req), `--message <m>`, `--json` | Revert artifact to a prior version as new head |
| `arti publish <id>` | `--visibility private\|unlisted\|public` (req), `--slug <s>`, `--password <p>`, `--expires-in <dur>`, `--no-fork`, `--json` | Publish or update sharing settings |
| `arti delete <id>` | `--yes`, `--json` | Soft-delete artifact (`--yes` required in non-interactive shells) |
| `arti validate [file\|-]` | `--type <mime>`, `--dir <vfs-dir>`, `--entry <path>`, `--json` | Run stateless compile/TS/import validation |
| `arti inspect <id>` | `--version <n>`, `--viewport <WxH>`, `--wait-ms <ms>`, `--screenshot <path>`, `--full-page`, `--fail-on-error`, `--json` | Run headless Playwright inspection; optionally save PNG screenshot |
| `arti export <id>` | `--format zip\|html\|bundle`, `--version <n>`, `--out <path>` (req), `--json` | Export artifact bundle |
| `arti capabilities` | `--json` | Print server runtime capabilities |
| `arti mcp` | `--api-url`, `--api-key` | Start the stdio MCP server (delegates to `@arti/mcp`) |
| `arti skills install` | `--target auto\|claude\|cursor\|agents`, `--global`, `--json` | Install `@arti/skills` `SKILL.md` bundle |

### 2.3 File Extension → MIME Type Inference

When `--type` is omitted on `arti create` / `arti validate`:

| Extension | Inferred MIME Type |
|---|---|
| `.tsx`, `.jsx` | `application/vnd.arti.react` |
| `.html`, `.htm` | `text/html` |
| `.svg` | `image/svg+xml` |
| `.mmd`, `.mermaid` | `text/vnd.mermaid` |
| `.md` | `text/markdown` |
| `.mdx` | `text/mdx` |
| `.csv` | `text/csv` |
| `.json` | `application/json` |
| `.vl.json` | `application/vnd.arti.vega-lite` |
| `.slides.md` | `text/vnd.slides` |
| Other code extensions (`.ts`, `.py`, `.go`, `.rs`, `.sql`, etc.) | `text/code` (with `language` inferred) |

### 2.4 `--json` Output Envelope Contract

When `--json` is passed, `stdout` **only** contains valid JSON (no spinners, banners, or ANSI codes).

Success envelope:
```json
{
  "ok": true,
  "data": {
    "artifact": {
      "id": "01JEX9K2M4N6P8Q0R2S4T6V8W0",
      "title": "Revenue Dashboard",
      "type": "application/vnd.arti.react",
      "headVersion": 1,
      "studioUrl": "http://localhost:3000/a/01JEX9K2M4N6P8Q0R2S4T6V8W0",
      "previewUrl": "http://localhost:4001/render/01JEX9K2M4N6P8Q0R2S4T6V8W0/1"
    }
  }
}
```

Error envelope:
```json
{
  "ok": false,
  "error": {
    "code": "CONFLICT",
    "message": "Base version 2 does not match current head version 3",
    "details": { "headVersion": 3, "baseVersion": 2 }
  }
}
```

With `--stream --json`, `stdout` emits newline-delimited JSON (NDJSON) matching the SSE event payloads in [`./rest-api.md`](./rest-api.md) §4, ending with the final `{ "ok": true, "data": ... }` summary line.

### 2.5 Exit Codes

| Exit Code | Meaning |
|---|---|
| `0` | Success |
| `1` | Unexpected runtime, network, or server `5xx` error |
| `2` | CLI argument usage error or local input validation failure |
| `3` | Authentication or authorization failure (`401` / `403`) |
| `4` | Resource not found (`404`) |
| `5` | Conflict or optimistic-lock failure (`409`) |
| `6` | Artifact validation or headless inspection found errors (`validate` failed, or `inspect --fail-on-error` reported console/uncaught/CSP errors) |

### 2.6 Pipe & Automation Examples

```bash
# Pipe from stdin and capture artifact ID
cat Dashboard.tsx | arti create --title "Q4 Metrics" --type application/vnd.arti.react --json

# Search-replace patch with optimistic concurrency
arti update 01JEX9K2 --base-version 1 --find "bg-slate-900" --replace "bg-zinc-950" --json

# CI/agent verification gate with screenshot capture
arti inspect 01JEX9K2 --viewport 1440x900 --screenshot ./preview.png --fail-on-error --json
```
