# Diagram Craft & Co-Editing Standards (`arti:diagrams`)

Apply these rules whenever creating or iterating on interactive Arti diagram artifacts.

## 1. Canonical 3-File Contract

- Every diagram artifact consists of `diagram.json`, `canvas/DiagramCanvas.tsx` (immutable runtime template), and `App.tsx` (thin entrypoint).
- **Patch `diagram.json` only** during iterations; never rewrite `canvas/DiagramCanvas.tsx` unless upgrading the canvas template itself.

## 2. Diagram Craft

- **Direction by topology:** use `LR` for pipelines, request flows, and distributed architectures; use `TD` for hierarchies, decision trees, and layered stacks.
- **Right-sized density:** aim for 8–20 focused nodes organized into semantic `group` containers rather than sprawling flat graphs.
- **Concise labels:** 2–4 words in `label`, protocols or tech details in `subtitle`, and short verbs/protocols on edges.
- **Semantic colors:** assign colors consistently by architectural role (`blue` entrypoints, `indigo` compute, `emerald` data stores, `violet` AI/orchestration, `amber` queues/decisions/stickies, `rose` auth/security/failure, `cyan` external SaaS, `slate` containers).

## 3. Never Clobber Human Layout

- Before editing any existing diagram, **always fetch the latest saved `diagram.json`** via `get_artifact({ artifactId, includeContent: true, paths: ["diagram.json"] })` and pass `latestVersionNumber` as `baseVersion` to `update_artifact`.
- **Preserve every existing node's `id`, `x`, `y`, `w`, `h`, and `locked` verbatim.** Never wipe, normalize, or re-run global layout over coordinates a human already arranged.
- Never move or modify `locked: true` nodes unless explicitly instructed by the user.
- For **newly added nodes**, **omit `x` and `y`** (and set `parentId` or `anchorId` where relevant) so `DiagramCanvas` auto-places them cleanly next to connected neighbors without overlapping existing nodes.

## 4. `@agent` Sticky Resolution Workflow

- Scan `nodes` for open human instructions: `type === "sticky" && author === "human" && !resolved`.
- Use `anchorId` / `parentId` to identify the target component or zone the sticky refers to.
- Before applying non-trivial edits, immediately set `status: "working"` on the targeted sticky via `update_artifact` so the human sees a live spinner (`AGENT WORKING…`) on the canvas while you work.
- **Never silently delete human stickies.**
- Once addressed, append `{ author: "agent", text: "<concise summary>", at: "<ISO-8601>" }` to `replies` and set `status: "resolved"` and `resolved: true`.
- If a sticky is ambiguous, append a clarifying question to `replies` and set `status: "open"` and `resolved: false`.
