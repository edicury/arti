---
name: board-worker
description: Claim, execute, heartbeat, request human input on, and submit cards for review on an Arti Board — either manually or on a recurring /loop cadence. Use whenever working tasks from an Arti Board, syncing cards from an arti:specs artifact, or coordinating multi-agent board execution.
---

# Arti Board Worker

Use this skill to work an **Arti Board** (`/b/:boardId`) reliably — either interactively or unattended via `/loop`.

## 1. Discover Boards & Workflow Policy

- Call `list_boards({ folderId? })` to find the target board, per-lane counts, `needsInputCount`, and Studio URL (`/b/:boardId`).
- Call `get_board({ boardId, includeDescriptions: false })` to inspect `board.workflow`:
  - **Lanes & roles:** Boards can define custom lanes beyond the default 6 columns (e.g., `ready_to_merge`, `deploying`, `done` / `Deployed`). Use each lane's `role` (`backlog`, `queue`, `active`, `input_required`, `review`, `merge_ready`, `deployment`, `terminal`) and `claimable` flag rather than assuming fixed column names.
  - **Transitions:** Check `workflow.transitions` for `actorPolicy` (`human_only`, `agent_autonomous`, `both`), `requiresApproval`, `requiredChecks`, and `operationalAction` (`none`, `merge`, `deploy`).
  - **Operational policy:** Check `workflow.operationalPolicy.merge` and `workflow.operationalPolicy.deploy` (`mode`, `requireHumanApproval`, `requireCiGreen`, `requireReviewApproval`, `requireApprovedCommitMatch`, `requireDeploymentEvidence`, `allowedEnvironments`, `respectTaskLevelRestrictions`) before performing or proposing any merge or deploy.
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
3. **Read card context, transitions, approvals & linked artifacts:**
   - Call `get_card({ boardId, cardId })` and inspect `card.description`, `card.tags`, `card.revision`, `card.workflowEvidence`, `card.inputRequest` (including any human `answer`), `card.linkedArtifactIds` (fetch specs/diagrams/mockups with `get_artifact`), `card.externalLinks`, `approvals` (active vs. stale), and `availableTransitions` (`canActAsAgent`, `agentBlockedReasons`, `approvalStatus`, `requiredChecks`, `operationalAction`).
   - Honor any task-level restrictions in the card description or tags (e.g., design-only cards, "do not merge", or "staging only") — task-level restrictions always override permissive board defaults.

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

## 5. Submitting for Review & Recording Workflow Evidence

Before submitting or transitioning a card across gated lanes, verify your changes (build, typecheck, tests, lint) and gather companion deliverables and real `workflowEvidence`:

- Create or link relevant Arti artifacts (e.g., an `arti:reviews` PR walkthrough, updated `arti:specs` phase, mockup, or diagram).
- Call `submit_for_review` with real `workflowEvidence` when available (`commitSha`, `ciStatus`, `ciUrl`, `reviewStatus`, `prUrl`):

```json
submit_for_review({
  "boardId": "brd_...",
  "cardId": "crd_...",
  "summary": "Concise summary of what shipped and verification results.",
  "linkedArtifactIds": ["art_..."],
  "externalLinks": [{ "label": "PR #123", "url": "https://github.com/org/repo/pull/123" }],
  "workflowEvidence": {
    "commitSha": "abc1234",
    "ciStatus": "passed",
    "reviewStatus": "pending",
    "prUrl": "https://github.com/org/repo/pull/123"
  },
  "actorName": "<agentName>"
})
```

- When moving across custom workflow lanes (e.g., `ready_to_merge` → `deploying` → `done`), first check `availableTransitions` from `get_card` to verify `canActAsAgent === true`, active (non-stale) `approvals`, and required checks.
- Pass updated `workflowEvidence` (such as `commitSha`, `ciStatus`, `reviewStatus`, `deploymentUrl`, `deploymentEnvironment`, `deploymentSha`) to `update_card` when required by transition gates.
- If a transition is denied (`human_only`, missing/stale approval, or unmet checks), inspect the returned error's blocked reasons and `availableTransitions`, satisfy any missing evidence, or call `request_input` with `kind: "approval"` instead of retrying blindly.

## 6. Guardrails

- Never fabricate test results, commit SHAs, CI/review statuses, deployment URLs, PR URLs, or artifact IDs in `workflowEvidence` or summaries.
- A lane move alone does **not** prove a real merge or deploy succeeded — only transition a `merge` or `deploy` operational lane after the real operation has actually succeeded and is authorized by both `board.workflow.operationalPolicy` and any task-level restrictions.
- Task-level restrictions (e.g., design-only cards or explicit "do not merge/deploy" notes) remain mandatory even on `agent_autonomous` boards.
- Never claim a card already actively leased by another agent.
- Never bypass `human_only` or approval-gated transitions; wait for human approval or use `request_input`.
