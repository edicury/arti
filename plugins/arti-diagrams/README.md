# `arti:diagrams`

Create freeform interactive diagrams in Arti and co-edit them collaboratively with humans via a shared `diagram.json` contract, `@agent` sticky notes, smart auto-layout, and one-click SVG/PNG/Mermaid export.

## Included

- **Rules:** `rules/AGENTS.md` — diagram craft standards, the strict never-clobber-human-layout invariant, and the `@agent` sticky note resolution workflow.
- **Skill:** `diagram-artifact` (`skills/diagram-artifact`) — canonical 3-file VFS (`diagram.json`, `canvas/DiagramCanvas.tsx`, `App.tsx`) for creating and co-editing architecture, flowchart, sequence, ERD, mindmap, and freeform diagrams in Arti.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`).

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (defaults to `http://localhost:4002/mcp`).
