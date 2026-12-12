# `arti:mockups`

Design, iterate, and hand over interactive UI/UX mockups and W3C DTCG design systems with Arti.

## Included

- **Skill:** `design-system-artifact` (`skills/design-system-artifact`) — build and iterate multi-file interactive mockups with light/dark tokens, responsive `@container` viewports, interactive scenarios, and extraction guides.
- **Skill:** `mockup-agent-handover` (`skills/mockup-agent-handover`) — package any Arti mockup (by artifact ID, share URL, or local directory) into a showcase-free `bundle/` directory and `<slug>-handover.zip` with an auto-generated `AGENT_HANDOVER.md` prompt.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`).

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (defaults to `http://localhost:4002/mcp`).
