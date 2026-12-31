# arti

**arti** is an open-source, self-hostable-first, agent-agnostic interactive artifact platform ("Claude Artifacts" for any AI agent).

Any coding or general-purpose agent — Claude Code, Cursor, Codex, Antigravity, Windsurf, OpenCode, LangGraph/CrewAI, or shell-only agents — can create, update, validate, visually inspect, version, and share interactive artifacts via **MCP** (Streamable HTTP + `stdio`), **MCP Apps** (`ui://arti/viewer`), **CLI** (`@arti/cli`), or **REST API**. Humans view, edit, diff, export, and share those artifacts in a fast Web Studio, with all untrusted code executing exclusively on a dedicated, sandboxed preview origin.

## Highlights

- **11 Canonical Artifact Types:** React 19/TSX (with Tailwind v4, pre-bundled `@/components/ui/*` shadcn primitives, `lucide-react`, `recharts`, `framer-motion`, `d3`), HTML, SVG, Mermaid, Markdown, MDX, Code, CSV, JSON, Vega-Lite, and Slide Decks.
- **Strict Preview-Origin Isolation:** Untrusted artifact code never executes on the Studio (`apps/web`) or API (`apps/api`) origin. `apps/preview` enforces per-type CSP with cryptographic nonces, sandboxed iframes, and 5-minute signed preview capability tokens.
- **Immutable Content-Addressed Versioning:** Every update appends an immutable version (`v1`, `v2`, ...) backed by SHA-256 deduplicated blobs (Local FS or S3/R2), with side-by-side diffs and non-destructive rollback.
- **Closed-Loop Agent Verification:** `apps/inspector` renders artifacts in an isolated, SSRF-hardened headless Chromium context and returns console errors, uncaught exceptions, DOM layout bounds, and PNG screenshots directly to calling agents.
- **Zero-Config Local Dev, Cloud-Ready Architecture:** `pnpm dev` boots the full 5-service stack with `AUTH_MODE=local`, embedded PGlite, and Local FS storage — zero Docker or external services required. Scaling to `AUTH_MODE=multi-user`, PostgreSQL 16+, S3/R2, and wildcard TLS requires configuration only.

## Architecture

```mermaid
flowchart LR
  subgraph Agents["AI Agents & Clients"]
    MCPHTTP["MCP Host (HTTP)"]
    MCPSTDIO["npx @arti/mcp (stdio)"]
    CLI["npx @arti/cli / curl"]
    Browser["Web Browser"]
  end

  subgraph Services["Arti Services"]
    Web["apps/web :5173\nStudio & Share Viewer"]
    API["apps/api :4000\nREST, Auth, SSE, OAuth 2.1"]
    Preview["apps/preview :4001\nIsolated Sandbox & Renderers"]
    MCP["apps/mcp :4002\nStreamable HTTP + ui://"]
    Inspector["apps/inspector :4003\nPlaywright SSRF-Hardened"]
  end

  subgraph Data["Storage & State"]
    DB[("PGlite (local)\nor PostgreSQL 16+")]
    Blobs[("Local FS (local)\nor S3 / R2 / MinIO")]
  end

  Browser --> Web
  Browser -. "sandboxed iframe" .-> Preview
  Web --> API
  MCPHTTP --> MCP
  MCPSTDIO --> API
  MCP --> API
  CLI --> API
  API --> DB
  API --> Blobs
  Preview -. "5-min capability token" .-> API
  API -. "signed preview URL" .-> Inspector
  Inspector -. "strict allowlist" .-> Preview
```

## Quickstart (`pnpm install && pnpm dev`)

**Prerequisites:** Node.js `>= 22.0.0` and `pnpm` (`>= 10` / `corepack enable`). **Zero Docker or external databases required.**

```bash
git clone <your-arti-repo-url> arti
cd arti
pnpm install
pnpm dev
```

Running `pnpm dev` from the monorepo root starts all **5 services** simultaneously via Turborepo with `AUTH_MODE=local`, embedded **PGlite** (`pglite://./data/pgdata`), and **Local FS** blob storage (`./data/blobs`):

| Service | Default URL | Responsibility |
|---|---|---|
| `apps/web` | `http://localhost:5173` | Web Studio (`/a/:id`), Dashboard, and Share Viewer (`/s/:slug`) |
| `apps/api` | `http://localhost:4000` | REST API (`/v1/*`), SSE streaming, auth, OAuth 2.1, OpenAPI docs |
| `apps/preview` | `http://localhost:4001` | Dedicated isolated preview origin & artifact renderers |
| `apps/mcp` | `http://localhost:4002` | Streamable HTTP MCP server (`/mcp`) & MCP Apps (`ui://arti/viewer`) |
| `apps/inspector` | `http://localhost:4003` | Headless Playwright inspection, OG thumbnails, and PDF export |

Open **http://localhost:5173** in your browser to launch the Studio.

> [!TIP]
> Want to run Arti in a single container instead of from source? See the [Single-Container Docker Quickstart](docs/self-hosting.md#single-container-docker-quickstart) in `docs/self-hosting.md`.

## MCP Setup

Arti exposes MCP tools for artifacts (`list_runtime_capabilities`, `create_artifact`, `update_artifact`, `get_artifact`, `list_artifacts`, `revert_artifact`, `publish_artifact`, `delete_artifact`, `validate_artifact`, `inspect_artifact`, `create_artifact_asset_upload_ticket`), folders, boards, card attachments, and backups, plus `arti://runtime/capabilities` and the inline MCP Apps viewer (`ui://arti/viewer`).

### Option 1: Streamable HTTP (Recommended for remote or local HTTP hosts)

Point any Streamable HTTP MCP client at `http://localhost:4002/mcp` (or `https://arti.example.com/mcp` in production):

```json
{
  "mcpServers": {
    "arti": {
      "type": "http",
      "url": "http://localhost:4002/mcp"
    }
  }
}
```

In `AUTH_MODE=multi-user`, remote MCP clients authenticate via **OAuth 2.1** (auto-discovered through `/.well-known/oauth-protected-resource`) or a scoped Bearer API key (`Authorization: Bearer arti_live_...`).

### Option 2: Stdio Proxy (`npx @arti/mcp`)

For MCP hosts that launch local `stdio` servers (Claude Desktop, Cursor, Windsurf, Claude Code, Codex):

```json
{
  "mcpServers": {
    "arti": {
      "command": "npx",
      "args": ["-y", "@arti/mcp", "--url", "http://localhost:4000"],
      "env": {
        "ARTI_API_KEY": ""
      }
    }
  }
}
```

`npx @arti/mcp` accepts `--url` (`ARTI_API_URL`, default `http://localhost:4000`), `--web-url` (`ARTI_WEB_URL`, default `http://localhost:5173`), and `--api-key` (`ARTI_API_KEY`, optional in `AUTH_MODE=local`).

You can also auto-generate and merge the right config for your client with `@arti/cli`:

```bash
npx @arti/cli mcp-config --client claude-code --write
# Supported clients: claude-code | cursor | codex | claude-desktop | windsurf
```

## `@arti/cli` Usage

`@arti/cli` provides a scriptable, `--json`-ready interface for humans, CI pipelines, and shell-only agents with deterministic exit codes (`0` success, `1` runtime error, `2` compile/validation error, `3` auth error):

```bash
# Scaffold a local artifact project (writes arti.json + App.tsx)
npx @arti/cli init my-dashboard --type application/vnd.arti.react --title "Sales Overview"

# Create directly from stdin with machine-readable JSON output
cat App.tsx | npx @arti/cli create - \
  --title "Sales Overview" \
  --type application/vnd.arti.react \
  --json

# Dry-run compile/schema validation without creating a version
npx @arti/cli validate App.tsx --type application/vnd.arti.react --json

# Push updates as a new immutable version, or watch & stream live via SSE
npx @arti/cli push --message "Add quarterly filter"
npx @arti/cli dev

# Upload images to assets/ in the artifact (PNG, JPEG, GIF, WebP, AVIF)
npx @arti/cli upload <artifact-id> hero.avif logo.png

# Run headless Chromium verification and save a screenshot
npx @arti/cli inspect <artifact-id> --viewport desktop --save-screenshot ./preview.png --json

# Publish as unlisted or public
npx @arti/cli publish <artifact-id> --visibility unlisted --json
```

See [skills/arti/references/cli-reference.md](skills/arti/references/cli-reference.md) for the complete command reference.

## Agent Skill Installation (`npx skills add`)

Arti ships a cross-agent `SKILL.md` package under [`skills/arti/`](skills/arti/SKILL.md) (following the `agentskills.io` specification) that teaches any AI agent the canonical MCP tools, 11 MIME types, pre-bundled `@/components/ui/*` runtime, closed-loop `validate_artifact` → `inspect_artifact` workflow, and `@arti/cli` / `curl` fallbacks.

Install it into your agent environment with:

```bash
npx skills add <owner>/arti --skill arti
```

Or point your agent directly at the local directory `skills/arti/SKILL.md` in this repository.

## Development Commands

```bash
pnpm dev              # Boot all 5 services (web, api, preview, mcp, inspector)
pnpm build            # Build all packages and apps
pnpm typecheck        # Type-check entire monorepo
pnpm test             # Run Vitest unit & integration test suites
pnpm lint             # Run Biome lint & format checks
pnpm check:boundaries # Enforce monorepo package import boundaries
```

## Documentation & Specifications

- **Deployment & Operations**
  - [Self-Hosting Guide](docs/self-hosting.md) — Local dev, single-container Docker, production Docker Compose + Caddy wildcard TLS, environment variables, and backup/restore runbook.
  - [Cloud-Readiness & Scaling Guide](docs/deployment-cloud.md) — Stateless horizontal scaling, managed PostgreSQL + RLS, S3/R2 storage, Redis Pub/Sub `StreamBroker` & `RateLimitStore` hooks, wildcard `*.arti-usercontent.com` TLS, and observability.
  - [Security Model](docs/security-model.md) — Preview-origin isolation, per-type CSP & nonces, 5-minute capability tokens, dual-mode auth, Argon2id, OAuth 2.1 (PKCE S256, CIMD/DCR), Playwright SSRF blocking, and secret-free telemetry.
- **Architecture & Specifications**
  - [Product Specification (`001-arti-mvp`)](specs/001-arti-mvp/spec.md)
  - [Security Specification](specs/001-arti-mvp/security.md)
  - [Architecture Decision Records (`docs/adr/`)](docs/adr/0001-monorepo-and-package-boundaries.md)
  - [Agent Skill Package (`skills/arti/SKILL.md`)](skills/arti/SKILL.md)
