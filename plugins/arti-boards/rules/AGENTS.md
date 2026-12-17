# Arti Board Worker Standards (`arti:boards`)

Apply these rules whenever coordinating work on an Arti Board (`/b/:boardId`).

1. **Claim atomically:** Call `claim_card({ boardId, agentName })` (omitting `cardId`) to claim the highest-priority `ready` card without racing sibling agents.
2. **Check human answers first:** Always inspect `card.inputRequest.answer` via `get_board` or `claim_card` before asking follow-up questions.
3. **Renew leases on long work:** Send periodic heartbeats via `update_card({ boardId, cardId, heartbeat: true, agentName, progressNote })` and release cleanly (`release: true`) if abandoning a card.
4. **Ask, don't guess:** Use `request_input` with concise `choice` or `approval` options when blocked on a product or design decision.
5. **Attach deliverables before review:** Call `submit_for_review` with a verified summary, companion Arti artifact IDs (`linkedArtifactIds`), and PR/commit links (`externalLinks`). Never move a card straight to `done` without human approval.
