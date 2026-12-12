# Phase 13 — CLI and agent skills package

**Status:** ✅ COMPLETE
**Dependencies:** 03 (API CRUD), 04 (`packages/compiler` validate), 08 (live streaming SSE), 09 (sharing/fork), 10 (`packages/mcp-stdio`), 12 (inspector).
**Type:** CLI package (`packages/cli`, `npx @arti/cli` / `arti` bin), project manifest schema (`packages/shared`), and agent skill package (`skills/arti` for `npx skills add`).
**Execution:** Main thread = `arti.json` manifest schema (`packages/shared/src/manifest.ts`) and end-to-end CLI/skill verification; Subagent A = `packages/cli` core commands (`init`, `login`, `create`, `push`, `pull`, `validate`, `inspect`, `publish`, `fork`, `list`, `delete`, `open`, `mcp-config`) + unit/integration tests; Subagent B = `packages/cli` `arti dev` file-watcher with live streaming push; Subagent C = `skills/arti/` (`SKILL.md` + `references/`) authoring and validation.

## Scope
- **CLI (`packages/cli`, `npx @arti/cli`):** Fast, scriptable TypeScript CLI for humans, CI pipelines, and terminal-native coding agents:
  - **Auth & config:** `arti login` (interactive URL + API key or browser device/token flow), `arti logout`, `arti whoami`, `arti config`. Stores credentials in `~/.config/arti/config.json` (`0600`).
  - **Authoring & sync:** `arti init` (scaffolds `arti.json` + starter TSX/HTML/SVG/Markdown/Mermaid file), `arti create <file>`, `arti push` (creates new immutable version), `arti pull <id> [dir]`, `arti dev` (watches local files and streams live updates via Phase 08 SSE streaming API).
  - **Quality & lifecycle:** `arti validate` (local or remote dry-run compile), `arti inspect` (invokes Phase 12 inspector and prints diagnostics / saves screenshot), `arti publish`, `arti fork <id>`, `arti list`, `arti revert <id> <version>`, `arti delete <id>`, `arti open <id>`.
  - **MCP setup helper:** `arti mcp-config [--client claude-code|cursor|codex|claude-desktop|windsurf] [--write]` outputs or installs the exact MCP configuration block (Streamable HTTP or `npx @arti/mcp`).
- **Agent Skills package (`skills/arti`):** Installable via `npx skills add <repo>/skills/arti` containing `SKILL.md` + focused `references/` docs teaching any coding agent how to:
  - Choose the right artifact type (`react-tsx`, `html`, `svg`, `mermaid`, `markdown`).
  - Query `list_runtime_capabilities` / `arti://runtime/capabilities` before writing imports.
  - Execute the create → validate → inspect → fix → publish loop via MCP tools or `@arti/cli`.
- **Out of scope:** GUI installer, TUI dashboard, and publishing packages to npm registry (prepared for publish, dry-run verified).

## Core invariants
1. **Machine-readable first:** Every CLI command supports `--json` (clean JSON on `stdout`, zero decorative ANSI/spinners) and deterministic exit codes: `0` success, `1` runtime/network error, `2` compile/validation error, `3` auth error.
2. **Non-interactive CI & env overrides:** `ARTI_API_URL` and `ARTI_API_KEY` environment variables override `~/.config/arti/config.json` with zero interactive prompts when running in non-TTY / CI environments.
3. **Credential hygiene:** Config file is written with `0600` permissions; API keys are redacted in `--verbose` logs, error messages, and `arti whoami` output.
4. **Accurate skill documentation:** `skills/arti/SKILL.md` must match the exact 10 MCP tool names, CLI subcommands, and runtime capabilities verified against `packages/shared` (checked by an automated consistency test).
5. **Zero-login local ergonomics:** When targeting a local `AUTH_MODE=local` server (`http://localhost:4000`), `arti create` / `arti push` / `arti dev` work immediately without running `arti login`.

## Data model / API surface
- **No DB changes.** Consumes `apps/api` REST v1 endpoints.
- **Manifest schema (`packages/shared/src/manifest.ts`):** `arti.json` (`{ artifactId?: string, title: string, type: ArtifactType, entry: string, visibility?: Visibility, tags?: string[] }`).
- **CLI binary (`packages/cli`):**
  - Package name: `@arti/cli`, bin: `arti`.
  - Global flags: `--url`, `--api-key`, `--json`, `--quiet`, `--verbose`.
- **Skills package (`skills/arti/`):**
  - `skills/arti/SKILL.md` (YAML frontmatter `name: arti`, `description`, workflow instructions, anti-patterns).
  - `skills/arti/references/mcp-tools.md` (concise reference of all 10 MCP tools + `arti://runtime/capabilities` + `ui://arti/viewer`).
  - `skills/arti/references/cli-reference.md` (concise `@arti/cli` command cheatsheet).

## Tasks
- [x] Define `ArtiManifestSchema` (`arti.json`) in `packages/shared/src/manifest.ts` and export from `packages/shared/src/index.ts`.
- [x] Scaffold `packages/cli` (`@arti/cli`, `bin: { "arti": "./dist/index.js" }`) with typed REST v1 HTTP client, config store (`~/.config/arti/config.json` with `0600`), env var precedence (`ARTI_API_URL`, `ARTI_API_KEY`), `--json` formatter, and deterministic exit codes (`0`/`1`/`2`/`3`).
- [x] Implement auth & CRUD commands in `packages/cli/src/commands/`: `init`, `login`, `logout`, `whoami`, `config`, `create`, `push`, `pull`, `list`, `get`, `revert`, `publish`, `fork`, `delete`, `open`.
- [x] Implement `validate` and `inspect` commands (supporting `--viewport desktop|mobile`, `--save-screenshot <path>`, and structured diagnostic table / `--json` output).
- [x] Implement `arti dev` file watcher pushing debounced file changes through Phase 08 stream endpoints (`start` → `chunk` → `complete` on `SIGINT`) and printing the live preview URL.
- [x] Implement `arti mcp-config` generator for `claude-code`, `cursor`, `codex`, `claude-desktop`, and `windsurf` (supporting both Streamable HTTP and `npx @arti/mcp` stdio configs, plus `--write` safe JSON merge).
- [x] Author `skills/arti/SKILL.md`, `skills/arti/references/mcp-tools.md`, and `skills/arti/references/cli-reference.md` following the Agent Skills spec for `npx skills add`.
- [x] Write unit & integration tests for CLI commands (against an ephemeral `apps/api` test server), exit codes, `--json` schema stability, `0600` config file mode, API key redaction, and a consistency test verifying `skills/arti/SKILL.md` matches all 10 MCP tool names in `packages/shared`.

## Edge cases & acceptance criteria
- **Non-TTY CI execution:** Running `arti push --json` with `ARTI_API_URL` and `ARTI_API_KEY` in a non-interactive shell never prompts for stdin and outputs a single valid JSON document on `stdout`.
- **Compile failure exit code:** `arti validate` or `arti push` on invalid TSX prints structured line/column diagnostics and exits with code `2`.
- **Safe `mcp-config --write`:** Preserves all existing unrelated MCP server entries in the target client's JSON config file.

## Verification gates
- `pnpm --filter @arti/shared typecheck && pnpm --filter @arti/cli typecheck`
- `pnpm --filter @arti/cli build`
- `pnpm --filter @arti/cli test`
- `pnpm biome check .`
- Dry-run pack check: `pnpm --filter @arti/cli pack --dry-run && pnpm --filter @arti/mcp-stdio pack --dry-run`
- Smoke check: run `arti init`, `arti validate --json`, `arti create --json`, `arti publish --json`, and `arti mcp-config --client claude-code` against a local `arti` server.
