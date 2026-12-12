# `arti:freeform`

Create, update, validate, visually inspect, and publish interactive freeform artifacts via Arti — including React 19/TSX apps, dashboards, Mermaid diagrams, Vega-Lite charts, slide decks, SVG, HTML, and Markdown/MDX.

## Included

- **Skill:** `arti` (`skills/arti`) — end-to-end authoring workflow using Arti MCP tools, `@arti/cli`, or `curl`.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`).

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (otherwise it defaults to `http://localhost:4002/mcp`). For Antigravity (`mcp_config.json`), update `url` directly if using a remote server.
