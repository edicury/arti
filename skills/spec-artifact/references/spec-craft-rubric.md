# Spec Craft Rubric — Zero-Fluff PRDs, RFCs & Tech Specs

A spec is a decision and verification contract, not marketing copy. Every paragraph must eliminate ambiguity for the engineers, designers, or agents who will build and test the feature.

## Anti-Fluff Banned-Words Table

Never ship vague adjectives without measurable bounds. Replace every banned word on sight:

| Banned Word / Phrase | Why It Fails | Required Concrete Replacement |
| --- | --- | --- |
| **fast / performant / low-latency** | Unverifiable in CI or production | Explicit SLA: e.g. `p95 < 180 ms` at `500 req/s`, payload `< 64 KB` |
| **scalable / high-throughput** | Hides bottleneck and target ceiling | Concrete envelope: e.g. `10k concurrent sockets`, `5M rows/day`, horizontal sharding key |
| **intuitive / clean / user-friendly** | Subjective opinion | Observable UX bound: e.g. `≤ 2 clicks from dashboard`, keyboard shortcut `⌘K`, zero modal nesting |
| **seamless / frictionless** | Masks auth, state, and error edges | Exact handoff contract: e.g. `HTTP 302 with PKCE`, optimistic UI rollback within `300 ms` |
| **robust / reliable / resilient** | Ignores actual failure modes | Failure matrix with retry policy, timeout, circuit breaker, and degraded-state behavior |
| **secure / safe** | Doesn't name threat or control | Specific control: e.g. `RBAC role=admin`, `HMAC-SHA256` webhook signature, `RLS` tenant filter |
| **flexible / extensible** | Often excuses missing schema | Concrete extension point: typed union, plugin hook signature, or versioned JSON schema |
| **best-effort / as needed / etc.** | Leaves edge cases undefined | Exhaustive list or explicit out-of-scope callout in **Non-Goals** |

## Core Spec Spine

Every spec (PRD, RFC, or Tech Spec) must cover these elements across its `spec/*.md` sections:

1. **Problem, Metric & Explicit Non-Goals**
   - State the concrete user or system pain, baseline metric, and target outcome.
   - Include a dedicated **Non-Goals** section listing at least 3 tempting scope additions that are explicitly **out of scope** for this milestone.
2. **Falsifiable Acceptance Criteria (`- [ ]`)**
   - Write every requirement as a Markdown task checkbox (`- [ ]`) with an observable pass/fail condition **and** a verification method (`[unit]`, `[integration]`, `[e2e]`, `[manual]`, or `[metric]`).
   - Example: `- [ ] Concurrent update with stale baseVersion returns HTTP 409 with latestVersionNumber in body. [integration]`
   - During co-editing, never uncheck or rewrite human-checked `- [x]` items unless explicitly asked.
3. **Real Schemas & Contracts**
   - Include exact TypeScript interfaces, JSON payloads, SQL/migration columns, HTTP routes + status codes, or MCP tool signatures — never hand-wave with "standard REST endpoint" or "metadata blob".
   - Cite real file paths and symbol names when grounded in an existing repository.
4. **Concrete Failure Matrix & Rollback Plan**
   - Provide a Markdown table mapping `Failure Mode | Detection / Signal | User-Visible Behavior | Mitigation / Retry`.
   - Specify a concrete rollback trigger and step-by-step revert path (feature flag kill-switch, backward-compatible migration, or version pin) that works without data loss.
5. **Decision Hygiene (ADRs in `spec-meta.json`)**
   - Record every non-trivial architectural or product trade-off in `spec-meta.json` → `decisions` with `status`, `rationale`, and rejected `alternatives`.
   - Respect `locked: true` decisions as immutable constraints during all future iterations unless the user explicitly unlocks them.
   - Track unresolved items in `openQuestions` with a named `owner` and default recommendation rather than burying `TBD` in prose.

## 7-Point Pre-Create Self-Audit

Before calling `validate_artifact` / `create_artifact`, verify every item:

1. **Zero banned fluff:** No unqualified `fast`, `scalable`, `intuitive`, `seamless`, `robust`, `etc.`, or `TBD` anywhere in `spec/*.md`.
2. **Testable checkboxes:** Every requirement in `spec/02-requirements.md` (or equivalent) is a `- [ ]` checkbox with a verification method.
3. **Explicit Non-Goals:** At least 3 concrete out-of-scope items are listed so builders don't gold-plate.
4. **Real contracts:** API routes, data models, or state transitions use exact typed schemas — no prose placeholders.
5. **Failure & Rollback:** A failure matrix and a concrete, safe rollback plan exist.
6. **Clean manifest:** Every `spec/*.md` file is registered in both `spec-meta.json` (`docs`) and `spec/index.ts` (`SPEC_DOCS`) with matching paths.
7. **Decisions & Questions separated:** Key trade-offs live in `decisions` (with alternatives) and open items live in `openQuestions` (with owners).
