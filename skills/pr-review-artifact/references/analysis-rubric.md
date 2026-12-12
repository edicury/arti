# PR Critical-Path Analysis Rubric

Use this rubric during **Step 2** to turn raw diffs into high-signal, risk-ordered interactive walkthroughs—especially for AI-authored or AI-assisted PRs where volume and polish can mask subtle defects.

---

## 1. P0–P5 Critical-Path Risk Taxonomy

Classify every touched file or logical change into the **highest** applicable tier. Order walkthrough steps from `P0` down to `P5`.

| Tier | Category | What Belongs Here | Reviewer Focus |
|---|---|---|---|
| **P0** | Auth, Security & Tenancy | Authn/authz middleware, RBAC/ACL, tenant/org scoping, session/token handling, crypto, webhook signature checks, SQL/HTML/shell interpolation, SSRF/CORS/CSP | Can a user read/mutate another tenant's data, bypass a guard, or forge input? |
| **P1** | Data, Schemas & Migrations | SQL/Prisma/Drizzle migrations, schema changes, backfills, destructive drops/renames, cache/index invalidation, transaction boundaries | Is it reversible? Safe under zero-downtime deploy? Risk of lock contention or data loss? |
| **P2** | Core Business Logic & State | Billing/usage metering, quotas, concurrency/locking, idempotency keys, retries/queues, state machines, feature flags | Do invariants hold under retries, partial failures, out-of-order events, and edge inputs? |
| **P3** | API & External Contracts | REST/GraphQL/RPC/MCP routes, request/response schemas, webhook payloads, CLI flags, SDK public exports, serialization | Any breaking contract changes, missing validation, or leaky error payloads? |
| **P4** | UI, UX & Client State | Critical user flows, forms, optimistic updates, error/empty/loading states, accessibility, responsive layout | Can state desync from server, trap the user, or break on mobile/narrow viewports? |
| **P5** | Tests, Tooling, Docs & Infra | Unit/integration tests, CI workflows, linter/build config, docs, snapshots, lockfiles, formatting | Do tests actually assert behavior (including failure paths), or just mirror implementation? |

---

## 2. AI-Authored PR Watch-Out Checklist

Actively scan every `P0–P3` hunk for these seven common AI-generated defect patterns. Record each confirmed or suspected instance in `aiWatchouts`:

1. **Silent Fallbacks & Unsafe Defaults**
   - Patterns: `value ?? "default"`, `env.SECRET || ""`, `tenantId ?? "public"`, `return []` on unexpected null/error.
   - Risk: Masks misconfiguration or turns an authorization/validation failure into a permissive bypass.
2. **Swallowed `catch` Blocks & Broad Suppression**
   - Patterns: empty `catch {}`, `catch (err) { console.error(err); return null; }`, overly broad `try/catch` wrapping unrelated mutations.
   - Risk: Leaves partial writes committed, hides upstream outages, and breaks caller retry semantics.
3. **Subtle Auth, Permission & Tenancy Boundary Gaps**
   - Patterns: New queries missing `WHERE tenant_id = ?` / `orgId`, trusting client-supplied `userId`/`role`, adding a new route outside auth middleware, or checking authentication without checking resource ownership.
   - Risk: Cross-tenant data exposure or privilege escalation hidden inside clean-looking CRUD code.
4. **Unverified External API / SDK Assumptions**
   - Patterns: Invented or outdated SDK options, missing HTTP timeouts, unpaginated list calls (`per_page` ignored), assuming optional webhook/API fields are always present, missing rate-limit/retry handling.
   - Risk: Works against mocked unit tests, crashes in production.
5. **Unnecessary Abstractions & Scope Creep**
   - Patterns: Drive-by refactors of unrelated files, premature generic factories/wrappers used once, dead config flags, renamed exports outside PR scope.
   - Risk: Inflates blast radius and reviewer fatigue without delivering the PR's stated goal.
6. **Missing Negative, Boundary & Error-Path Tests**
   - Patterns: Only happy-path tests, mocking the exact unit under test, assertions that only check `toHaveBeenCalled()` instead of state/output, no tests for 401/403/404/409/timeout/empty inputs.
   - Risk: High coverage numbers with zero protection against regressions on failure paths.
7. **Irreversible DB Migrations & Unsafe Rollouts**
   - Patterns: `DROP COLUMN` / `RENAME COLUMN` in the same deploy as code removal, `ADD COLUMN ... NOT NULL` without default/backfill, non-concurrent index creation on large tables, missing down-migration or rollback plan.
   - Risk: Production downtime or unrecoverable data loss during canary/rollback.

---

## 3. Focused Diff Hunk Rules & GitHub Deep Links

### Hunk Sizing Rules
- **Target 10–35 lines per hunk** (hard cap ~40 lines).
- Include **2–4 lines of surrounding context** so the reviewer can see the enclosing function signature, guard clause, or branch.
- **Never dump entire files.** If a critical file has multiple distinct concerns, split it into separate targeted hunks tied to specific invariants or watch-outs.
- Preserve exact unified diff prefixes (`+`, `-`, ` `) and accurate starting line numbers.

### GitHub Diff Anchor URL Formula
Link every file and hunk directly to GitHub's Files Changed tab:

```text
https://github.com/<owner>/<repo>/pull/<number>/files#diff-<sha256(filePath)>
```

- `filePath` must be the **repo-relative POSIX path** with **no leading `/`** and **no trailing newline** (e.g., `packages/api/src/routes/artifacts.ts`).
- Compute `<sha256(filePath)>` in shell:
  ```bash
  # macOS
  printf '%s' 'packages/api/src/routes/artifacts.ts' | shasum -a 256 | awk '{print $1}'
  # Linux
  printf '%s' 'packages/api/src/routes/artifacts.ts' | sha256sum | awk '{print $1}'
  ```
- For local-only diffs without a GitHub PR URL, omit the `#diff-` anchor and display the repo-relative path + line range.

---

## 4. Concrete Review Question Heuristics

Every review question in the artifact must be **actionable and falsifiable**, naming three elements:
1. **Symbol** (function, route, SQL table, or component)
2. **File** (repo-relative path)
3. **Concrete Failure Mode** (what breaks, under what input/state, and why)

| Quality | Example |
|---|---|
| **Avoid (vague)** | *"Is the error handling in webhooks okay?"* |
| **Prefer (concrete)** | *"In `verifySignature` (`src/webhooks/stripe.ts`), `process.env.WEBHOOK_SECRET ?? ''` falls back to an empty string—if the env var is missing in staging, can any caller forge a valid HMAC?"* |
| **Avoid (vague)** | *"Are there enough tests for the new endpoint?"* |
| **Prefer (concrete)** | *"`DELETE /api/v1/projects/:id` (`src/routes/projects.ts`) checks `session.userId`, but does `deleteProject` verify `orgId`? There is no 403 cross-tenant test in `projects.test.ts`."* |

Aim for **3–6 questions**, ordered by severity.

---

## 5. Large-PR Chunking Strategy (>100 KB or >30 Files)

When `meta.json` or `filtered.patch` indicates a large PR (`>100 KB` raw diff or `>30` changed files):

1. **Inventory First (`meta.json`):** Classify all files by `P0–P5` and churn (`additions + deletions`) before reading patch bodies.
2. **Deep-Read `P0–P2` First:** Inspect every `P0`, `P1`, and `P2` file completely. If `filtered.patch` truncated a `P0–P2` file at 300 lines, inspect that specific file directly (`gh pr diff <ref> -- <path>` or `git diff <base>...HEAD -- <path>`).
3. **Contract-Scan `P3–P4`:** Focus on exported types, route handlers, validation schemas, and state transitions rather than styling or JSX boilerplate.
4. **Collapse `P5` & Filtered Assets:** Move lockfiles, snapshots, generated code, formatting-only edits, and pure test/doc additions into the **Low-Priority File Ledger** with a 1-line summary and reason tag.
5. **Budget the Walkthrough:** Keep the interactive walkthrough to **4–8 critical-path steps** so a human reviewer can complete a thorough risk audit in 5–10 minutes without losing context.
