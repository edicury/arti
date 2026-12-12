# `arti:reviews`

Turn any GitHub pull request or local branch diff into a risk-ranked interactive Arti review walkthrough — and cross-check external reviewer feedback (**CodeRabbit**, **Bugbot**, GitHub PR review comments, or pasted notes) against the real diff before surfacing checkable watch-outs.

## Included

- **Rules:** `rules/AGENTS.md` — concise PR review standards (`P0–P5` risk ordering, zero-narration rule, AI watch-out verification, and external reviewer cross-checking).
- **Skill:** `pr-review-artifact` (`skills/pr-review-artifact`) — fetches diffs + optional PR comments, runs 3-pass critical-path analysis, and builds an interactive React 19 review workbench in Arti.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`).

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (defaults to `http://localhost:4002/mcp`).
