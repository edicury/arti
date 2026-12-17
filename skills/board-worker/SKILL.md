---
name: board-worker
description: Claim, execute, heartbeat, request human input on, and submit cards for review on an Arti Board — either manually or on a recurring /loop cadence. Use whenever working tasks from an Arti Board, syncing cards from an arti:specs artifact, or coordinating multi-agent board execution.
---

# Arti Board Worker

Use this skill to work an **Arti Board** (`/b/:boardId`) reliably — either interactively or unattended via `/loop`.

## 1. Discover & Sync Boards

- Call `list_boards({ folderId? })` to find the target board, column counts, `needsInputCount`, and Studio URL (`/b/:boardId`).
- If the board is backed by an `arti:specs` artifact, call `sync_board_from_spec({ boardId, specArtifactId? })` to idempotently seed or refresh phase cards from `spec-meta.json`.

## 2. Work Loop Cadence (Manual or `/loop`)

On each iteration (e.g., `/loop 2m` or manual run):

1. **Inspect active or answered work first:**
   - Call `get_board({ boardId, claimedBy: "<agentName>" })` to check cards already claimed by you.
   - Inspect `card.inputRequest?.answer` on claimed or `ready` cards — when a human answers a `needs_input` question, the answer is stored in `inputRequest.answer` and the card is requeued so you can immediately resume without asking again.
2. **Atomically claim the next ready card:**
   - If you have no active `in_progress` card, call `claim_card({ boardId, agentName: "<agentName>", leaseSeconds: 900 })` **omitting `cardId`** to atomically claim the highest-priority `ready` card (`POST /v1/boards/:boardId/cards/claim-next`).
   - Only pass `cardId` when targeting a specific card.
   - If `claimed === false` (no ready cards), stop cleanly until the next tick.
3. **Read card context & linked artifacts:**
   - Read `card.description`, `card.tags`, `card.inputRequest` (including any human `answer`), `card.linkedArtifactIds` (fetch specs/diagrams/mockups with `get_artifact`), and `card.externalLinks`.

## 3. Heartbeats & Progress Updates

During long-running tasks, renew your lease before it expires so another worker does not steal the card:

```json
update_card({
  "boardId": "brd_...",
  "cardId": "crd_...",
  "heartbeat": true,
  "agentName": "<agentName>",
  "leaseSeconds": 900,
  "progressNote": "Implemented API routes; running integration tests"
})
```

- Keep `progressNote` short (1 line, concrete milestone).
- If you must abort or hand off a card without finishing, release it cleanly:
  `update_card({ boardId, cardId, release: true, agentName: "<agentName>", progressNote: "Reason for release" })`.

## 4. Requesting Human Input (`needs_input`)

When blocked on a product, design, or architecture decision — **ask instead of guessing**:

- Call `request_input({ boardId, cardId, question, kind, options?, actorName: "<agentName>" })`.
- Prefer structured `kind: "choice"` (2–4 concise options) or `kind: "approval"` over freeform `kind: "text"` whenever possible so the human can unblock you in one click.
- After calling `request_input`, stop working on that card; on a subsequent `/loop` tick, `get_board` / `claim_card` will surface `inputRequest.answer`.

## 5. Submitting for Review (`in_review`)

Before submitting, verify your changes (build, typecheck, tests, lint) and gather companion deliverables:

- Create or link relevant Arti artifacts (e.g., an `arti:reviews` PR walkthrough, updated `arti:specs` phase, mockup, or diagram).
- Call `submit_for_review`:

```json
submit_for_review({
  "boardId": "brd_...",
  "cardId": "crd_...",
  "summary": "Concise summary of what shipped and verification results.",
  "linkedArtifactIds": ["art_..."],
  "externalLinks": [{ "label": "PR #123", "url": "https://github.com/org/repo/pull/123" }],
  "actorName": "<agentName>"
})
```

## 6. Guardrails

- Never fabricate test results, PR URLs, or artifact IDs.
- Never claim a card already actively leased by another agent.
- Never move a card directly to `done` unless explicitly instructed — humans approve `in_review` → `done`.
