---
name: pr-review-artifact
description: >-
  Turn any GitHub pull request or local branch diff into an interactive Arti
  review artifact with risk-ranked walkthroughs, focused diff hunks, GitHub
  deep links, and AI-authored PR watch-outs. Use when a user asks for a PR
  walkthrough, wants to review an AI-generated PR, asks to turn a PR into an
  interactive artifact, or needs a structured code review guide for a large or
  high-risk diff.
license: MIT
compatibility: >-
  Requires git plus gh CLI (preferred) or curl for PR fetching, and publishes
  via Arti MCP tools (preferred), @arti/cli (npx @arti/cli), or curl against
  ARTI_API_URL.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# PR Review Artifact — Interactive Walkthrough for Human & AI-Authored PRs

Transform a pull request into a self-contained, interactive React 19 review workbench hosted in Arti (`application/vnd.arti.react`).

## The AI-Authored PR Review Lens

AI coding agents produce high-volume, syntactically clean diffs that look plausible at a glance while hiding subtle defects. Optimize every review artifact to cut through boilerplate and surface:

- **Intent vs. actual blast radius** — what the PR claims to do versus the trust boundaries, schemas, and state machines it actually touches.
- **Invariants at risk** — auth/tenancy isolation, idempotency, transactionality, and backward compatibility.
- **AI-specific risk signals** — silent fallbacks, swallowed `catch` blocks, subtle auth/tenancy gaps, unverified external API assumptions, speculative abstractions/scope creep, missing negative tests, and irreversible migrations.

---

## 5-Step Workflow

### Step 1 — Resolve PR Input & Fetch Diff

Accept any of these inputs from the user:
- Full PR URL: `https://github.com/owner/repo/pull/123`
- Repo-qualified ref: `owner/repo#123`
- Local repo ref: `#123` or `123`
- Omitted: defaults to the current branch's open PR (or local `git diff` against merge-base)

Run the bundled fetcher script:

```bash
bash scripts/fetch-pr.sh "<pr-ref-or-empty>" --out /tmp/arti-pr-review
```

`fetch-pr.sh` prints a JSON summary to `stdout` pointing to:
- `meta.json` — PR metadata, commits, author, `headSha`, and file stats.
- `filtered.patch` — lockfiles/build artifacts/maps/snapshots stripped, capped at 300 lines/file and 2,500 lines total.
- `filtered-files.txt` — excluded files with reason tags for the low-priority ledger.

If the PR exceeds 100 KB or 30 files, follow the chunking strategy in [references/analysis-rubric.md](references/analysis-rubric.md) before reading hunks.

---

### Step 2 — Run 3-Pass Critical-Path Analysis

Read [references/analysis-rubric.md](references/analysis-rubric.md) and execute three focused passes:

1. **Pass 1 — Intent, Blast Radius & `P0–P5` Ranking:**
   - Summarize the real architectural intent in 1–2 sentences.
   - Rank touched areas from `P0` (Auth/Security/Tenancy) down to `P5` (Tests/Docs/Infra).
   - Select **4–8 critical-path walkthrough steps** ordered by risk so a reviewer can audit the highest-impact changes first.
2. **Pass 2 — AI Watch-Out Scan & Focused Diff Hunks:**
   - Run the AI-Authored PR Watch-Out Checklist across all `P0–P3` hunks and populate `aiWatchouts` with concrete severity, file, symbol, and explanation.
   - Extract **10–35 line** diff hunks with 2–4 lines of surrounding context. Never dump full files.
   - Compute real GitHub diff deep links for every file/hunk:
     `https://github.com/<owner>/<repo>/pull/<num>/files#diff-<sha256(path)>`
     where `<sha256(path)>` is the lowercase hex SHA-256 of the repo-relative POSIX path (no leading `/`, no trailing newline).
3. **Pass 3 — Concrete Review Questions & Low-Priority Ledger:**
   - Write 3–6 targeted review questions naming **symbol + file + concrete failure mode**.
   - Place tests, docs, config tweaks, and everything from `filtered-files.txt` into the collapsible low-priority file ledger so nothing is hidden without cluttering the critical path.

---

### Step 3 — Populate the Interactive Artifact Template

Read [references/artifact-template.tsx](references/artifact-template.tsx) and build a single self-contained `App.tsx` by replacing the delimited `PR_REVIEW_DATA` block (`// === PR_REVIEW_DATA (REPLACE THIS BLOCK) ===` … `// === END PR_REVIEW_DATA ===`):

- **`pr`**: real PR metadata (`owner`, `repo`, `number`, `title`, `url`, `state`, `author`, `baseBranch`, `headBranch`, `headSha`, `createdAt`, `stats`, optional `labels` and `ciStatus`).
- **`executiveSummary`** & **`architectureCallouts`**: TL;DR, recommended review focus, key changes, non-goals, and architectural/blast-radius callouts.
- **`criticalPaths`**: ordered `CriticalPath[]` entries (`order`, `risk: "high" | "medium" | "low"`, `category`, `summary`, `whyItMatters`, `aiWatchouts`, `files`, focused `snippets` with GitHub `#diff-<sha256>` deep links, and checkable `reviewQuestions`).
- **`lowPriorityFiles`**: collapsed ledger of mechanical, generated, lockfile, test, and doc files from `filtered-files.txt`.
- **Sandbox invariant:** Arti preview iframes enforce `connect-src 'none'`. Embed all PR data directly inside `PR_REVIEW_DATA`; never `fetch()` GitHub or external APIs at runtime.
- **Fast-path compilation:** Keep imports strictly to `"react"` and `"lucide-react"` so `@arti/compiler` uses the fast Sucrase path.

---

### Step 4 — Validate, Create & Inspect in Arti

Use the highest-fidelity Arti interface available:

1. **MCP Tools (Preferred):**
   - Call `validate_artifact` with `mimeType: "application/vnd.arti.react"` and `content` to verify zero TypeScript/JSX/import errors.
   - Call `create_artifact` with `title: "PR #<num>: <short title>"`, `mimeType: "application/vnd.arti.react"`, `content`, and tags `["pr-review", "<repo>"]`.
   - Optionally call `inspect_artifact` (with `includeScreenshot: true` if visual inspection is supported) to verify no blank render, runtime exceptions, or horizontal overflow. Patch via `update_artifact` if needed (max 3 iterations).
   - **Never call `publish_artifact`** unless the user explicitly asks to share or publish the walkthrough publicly/unlisted.
2. **`@arti/cli` Fallback:**
   ```bash
   cat /tmp/arti-pr-review/App.tsx | arti validate - --type application/vnd.arti.react --json
   cat /tmp/arti-pr-review/App.tsx | arti create - --title "PR #<num>: <short title>" --type application/vnd.arti.react --tag pr-review --json
   ```
3. **`curl` Fallback:**
   Use `../arti/scripts/arti-cli.sh` (`validate` then `create`) or `POST $ARTI_API_URL/api/v1/artifacts` with `Content-Type: application/json` and optional `Authorization: Bearer $ARTI_API_KEY`.

---

### Step 5 — Deliver the Review Summary

Respond concisely with:
1. **Interactive Artifact Links:** `workbenchUrl` (Arti Studio) and `previewUrl` (plus `shareUrl` only if published at the user's request).
2. **Direct PR Link:** Clickable link to the GitHub PR (`url`).
3. **3-Bullet Executive TL;DR:**
   - **Intent & Scope:** What the PR changes and its real blast radius.
   - **Top Risk / AI Watch-Out:** Highest-severity finding (with symbol + file) or confirmation that critical paths are clean.
   - **Recommended Action:** Approve, approve after specific checks, or request changes on concrete blockers.

---

## Reference Index

- [references/analysis-rubric.md](references/analysis-rubric.md) — `P0–P5` risk taxonomy, AI-authored PR watch-out checklist, hunk sizing, GitHub `#diff-<sha256>` formula, review question heuristics, and large-PR chunking.
- [references/artifact-template.tsx](references/artifact-template.tsx) — Ready-to-populate React 19 + Tailwind v4 interactive PR review workbench template.
- [scripts/fetch-pr.sh](scripts/fetch-pr.sh) — Multi-fallback PR metadata and filtered diff fetcher (`gh` -> GitHub REST API -> local `git diff`).
