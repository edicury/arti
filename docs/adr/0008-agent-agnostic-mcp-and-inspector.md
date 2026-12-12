# ADR-0008: Agent-Agnostic MCP Architecture and Isolated Headless Inspector

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` must work seamlessly across every major AI coding agent and shell environment — remote MCP HTTP hosts (Claude, Cursor, Codex, Antigravity, Windsurf, OpenCode), local stdio MCP clients, shell-only agents, and direct HTTP SDKs — while giving agents a reliable, self-correcting visual verification loop (`inspect_artifact`) without exposing host infrastructure or database credentials to untrusted Chromium execution.

## Decision

1. **API-First Parity Across All Agent Surfaces:**
   - `apps/api` (`/v1/*` REST + SSE) is the sole source of truth for domain state, validation, auth, and versioning.
   - **`apps/mcp` (Stateless Streamable HTTP `/mcp`):** Implements MCP protocol framing, tool/resource definitions, and the **MCP Apps `ui://arti/viewer` (SEP-1865)** inline viewer resource, delegating all state mutations to `apps/api`. Statelessness removes session-affinity requirements and allows optional single-process mounting inside `apps/api` for lightweight self-hosting.
   - **`packages/mcp-stdio` (`npx @arti/mcp`):** Thin stdio bridge proxying to local or remote `apps/api` / `/mcp` endpoints.
   - **`packages/cli` (`npx @arti/cli`) & `skills/arti`:** Standalone CLI supporting `--json` and `stdin` piping for shell-only agents, paired with an `agentskills.io`-compliant `SKILL.md` bundle.
2. **Isolated Headless Inspector (`apps/inspector`):**
   - Runs as a dedicated Playwright (Chromium) worker in a separate unprivileged non-root process/container with a read-only root filesystem (except `/tmp`) and dropped Linux capabilities.
   - Holds **no database credentials** and **no user API keys**; receives only a short-lived signed preview URL from `apps/api` (ADR-0004).
   - Executes every `inspect_artifact`, `og:image` (`1200×630`), PNG, and PDF job in an ephemeral `BrowserContext` destroyed immediately after completion.
3. **SSRF Egress Guard & Resource Budgets:**
   - Playwright route interception + DNS resolution checks block all private/reserved IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`), permitting only the configured `PREVIEW_INTERNAL_ORIGIN` (and optional `esm.sh` mirror allowlist).
   - Strict budgets: `10s` navigation timeout, `20s` total job timeout, bounded concurrency queue (`2–4` workers default), and per-context memory watchdog.
4. **Structured `inspect_artifact` Contract:** Returns `{ ok, compileErrors, console, pageErrors, dom, screenshot, timingMs }`, where `ok === true` requires zero compile errors, zero uncaught exceptions, zero `console.error`, and non-empty rendered DOM.

## Consequences

- **Positive:** Any agent (MCP HTTP, MCP stdio, CLI, or curl) gets identical capabilities and error contracts; multimodal agents can visually verify and auto-repair broken artifacts; Chromium compromises cannot pivot to internal networks or the database.
- **Negative:** Running an isolated Playwright worker adds container memory overhead and requires queueing/rate-limiting under concurrent inspection load.

## Invariants

1. `apps/mcp`, `packages/mcp-stdio`, and `packages/cli` never bypass `apps/api` or access `packages/db` directly.
2. `apps/mcp` holds no in-memory session state required across HTTP requests.
3. `apps/inspector` holds zero DB credentials or user API keys, runs every job in a fresh ephemeral `BrowserContext`, and blocks all private/metadata IP egress except `PREVIEW_INTERNAL_ORIGIN`.
4. Every inspection job enforces hard navigation (`10s`), total (`20s`), and concurrency budgets.
