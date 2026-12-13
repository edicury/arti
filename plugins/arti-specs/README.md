# `arti:specs`

Create zero-fluff PRDs, RFCs, and Tech Specs in Arti and co-edit them collaboratively with humans via `spec/*.md` + `spec-meta.json`, `@agent` section comments, locked ADRs, and folder-linked build handover.

## Included

- **Rules:** `rules/AGENTS.md` — zero-fluff spec craft standards, surgical `.md` + `spec-meta.json` patching, `open` → `working` → `resolved` `@agent` comment workflow, and folder-linked handover.
- **Skills:**
  - `spec-artifact` (`skills/spec-artifact`) — canonical multi-file VFS (`spec-meta.json`, `spec/*.md`, `spec/index.ts`, `workbench/SpecWorkbench.tsx`, `App.tsx`) for creating and co-editing PRDs, RFCs, Tech Specs, and ADRs in Arti.
  - `spec-agent-handover` (`skills/spec-agent-handover`) — packages any Arti PRD/RFC/Tech Spec artifact into a clean, workbench-free agent handover bundle (`bundle/` + `.zip` + `SPEC_COMBINED.md` + `AGENT_SPEC_HANDOVER.md`) with build-readiness checks and linked companion artifacts.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`).

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (defaults to `http://localhost:4002/mcp`).
