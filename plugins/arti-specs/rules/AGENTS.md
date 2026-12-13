# Spec Craft & Co-Editing Standards (`arti:specs`)

Apply these rules whenever creating or iterating on interactive Arti spec artifacts (PRDs, RFCs, Tech Specs, ADRs).

## 1. Zero-Fluff Spec Craft

- **Ban vague adjectives:** never ship unqualified `fast`, `scalable`, `intuitive`, `seamless`, `robust`, `etc.`, or `TBD`. Replace every one with measurable SLAs, click counts, typed schemas, or explicit failure tables.
- **Falsifiable acceptance criteria:** express requirements as `- [ ]` Markdown checkboxes with an observable pass/fail check and verification method (`[unit]`, `[integration]`, `[e2e]`, `[manual]`, or `[metric]`).
- **Explicit Non-Goals:** include at least 3 concrete out-of-scope items so builders do not gold-plate.
- **Real contracts & rollback:** define exact TypeScript/JSON/SQL/HTTP contracts, a failure matrix, and a safe rollback path grounded in the codebase.
- **Decision hygiene:** record trade-offs and rejected alternatives in `spec-meta.json` (`decisions`) and track unresolved questions with owners in `openQuestions`.

## 2. Surgical `.md` + `spec-meta.json` Patching

- Every spec artifact uses `spec-meta.json`, `spec/*.md`, `spec/index.ts` (static import map), `workbench/SpecWorkbench.tsx` (immutable runtime template), and `App.tsx` (thin wrapper).
- Before editing an existing spec, always call `get_artifact({ artifactId, includeContent: true, paths: ["spec-meta.json"] })` and record `latestVersionNumber` as `baseVersion`.
- Fetch **only** the affected `spec/*.md` files via `paths`, and patch **only** `spec-meta.json` and those affected `spec/*.md` files (plus `spec/index.ts` only when adding/removing sections). Never touch `workbench/SpecWorkbench.tsx` or `App.tsx` on iterations.
- **Preserve verbatim:** every human prose edit, every human-checked `- [x]` checkbox, and every `locked: true` decision unless explicitly instructed otherwise.

## 3. `@agent` Comment Workflow (`open` → `working` → `resolved`)

- Scan `spec-meta.json` → `comments` for open human instructions: `author === "human" && status !== "resolved" && !resolved`.
- Immediately mark targeted comments `status: "working"` via a quick `update_artifact` call so the human sees a live spinner on the spec while you work, and advance your `baseVersion`.
- **Never silently delete human comments.**
- Once addressed, append `{ author: "agent", text: "<concise change summary>", at: "<ISO-8601>" }` to `replies`, set `status: "resolved"` and `resolved: true`, and commit with `baseVersion` OCC.
- If a comment is ambiguous, append a clarifying question to `replies` and set `status: "open"` and `resolved: false`.

## 4. Folder-Linked Build Handover & Phase Tracking

- Co-locate **Spec (`arti:specs`) + Diagram (`arti:diagrams`) + Mockup (`arti:mockups`) + PR Review (`arti:reviews`)** in a single Arti **Folder (`/f/:slug`)** via `create_folder` and `folderId` so coding agents have one canonical handover hub.
- **Phased specs (`spec-meta.json.phases[]`):** Populate `phases[]` for multi-phase specs. Coding agents implementing a phase should update its `status` (`in-progress` → `in-review` → `done`), attach `prUrl`, `ticket`, and `links` (e.g. an `arti:reviews` walkthrough URL), and set `completedAt` via `update_artifact` on `spec-meta.json`.
- Never call `publish_artifact` or `publish_folder` unless the user explicitly asks to share publicly.
