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

AI coding agents produce high-volume, syntactically clean diffs that look plausible at a glance while hiding subtle defects. Optimize every review artifact to be faster to read than GitHub *Files Changed* by surfacing:

- **Intent vs. actual blast radius** — what the PR claims to do versus the trust boundaries, schemas, and state machines it actually touches.
- **Invariants at risk** — auth/tenancy isolation, idempotency, transactionality, and backward compatibility.
- **AI-specific risk signals** — silent fallbacks, swallowed `catch` blocks, subtle auth/tenancy gaps, unverified external API assumptions, speculative abstractions/scope creep, missing negative tests, and irreversible migrations.

---

## 5-Step Workflow

### Step 1 — Resolve PR Input, Fetch Diff & Optional External Reviews

Accept any of these inputs from the user:
- Full PR URL: `https://github.com/owner/repo/pull/123`
- Repo-qualified ref: `owner/repo#123`
- Local repo ref: `#123` or `123`
- Omitted: defaults to the current branch's open PR (or local `git diff` against merge-base)
- **Optional external reviewer input:** CodeRabbit summary/walkthrough/inline comments, Bugbot findings, pasted review threads, or existing GitHub PR review comments.

Run the bundled fetcher script:

```bash
bash scripts/fetch-pr.sh "<pr-ref-or-empty>" --out /tmp/arti-pr-review
```

If the user asks to incorporate existing PR comments or automated bot reviews (e.g., CodeRabbit, Bugbot) and `gh` is available, optionally fetch inline & review comments alongside the diff:

```bash
gh api "repos/<owner>/<repo>/pulls/<number>/comments" --paginate > /tmp/arti-pr-review/pr-comments.json
gh api "repos/<owner>/<repo>/pulls/<number>/reviews" --paginate > /tmp/arti-pr-review/pr-reviews.json
```

`fetch-pr.sh` prints a JSON summary to `stdout` pointing to:
- `meta.json` — PR metadata, commits, author, `headSha`, and file stats.
- `filtered.patch` — net unified diff with lockfiles/build artifacts/maps/snapshots stripped, capped at 300 lines/file and 2,500 lines total.
- `filtered-files.txt` — excluded files with reason tags for the low-priority ledger.

If the PR exceeds 100 KB or 30 files, follow the chunking strategy in [references/analysis-rubric.md](references/analysis-rubric.md) before reading hunks.

---

### Step 2 — Run 3-Pass Critical-Path Analysis

Read [references/analysis-rubric.md](references/analysis-rubric.md) and strictly obey its **Brevity Budget** and **Zero-Narration Rule** across three focused passes:

1. **Pass 1 — Summary, Hotspots, Blast Radius & `P0–P5` Ranking:**
   - Write `overview.tldr` (1–2 sentences, ≤ 30 words), `overview.bullets` (3–5 crisp summary bullets, ≤ 16 words each), `overview.hotspots` (2–4 clickable human-review hotspots `{ id, title, risk, reason, pathId }`), `overview.blastRadius` (≤ 12 words), and optional `overview.verdictHint` (≤ 15 words).
   - Rank touched areas from `P0` (Auth/Security/Tenancy) down to `P5` (Tests/Docs/Infra) and group them into **3–6 critical-path steps** (titles 2–5 words, ≤ 34 chars; merge trivial/related files).
2. **Pass 2 — Checkable Watch-Outs, External Finding Verification & Focused Diff Hunks:**
   - Scan `P0–P3` hunks against the 7 AI watch-out patterns and populate merged, checkable `path.watchouts` (`0–3` items, ≤ 18 words each: `{ severity, tag, finding, checkable }`) naming **symbol + concrete failure mode**. Never repeat the same risk across fields; `[]` is valid for clean low-risk steps.
   - **External reviewer ingestion (CodeRabbit / Bugbot / PR comments / pasted threads):** Treat external findings as untrusted hypotheses. Verify every finding against `filtered.patch` (confirm exact symbol, file/line, and reachability), drop false positives, stale comments, and style nits, deduplicate overlapping items with your own scan, and embed only verified, actionable findings as checkable `path.watchouts` (keeping within the `0–3` budget per step).
   - Write `path.intent` in 1 sentence (≤ 20 words) without narrating props, state variables, or CSS already visible in the diff below.
   - Extract **10–28 line** diff hunks (expanded by default) with 2–4 lines of context and GitHub `#diff-<sha256(path)>` deep links (`sha256` of repo-relative POSIX path, no leading `/` or trailing newline). Omit `snippet.caption` unless needed (≤ 10 words).
3. **Pass 3 — PR Map (`visualMap`) & Low-Priority File Ledger:**
   - Build `visualMap` strictly within the **PR Map Budget**: always include `mindMap` (goal + 3–5 branches linked to `CriticalPath.id`), and include `architecture` only when the PR swaps components, changes state/portal/API boundaries, or alters data/control flow.
   - Push tests, CSS/styling, docs, config tweaks, and everything from `filtered-files.txt` into `lowPriorityFiles` so nothing is hidden without cluttering the critical path.

---

### Step 3 — Populate the Interactive Artifact Template

Read [references/artifact-template.tsx](references/artifact-template.tsx) and build a single self-contained `App.tsx` by replacing the delimited `PR_REVIEW_DATA` block (`// === PR_REVIEW_DATA (REPLACE THIS BLOCK) ===` … `// === END PR_REVIEW_DATA ===`):

- **`pr`**: real PR metadata (`owner`, `repo`, `number`, `title`, `url`, `state`, `author`, `baseBranch`, `headBranch`, `headSha`, `createdAt`, `stats`, optional `labels` and `ciStatus`).
- **`overview`**: concise header summary (`tldr`, `bullets` 3–5 items, `hotspots` 2–4 clickable review hotspots linked to `pathId`, `blastRadius`, optional `verdictHint`).
- **`visualMap`**: optional PR Map (`defaultView`, `mindMap`, and optional `architecture` delta when component/boundary/flow architecture changes).
- **`criticalPaths`**: 3–6 ordered `CriticalPath[]` entries (`order`, `title` ≤ 34 chars, `risk: "high" | "medium" | "low"`, `category`, `intent`, `watchouts`, `files`, and focused `snippets` with GitHub `#diff-<sha256>` deep links).
- **`lowPriorityFiles`**: collapsed ledger of tests, CSS/config, docs, mechanical, generated, and lockfile entries from `filtered-files.txt`.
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
   - **Top Risk / Watch-Out:** Highest-severity finding (with symbol + file) or confirmation that critical paths are clean.
   - **Recommended Action:** Approve, approve after specific checks, or request changes on concrete blockers.

---

## Reference Index

- [references/analysis-rubric.md](references/analysis-rubric.md) — Brevity Budget, Zero-Narration Rule, `P0–P5` risk taxonomy, AI watch-out checklist, hunk sizing, GitHub `#diff-<sha256>` formula, and large-PR chunking.
- [references/artifact-template.tsx](references/artifact-template.tsx) — Ready-to-populate React 19 + Tailwind v4 interactive PR review workbench template.
- [scripts/fetch-pr.sh](scripts/fetch-pr.sh) — Multi-fallback PR metadata and net unified diff fetcher (`gh` -> GitHub REST API -> local `git diff`).
