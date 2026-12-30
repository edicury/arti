---
name: board-autopilot
description: >-
  Run a recurring 5-minute watch loop over Arti Boards to discover ready-to-develop
  cards (across all boards or filtered by folder/workspace, board, or topic/tag),
  interview the user up front for git/push/PR/deploy autonomy policies and dispatch
  mode (in-session subagents or new Herdr sessions that use subagents), and dispatch
  isolated workers to claim, implement, verify, and submit cards for review. Use
  when the user wants an autonomous background dev loop watching Arti boards,
  continuous task pickup and worker dispatch, or hands-off board execution.
license: MIT
compatibility: >-
  Works with Arti MCP board tools (list_folders, list_boards, get_board, get_card,
  get_card_attachment, claim_card, update_card, request_input, submit_for_review,
  get_artifact), a recurring scheduler (native cron/schedule tool or /loop),
  subagent dispatch/messaging, and optionally Herdr CLI (when HERDR_ENV=1).
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Arti Board Autopilot

Run a recurring watch loop (default: **every 5 minutes**) that monitors Arti Boards for `ready` tasks, establishes explicit autonomy rules with the user up front, and dispatches isolated subagents to execute each card end-to-end.

## 1. Pre-Flight Discovery

Before interviewing the user, silently inspect the active Arti workspace so your questions show real options instead of placeholders:

1. Call `list_folders()` to list available workspace folders/projects.
2. Call `list_boards()` to list boards, their `folderId`, dynamic per-lane counts (`cardCounts`), `needsInputCount`, `workflow` preset/lanes, and Studio URLs (`/b/:boardId`).
3. Check whether `HERDR_ENV=1` is set in the environment so you know whether **Herdr session dispatch** is available alongside in-session subagents.

## 2. Onboarding Interview (Run Once Before Starting the Loop)

Interview the user to lock in scope and autonomy permissions. **Skip any question the user already answered in their prompt.**

- **Prefer the interactive `ask_question` tool** when available, keeping it compact (**at most 3 short questions**, 2–4 concise options each, with a `(Recommended)` option first) so the interactive picker stays fast and uncluttered:
  1. **Scope:** Real folders/boards discovered in Step 1 (with `All boards in workspace` first). Mention optional topic/tag filtering only if the user selects `Other`.
  2. **Git & Delivery Autonomy (`is_multi_select: true`):** `Branch + auto-commit (Recommended)`, `Auto-push branch`, `Open Pull Request (draft or ready)`, `Auto-deploy / merge`.
  3. **Dispatch Mode & Cadence:** `In-session subagents · every 5m, max 2 (Recommended)`, `New Herdr sessions (with subagents) · every 5m, max 2` *(include when `HERDR_ENV=1` or user mentions Herdr)*, `In-session subagents · every 5m, max 1`.
- Auto-detect the target repo (current workspace) and verification commands (typecheck/lint/test/build) by default; only ask for a repo mapping if watching multiple distinct projects.
- Fall back to a single compact plain-text numbered message only if `ask_question` is unavailable.

### Required Decisions

1. **Watch Scope**
   - **Workspace / Folder:** All folders *(default)* or specific folder(s) from `list_folders()`.
   - **Board(s):** All boards in scope *(default)* or specific board(s) from `list_boards()`.
   - **Topic / Tag / Priority Filter:** All ready tasks *(default)*, or restrict by card `tags`, title keyword, or minimum priority (`p0`–`p3`).
   - **Target Repo(s):** Local repository path(s) where subagents should develop (default: current workspace; if watching multiple projects, map folder/board/tag → repo path).
2. **Git & Delivery Autonomy** *(ask explicitly — never assume write/push/deploy authority)*
   - **Branching:** Create a dedicated branch/worktree per card (`arti/<card-slug>`)? *(Recommended: Yes)*
   - **Auto-commit:** Commit verified changes locally? *(Yes / Ask first / No)*
   - **Auto-push:** Push the card branch to remote? *(Yes / Ask first / No)*
   - **Pull Request:** Automatically open a PR (regular or draft) and attach its URL to `submit_for_review`? *(Yes / Draft PR / No)*
   - **Auto-deploy / Auto-merge:** Run a deploy command or merge automatically? *(Default: **No** — only enable if the user explicitly opts in and specifies the exact command/environment)*
3. **Dispatch Mode, Cadence & Concurrency**
   - **Worker Backend:**
     - **In-session subagents** *(default)* — lightweight background workers via `invoke_subagent`.
     - **New Herdr sessions (each using subagents)** *(requires `HERDR_ENV=1`)* — spawns a dedicated Herdr worktree or tab + live interactive agent session (`herdr agent start <name> --kind <kind> --pane <pane_id>`), so you can watch/intervene directly in Herdr and each session can delegate parallel research/coding/verification to its own subagents. Default `--kind` to the coordinator's CLI (e.g., `agy`) unless the user chooses another kind from `herdr agent`.
   - **Poll Interval:** Default `5m` (adjustable).
   - **Max Concurrent Workers:** Default `2` when using isolated branches/worktrees, or `1` when sharing a single working tree.
4. **Verification & Deliverables**
   - **Checks before review:** Auto-detect and run repo checks (typecheck, lint, unit tests, build), or use user-specified commands.
   - **Review artifacts:** Optionally generate a companion `arti:reviews` walkthrough artifact alongside the PR/summary.

### Confirm Policy Summary

Once answered, echo a compact **Autopilot Policy** block (scope, repo mapping, autonomy flags, cadence, max concurrency, verification commands) before arming the loop. Every dispatched subagent inherits this exact policy.

## 3. Arm the 5-Minute Watch Loop

Arm **one** recurring trigger at the agreed cadence (default `5m`), then **run the first sweep immediately** so the user sees immediate progress without waiting for the first tick:

- **Native scheduler (preferred):** Call the built-in `schedule` tool with `CronExpression: "*/5 * * * *"`, `IsDaemon: true`, and a concise `Prompt` referencing the active Autopilot Policy. Never use a shell `sleep` loop when a native scheduler exists, and end your turn cleanly after the first sweep so the session waits reactively.
- **Fallback (`/loop`):** Only if no native scheduler tool exists in the host environment, use `/loop 5m` (or a monitored background shell loop with a unique sentinel).
- Never start duplicate loops for the same scope. Track the schedule/task ID so you can cancel it cleanly when asked to stop.

## 4. Tick Algorithm (Runs Immediately & Every 5 Minutes)

On each tick, execute these steps in order:

### Step A — Reconcile, Read Card Content in Full & Steer Tracked Cards

Maintain a per-card snapshot of last-seen state (`updatedAt`, `column`, `revision`, `blocked`, `description`, `inputRequest`, `workflowEvidence`, `approvals`, `availableTransitions`, `linkedArtifactIds`, `attachments`, `externalLinks`, and latest `events`).

On every tick, call `get_card({ boardId, cardId })` to **read in full** every card autopilot is tracking — all **active** (e.g. `in_progress`), parked **`input_required`** (e.g. `needs_input`), **`review`**, **`merge_ready`**, and **`deployment`** cards:

1. **Detect new content or state changes:** Compare the full card payload against the last-seen snapshot. Look for edits to `description`, new `events`/comments, new `attachments` (inspect with `get_card_attachment`), newly linked `linkedArtifactIds` (inspect with `get_artifact`), new `externalLinks`, a new `inputRequest.answer`, new or invalidated `approvals`, changes in `availableTransitions`, `blocked` flags, or `column` moves.
2. **Decide & act on what appeared:**
   - **Steer active worker:** If the card is still in an active lane and new instructions, scope changes, attachments, or specs appeared, read them in full and immediately steer the running worker — via `send_message` (in-session subagent) or `herdr agent prompt <worker-name> "<update>"` without `--wait` (Herdr session) — so it adjusts course before finishing.
   - **Stop / release:** If the human moved an active card to a `backlog` or `terminal` lane, or marked `blocked: true`, stop the worker (`manage_subagents` or `herdr agent send-keys <worker-name> esc` / `ctrl+c`), avoid pushing unrequested work, and release the lease if still held.
   - **Resume to finish work:** If an `input_required` card gained a human `inputRequest.answer` or clarifying edits/attachments, or a `review` card gained review feedback / moved back to a claimable queue or active lane, read it in full to verify it has enough context to finish — then resume the existing worker (`send_message` or `herdr agent prompt <worker-name> "<update>"`) or re-claim and dispatch a fresh worker with the complete updated content.
   - **Gated operational progression (`merge_ready` / `deployment`):** Never assume every board stops at `in_review` or allows auto-merge/deploy. Inspect both `board.workflow.operationalPolicy` (from `get_board`) and `availableTransitions` / `approvals` (from `get_card`). Only allow a worker to execute a real merge or deploy when permitted by **both** the user's Autopilot Policy **and** the board's `operationalPolicy` (with active non-stale approval and green required checks), and only if no task-level restriction forbids it. Record real `workflowEvidence` (`commitSha`, `ciStatus`, `reviewStatus`, `prUrl`, `deploymentUrl`, `deploymentEnvironment`, `deploymentSha`) on `update_card` / `submit_for_review`.
   - **Ask follow-up if still unclear:** If new content is incomplete, a required transition is `human_only` / unapproved, or a card conflicts with the Autopilot Policy, call `request_input` with concise `choice`/`approval` options instead of guessing.
3. **Reconcile finished & long-running workers:**
   - For **Herdr sessions**, inspect live state with `herdr agent get <worker-name>` (`idle` / `working` / `blocked` / `done` / `unknown`) and `herdr agent read <worker-name> --source recent-unwrapped --lines 120` when settled or `blocked`.
   - For any worker that **finished**, verify the card transitioned cleanly to `in_review` or `needs_input`. If it exited/failed without updating the card, release the lease (`update_card({ boardId, cardId, release: true, agentName, progressNote: "Worker exited before completion" })`) and report the failure.
   - For any worker **still running** whose lease is older than ~10 minutes, send a coordinator heartbeat (`update_card({ boardId, cardId, heartbeat: true, agentName, leaseSeconds: 900 })`) so the lease never expires mid-task.
4. Update the stored snapshot for each inspected card.

### Step B — Discover Eligible Claimable Cards

1. Determine target boards:
   - If watching **all** or a **folder**, call `list_boards({ folderId? })` so newly created boards in scope are automatically picked up.
   - Check each board's `workflow` (from `list_boards` or `get_board`) to identify its **claimable** queue lane(s) (`lane.claimable === true`, defaulting to `workflow.defaults.queueLaneId` / `"ready"`), rather than assuming only a hardcoded `"ready"` column.
2. For each candidate board with cards in a claimable lane, call `get_board({ boardId, column: "<claimableLaneId>", includeDescriptions: false })` and read `board.workflow` (lanes, transitions, `operationalPolicy`).
3. Filter cards:
   - Exclude cards with `blocked === true` or unresolved `blockedByCardIds`.
   - Exclude cards already claimed by an active subagent.
   - Apply any configured topic/tag/priority filters.
4. Sort eligible cards:
   - **Highest priority first:** cards with a fresh human `inputRequest.answer` (resuming previously blocked work).
   - Then by card priority (`p0` → `p1` → `p2` → `p3`) and board order (`position`).

### Step C — Claim, Read in Full & Dispatch Subagents

While `activeSubagents < maxConcurrency` and eligible cards remain:

1. **Claim atomically:**
   - If unfiltered on that board and claiming the top card, call `claim_card({ boardId, agentName: "autopilot-<workerId>", leaseSeconds: 900 })` (omitting `cardId` to avoid racing sibling workers).
   - If targeting a filtered or resumed card, pass its explicit `cardId`.
   - If `claimed === false`, skip to the next card/board.
2. **Read card content in full & check readiness:**
   - Call `get_card({ boardId, cardId })` to read the complete `description`, `tags`, `events`, `linkedArtifactIds`, `externalLinks`, `attachments`, and `inputRequest.answer` (and inspect key linked artifacts/attachments if needed).
   - Save the card's initial snapshot so future ticks can detect edits or newly added content.
   - If the full card is clearly missing critical requirements or requests an action outside the Autopilot Policy, call `request_input` immediately instead of dispatching blind work.
3. **Dispatch an isolated worker (according to chosen Dispatch Mode):**
   - **In-session subagent:** Invoke with an isolated workspace (`workspace: "branch"` or `"share"`, or a dedicated `git worktree` per card) whenever `maxConcurrency > 1`, passing the **Worker Brief** below.
   - **New Herdr session (with subagents):** Requires `test "${HERDR_ENV:-}" = 1`.
     1. Create an isolated worktree workspace (preferred for branching) or tab without stealing focus:
        - `herdr worktree create --cwd <repoPath> --branch arti/<card-slug> --label "<card-slug>" --no-focus` (or `herdr tab create --workspace "$HERDR_WORKSPACE_ID" --cwd <repoPath> --label "<card-slug>" --no-focus`).
     2. Read the returned root pane ID (`.result.root_pane.pane_id`) and start a uniquely named agent (`[a-z][a-z0-9_-]{0,31}`):
        - `herdr agent start <worker-name> --kind <kind> --pane <pane_id>`
     3. Submit the **Worker Brief** asynchronously (omit `--wait` so the tick finishes immediately):
        - `herdr agent prompt <worker-name> "<brief>"`
     4. Track `(boardId, cardId, workerName, paneId, workspaceId/tabId)` for future ticks.

### Step D — Concise Tick Report

- **Active tick** (dispatched, completed, or blocked cards): report a short status update with board/card titles, subagent assignments, PR/review links, and any `needs_input` Studio URLs requiring human answers.
- **Idle tick** (no changes and no ready cards): keep it to a single brief status line (e.g., `No new ready cards in scope; 1 subagent active.`).

## 5. Worker Brief Template

Include every item below when dispatching each worker (in-session subagent or Herdr session):

```markdown
You are an Arti Board Worker executing a single claimed card.
<!-- If running in a dedicated Herdr session, you may delegate parallel research, implementation, or verification tasks to your own subagents while retaining ownership of this card's lease, verification, and final submit_for_review. -->

- **Board ID:** `<boardId>` | **Card ID:** `<cardId>`
- **Agent Name (for lease calls):** `<agentName>`
- **Card Title:** `<title>`
- **Priority / Tags:** `<priority>` / `<tags>`
- **Target Repo Path:** `<repoPath>`
- **Branch / Worktree:** `arti/<card-slug>` (isolated from main)
- **Linked Arti Artifacts:** `<linkedArtifactIds>` (read via `get_artifact` before coding)
- **Human Answer (if resuming):** `<inputRequest.answer or "None">`

### Card Specification
<full card description + relevant externalLinks>

### Autopilot & Board Workflow Policy (Strict)
- Auto-commit: `<yes | ask | no>`
- Auto-push: `<yes | ask | no>`
- Auto-PR: `<yes | draft | no>`
- Auto-merge / Auto-deploy: `<no | exact approved command — must ALSO be permitted by board.workflow.operationalPolicy and task-level restrictions>`
- Board workflow summary: `<presetId, relevant lanes/roles, operationalPolicy.merge.mode, operationalPolicy.deploy.mode>`
- Required verification: `<commands or auto-detect typecheck/lint/test/build>`

### Required Lifecycle
1. Read the full card content (`get_card`), including `revision`, `workflowEvidence`, `approvals`, `availableTransitions`, linked artifacts (`get_artifact`), attachments (`get_card_attachment`), and recent card events before making edits.
2. Honor task-level restrictions (e.g., design-only cards or "do not merge/deploy") and any mid-flight steering messages from the coordinator if the human updates the card while you are working.
3. Renew lease via `update_card({ boardId, cardId, heartbeat: true, agentName, leaseSeconds: 900, progressNote })` during long work.
4. **If blocked** on missing requirements, risky changes, a `human_only` / unapproved transition, or an action not permitted by the Autopilot Policy or `board.workflow.operationalPolicy`, call `request_input({ boardId, cardId, question, kind: "choice" | "approval", options, actorName: agentName })` and stop immediately — do not guess or exceed policy.
5. Run all required verification checks and confirm they pass.
6. Follow the git/PR/merge/deploy flags in Autopilot Policy and `board.workflow.operationalPolicy` exactly. Never treat a lane move as proof that a merge or deploy succeeded.
7. Call `submit_for_review({ boardId, cardId, summary, linkedArtifactIds, externalLinks, workflowEvidence, actorName: agentName })` with real observed `workflowEvidence` (`commitSha`, `ciStatus`, `reviewStatus`, `prUrl`, and deployment fields when applicable).
8. If you must abort due to an unrecoverable error, release the card cleanly via `update_card({ boardId, cardId, release: true, agentName, progressNote })`.
9. Report back concisely: status (target lane, e.g., `in_review` | `needs_input` | `released`), verification results, branch/PR link, recorded `workflowEvidence`, and any follow-ups.
```

## 6. Stopping & Guardrails

- **Stopping cleanly:** When the user asks to stop, cancel the recurring schedule/loop first, report any still-running subagents (ask whether to let them finish or abort and release their leases), and confirm the loop is stopped.
- **Never exceed granted autonomy:** Never commit, push, open PRs, merge, or deploy unless explicitly permitted by **both** the Autopilot Policy **and** `board.workflow.operationalPolicy`, and never violate task-level restrictions (e.g., design-only cards). If a card requests an unapproved action (e.g., production deploy or `human_only` transition), call `request_input` with `kind: "approval"`.
- **Lane moves do not prove operational actions:** Moving a card into `deploying` or `done` does not execute or verify a real merge/deploy. Only transition operational lanes after the real action succeeds and real `workflowEvidence` is recorded.
- **Never fabricate verification or evidence:** Only include test results, commit SHAs, CI/review statuses, deployment URLs/SHAs, PR URLs, and artifact IDs actually observed in the run.
- **Respect `board-worker` etiquette:** Always discover `board.workflow` and `availableTransitions`, claim atomically, renew leases, check `inputRequest.answer` first, and release cleanly on abort.
