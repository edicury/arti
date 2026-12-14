# PR Critical-Path Analysis Rubric

Use this rubric during **Step 2** to produce a code-first, risk-ordered interactive walkthrough that is genuinely faster to read than GitHub's *Files Changed* tab.

---

## 1. Brevity Budget (Hard Limits) & Zero-Narration Rule

Every extra word slows the reviewer down. Enforce these hard caps strictly:

| Field | Hard Limit | Guidance |
|---|---|---|
| `overview.tldr` | **1–2 sentences, ≤ 30 words** | Brief plain-English explanation of *what* the PR accomplishes and why. |
| `overview.bullets` | **3–5 bullets, ≤ 16 words each** | Crisp, concrete summary of the key changes (no filler). |
| `overview.hotspots` | **2–4 items, ≤ 16 words each** | `{ id, title, risk, reason, pathId? }` — highest-leverage areas requiring human judgment; clicking jumps to `pathId`. |
| `overview.blastRadius` | **≤ 12 words** | Scope + untouched boundaries (e.g., `UI-only · RetargetingV2 · 0 schema/API changes`). |
| `overview.verdictHint` | **Optional, 1 line, ≤ 15 words** | Single focus hint for approval or blocking check. |
| `criticalPaths.length` | **3–6 steps** | Merge trivial/related files; push tests, CSS, and config to `lowPriorityFiles`. |
| `path.title` | **2–5 words, ≤ 34 chars** | Short enough to never truncate in the sidebar. |
| `path.intent` | **1 sentence, ≤ 20 words** | High-level purpose of the change only. |
| `path.watchouts` | **0–3 items, ≤ 18 words each** | `{ severity, tag, finding, checkable }`. Empty `[]` is valid for clean low-risk steps. |
| `snippet.caption` | **≤ 10 words or omitted** | Omit whenever file path + hunk are self-explanatory. |
| Diff hunks | **10–28 lines** | Expanded by default in the template; never dump whole files. |

### Zero-Narration Rule
- **Never narrate the diff:** Do not list prop names, state variables, JSX structure, or CSS classes already visible in the diff hunk below.
- **Never repeat a risk twice:** State each risk once in `path.watchouts`—no separate `whyItMatters` or `reviewQuestions` duplication.
- **Symbol + concrete failure mode:** Every watch-out `finding` must name the exact symbol and what breaks under what condition. Set `checkable: true` when the reviewer must verify it before approving.

### Standard `watchouts[].tag` Vocabulary (1–2 words)
`Auth` · `Tenancy` · `Race` · `Null` · `Migration` · `Leak` · `DOM ID` · `Scope` · `Retry` · `Telemetry` · `Contract` · `Nit`

### PR Map Budget (Anti-Spaghetti Rules)
- **`visualMap.mindMap`** *(always include)*:
  - `goal`: **≤ 6 words (≤ 42 chars)**, single outcome phrase (never repeat `overview.tldr`).
  - `branches`: **3–5 branches** linked 1:1 to `CriticalPath.id` via `pathId`.
  - `branch.label`: **2–4 words (≤ 26 chars)**.
  - `branch.leaves`: **0–2 per branch (≤ 8 total)**, ≤ 4 words each, `kind: "change" | "risk"`.
- **`visualMap.architecture`** *(include ONLY when the PR swaps components, changes state/portal/API boundaries, or alters data/control flow; omit for flat bugfixes/CSS/copy PRs)*:
  - `layers`: **2–4 ordered columns** (e.g., `Entry / UI` → `Orchestration` → `Boundary / Store`).
  - `nodes`: **4–8 nodes total (max 3 per column)**, `label` ≤ 22 chars, `sublabel` ≤ 24 chars, `status: "added" | "modified" | "removed" | "unchanged"`, optional `replaces` + `pathId`.
  - `edges`: **3–9 directed edges** with 1–2 word active verb `label` (`replaces`, `portals to`, `scopes`, `writes`), `kind: "default" | "added" | "removed"`.
- **Anti-Spaghetti Rule:** Cluster large PRs by architectural boundary into ≤ 8 nodes; diagrams show nouns + directional verbs, never prose.

---

## 2. P0–P5 Critical-Path Risk Taxonomy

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

## 3. AI-Authored PR Watch-Out Checklist

Scan every `P0–P3` hunk for these seven AI-generated defect patterns. Record confirmed or suspected findings in `path.watchouts` (`{ severity, tag, finding, checkable }`, ≤ 18 words each):

1. **Silent Fallbacks & Unsafe Defaults** (`Null`, `Auth`)
   - Patterns: `value ?? "default"`, `env.SECRET || ""`, `tenantId ?? "public"`, `return []` on unexpected null/error.
   - Risk: Masks misconfiguration or turns an auth/validation failure into a permissive bypass.
2. **Swallowed `catch` Blocks & Broad Suppression** (`Retry`, `Telemetry`)
   - Patterns: empty `catch {}`, `catch (err) { console.error(err); return null; }`, broad `try/catch` wrapping unrelated mutations.
   - Risk: Leaves partial writes committed, hides upstream outages, and breaks caller retry semantics.
3. **Subtle Auth, Permission & Tenancy Boundary Gaps** (`Auth`, `Tenancy`)
   - Patterns: Queries missing `WHERE tenant_id = ?` / `orgId`, trusting client-supplied `userId`/`role`, routes outside auth middleware, authn without ownership check.
   - Risk: Cross-tenant data exposure or privilege escalation hidden inside clean-looking CRUD code.
4. **Unverified External API / SDK Assumptions** (`Contract`, `Retry`)
   - Patterns: Invented/outdated SDK options, missing HTTP timeouts, unpaginated list calls, assuming optional webhook fields exist, missing rate-limit handling.
   - Risk: Passes mocked unit tests, crashes in production.
5. **Unnecessary Abstractions & Scope Creep** (`Scope`, `Nit`)
   - Patterns: Drive-by refactors of unrelated files, single-use generic wrappers, dead config flags, renamed exports outside PR scope.
   - Risk: Inflates blast radius and reviewer fatigue without delivering the PR's stated goal.
6. **Missing Negative, Boundary & Error-Path Tests** (`Contract`, `Null`)
   - Patterns: Happy-path-only tests, mocking the unit under test, `toHaveBeenCalled()` without state/output assertions, no 401/403/404/409/timeout coverage.
   - Risk: High coverage numbers with zero protection against failure-path regressions.
7. **Irreversible DB Migrations & Unsafe Rollouts** (`Migration`)
   - Patterns: `DROP`/`RENAME COLUMN` in the same deploy as code removal, `ADD COLUMN ... NOT NULL` without default/backfill, non-concurrent index creation, missing rollback path.
   - Risk: Downtime or unrecoverable data loss during canary/rollback.

### Watch-Out Writing Examples (≤ 18 Words, Symbol + Concrete Failure Mode)
- **Avoid:** *"Is the error handling in webhooks okay?"*
- **Prefer:** `tag: "Auth"`, `finding: "verifySignature falls back to '' when WEBHOOK_SECRET is unset—allows forged HMACs."`
- **Avoid:** *"Make sure tenant isolation is tested for delete."*
- **Prefer:** `tag: "Tenancy"`, `finding: "deleteProject checks session.userId without orgId; no 403 cross-tenant test."`

---

## 4. Focused Diff Hunk Rules & GitHub Deep Links

### Hunk Sizing Rules
- **Target 10–28 lines per hunk** (expanded by default in the template; hard cap ~32 lines).
- Include **2–4 lines of surrounding context** for the enclosing function signature, guard clause, or branch.
- **Never dump entire files.** Split multi-concern files into separate targeted hunks tied to specific invariants.
- Preserve exact unified diff prefixes (`+`, `-`, ` `) and accurate starting line numbers.
- Omit `snippet.caption` when self-explanatory; otherwise keep it **≤ 10 words**.

### GitHub Diff Anchor URL Formula
Link every file and hunk directly to GitHub's *Files Changed* tab:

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

## 5. Large-PR Chunking Strategy (>100 KB or >30 Files)

When `meta.json` or `filtered.patch` indicates a large PR (`>100 KB` raw diff or `>30` changed files):

1. **Inventory First (`meta.json`):** Classify all files by `P0–P5` and churn (`additions + deletions`) before reading patch bodies.
2. **Deep-Read `P0–P2` First:** Inspect every `P0`, `P1`, and `P2` file completely. If `filtered.patch` truncated a `P0–P2` file at 300 lines, inspect that file directly (`gh pr diff <ref> -- <path>` or `git diff <base>...HEAD -- <path>`).
3. **Contract-Scan `P3–P4`:** Focus on exported types, route handlers, validation schemas, and state transitions rather than styling or JSX boilerplate.
4. **Collapse `P5` & Filtered Assets:** Move lockfiles, snapshots, generated code, formatting-only edits, CSS tweaks, and pure test/doc additions into `lowPriorityFiles` with a concise `reason` tag.
5. **Budget the Walkthrough:** Merge related changes so the walkthrough stays within **3–6 critical-path steps**—reviewable in under 5 minutes without losing context.
