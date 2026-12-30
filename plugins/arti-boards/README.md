# `arti:boards`

Coordinate human + agent Kanban delivery boards in Arti (`/b/:boardId`) with atomic card claiming, lease heartbeats, structured `needs_input` questions, `arti:specs` phase synchronization, and deliverable-linked review handover.

## Included

- **Rules:** `rules/AGENTS.md` — board worker etiquette (atomic claiming, lease heartbeats, structured `request_input`, and verified `submit_for_review`).
- **Skills:**
  - `board-worker` (`skills/board-worker`) — step-by-step guide for working an Arti Board manually or via `/loop`.
  - `board-autopilot` (`skills/board-autopilot`) — recurring 5-minute watch loop that interviews the user for scope & git/push/PR/deploy autonomy policies and dispatches isolated subagents to handle `ready` cards.
- **MCP Server:** `arti` Streamable HTTP endpoint (`$ARTI_MCP_URL`, defaulting to `http://localhost:4002/mcp`), exposing `list_boards`, `create_board`, `get_board`, `create_card`, `update_card`, `claim_card`, `request_input`, `submit_for_review`, and `sync_board_from_spec`.

## Configuration

Set `ARTI_MCP_URL` in your environment if your Arti MCP server is hosted at a custom URL (defaults to `http://localhost:4002/mcp`).
