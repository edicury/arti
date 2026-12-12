# PR Review Standards (`arti:reviews`)

Apply these standards to every pull request review and interactive PR review artifact.

## 1. Risk-First Ordering (`P0–P5`)

Always order review walkthroughs and findings by blast radius, never alphabetically:

- **P0 — Auth, Security & Tenancy:** auth checks, RBAC/ACL, tenant scoping, secret handling, injection/SSRF/XSS, sandbox/CSP boundaries.
- **P1 — Data Integrity & Migrations:** schema migrations, destructive writes, idempotency keys, transactions, race conditions.
- **P2 — Core Business Logic & State Machines:** invariants, billing/state transitions, retries, concurrency.
- **P3 — API & External Contracts:** breaking request/response changes, webhooks, SDK/third-party assumptions.
- **P4 — UI/UX & Performance:** rendering regressions, N+1 queries, memory/layout thrash.
- **P5 — Tests, Docs, Styling & Infra:** tests, CSS tweaks, lockfiles, generated files, docs (collapse into a low-priority ledger).

## 2. Code-First, Zero-Narration Rule

- Never narrate syntax, props, state variables, or CSS already visible in the diff hunk.
- Lead with **intent** (1 concise sentence on *why* the change exists) and **concrete failure modes** (`symbol` + what breaks under what input/state).
- Keep summaries tight: 1-sentence TL;DR, explicit blast radius, and 3–6 critical-path steps.

## 3. AI-Authored PR Watch-Out Verification

Actively scan `P0–P3` hunks for high-frequency AI-generated defects:

1. Silent fallbacks or swallowed `catch` blocks masking errors.
2. Subtle auth, permission, or tenant-isolation gaps.
3. Unverified external API/SDK assumptions or wrong status/error handling.
4. Irreversible or non-idempotent migrations and partial writes.
5. Speculative abstractions, dead code, or unrequested scope creep.
6. Missing negative/boundary tests for changed invariants.

Report only real, diff-grounded watch-outs; an empty watch-out list is valid for a clean step.

## 4. Cross-Checking External Reviewer Findings

When ingesting feedback from **CodeRabbit**, **Bugbot**, GitHub PR review comments (`gh api repos/<owner>/<repo>/pulls/<n>/comments`), or pasted review notes:

- **Treat every external finding as an untrusted hypothesis** until verified against the actual net diff (`filtered.patch`).
- **Verify exact symbol, file/line, and reachability:** drop hallucinated line numbers, already-handled edge cases, and stale comments from superseded commits.
- **Deduplicate:** merge overlapping external findings with your own analysis so the same risk is never reported twice.
- **Filter noise:** omit style nits and praise from critical watch-outs; keep only actionable, checkable findings (attributing source concisely when helpful, e.g. `[CodeRabbit]`).
