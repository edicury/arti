# `@arti/cli` (`arti`) Command Reference

Scriptable, machine-readable CLI for humans, CI pipelines, and shell-native coding agents. Invoke as `arti` (if installed globally) or `npx @arti/cli`.

---

## Global Flags & Configuration Precedence

Precedence (highest to lowest): **CLI flags** > **Environment variables** > **`~/.config/arti/config.json` (`0600`)** > **Defaults**.

| Flag | Env Var | Default | Description |
|---|---|---|---|
| `--url <url>` | `ARTI_API_URL` | `http://localhost:4000` | Base URL of the Arti API server |
| `--api-key <key>` | `ARTI_API_KEY` | *(none)* | Bearer API key (not needed in `AUTH_MODE=local` unless configured) |
| `--json` | `ARTI_JSON=1` | `false` | Emit strict machine-readable JSON to `stdout`; logs go to `stderr` |
| `--quiet` | — | `false` | Minimal output (ID or URL only) |
| `--verbose` | — | `false` | Verbose request/diagnostic logging (API keys always redacted) |

In non-TTY / CI shells, `ARTI_API_URL` and `ARTI_API_KEY` work with zero interactive prompts.

---

## Project Manifest (`arti.json`)

Created by `arti init` and read automatically by `push`, `dev`, `validate`, `inspect`, and `publish`:

```json
{
  "artifactId": "01JEX9K2M4N6P8Q0R2S4T6V8W0",
  "title": "Revenue Dashboard",
  "type": "application/vnd.arti.react",
  "entry": "App.tsx",
  "visibility": "private",
  "tags": ["finance", "dashboard"]
}
```

---

## Commands

| Command | Key Arguments & Flags | Purpose |
|---|---|---|
| `arti init` | `[dir]`, `--type <mime>`, `--title <str>`, `--json` | Scaffold `arti.json` and a starter file (`App.tsx`, `index.html`, etc.) |
| `arti login` | `--url <url>`, `--api-key <key>` | Authenticate and save credentials to `~/.config/arti/config.json` (`0600`) |
| `arti whoami` | `--json` | Show active API URL, auth mode, principal, and redacted key status |
| `arti create <file\|->` | `--title <str>`, `--type <mime>`, `--entry <path>`, `--tag <t>`, `--json` | Create a new artifact (`v1`) from a file, directory, or stdin (`-`) |
| `arti push` | `[file]`, `--id <artifactId>`, `--message <m>`, `--base-version <n>`, `--json` | Push local changes as a new immutable version |
| `arti upload <id> <file...>` | `--dir <vfsDir>` (default `assets`), `--path <vfsPath>` (one file), `--message <m>`, `--json` | Upload PNG, JPEG, GIF, WebP, or AVIF images as one new version |
| `arti pull <id> [dir]` | `--version <n>`, `--json` | Pull artifact files and write/update `arti.json` locally |
| `arti dev` | `[dir]`, `--id <artifactId>`, `--json` | Watch local files, stream debounced live updates via SSE, and commit on `SIGINT` |
| `arti validate [file\|-]` | `--type <mime>`, `--entry <path>`, `--json` | Run dry-run compile/schema validation without persisting |
| `arti inspect [id]` | `--version <n>`, `--viewport desktop\|mobile\|WxH`, `--save-screenshot <path>`, `--json` | Run headless Chromium inspection, print diagnostics, optionally save PNG |
| `arti publish [id]` | `--visibility public\|unlisted\|private`, `--slug <s>`, `--version <n>`, `--json` | Publish or update visibility and return share/embed URLs |
| `arti fork <id>` | `--title <str>`, `--version <n>`, `--json` | Fork a readable artifact into a new owned artifact |
| `arti revert <id> <version>` | `--message <m>`, `--json` | Restore a prior immutable version as the new head version |
| `arti list` | `--type <mime>`, `--visibility <v>`, `--tag <t>`, `--query <q>`, `--limit <n>`, `--json` | List workspace artifacts |
| `arti get <id>` | `--version <n>`, `--json` | Fetch artifact metadata, version details, and files |
| `arti delete <id>` | `--yes`, `--json` | Soft-delete an artifact (`--yes` required in non-interactive shells) |
| `arti mcp-config` | `--client claude-code\|cursor\|codex\|claude-desktop\|windsurf`, `--transport http\|stdio`, `--write` | Print or safely merge Arti MCP config into the target client's JSON file |

`create`, `push`, and `dev` send text only. They skip images found in the project directory and print the matching `arti upload` command on `stderr`. Images already uploaded stay in the artifact. `pull` writes images as raw bytes.

---

## `--json` Output & Stdin Piping

When `--json` is passed, `stdout` contains a single valid JSON document with zero ANSI codes or spinners:

```bash
# Create from stdin (use `-` as file argument)
cat App.tsx | arti create - --title "Sales Overview" --type application/vnd.arti.react --json

# Dry-run validate from stdin
cat App.tsx | arti validate - --type application/vnd.arti.react --json

# Inspect and save screenshot for visual verification
arti inspect 01JEX9K2M4N6P8Q0R2S4T6V8W0 --viewport desktop --save-screenshot ./preview.png --json

# Publish as unlisted with custom slug
arti publish 01JEX9K2M4N6P8Q0R2S4T6V8W0 --visibility unlisted --slug q4-sales --json

# Generate MCP config for Cursor or Claude Code
arti mcp-config --client claude-code --write
```

---

## Deterministic Exit Codes

| Exit Code | Meaning |
|---|---|
| `0` | Success |
| `1` | Runtime, network, or unexpected server error |
| `2` | Compile, validation, or input/usage error (e.g., invalid TSX in `validate` or `push`) |
| `3` | Authentication or authorization error (`401` / `403`) |
