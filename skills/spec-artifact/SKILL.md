---
name: spec-artifact
description: >-
  Creates interactive PRDs, RFCs, and Tech Specs as multi-file Arti React
  artifacts with human+agent co-editing via spec/*.md + spec-meta.json, @agent
  section comments, ADRs, open questions, and folder-linked build handover. Use
  when authoring or iterating on product requirements, technical RFCs, system
  specs, or resolving human @agent comments on an existing spec artifact.
license: MIT
compatibility: >-
  Works with Arti MCP tools (preferred), @arti/cli (arti create/validate/pull),
  or curl against ARTI_API_URL.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Spec Artifact — Interactive PRDs, RFCs & Tech Specs with Human+Agent Co-Editing

Build living, zero-fluff PRDs, RFCs, and Tech Specs as multi-file Arti React artifacts (`application/vnd.arti.react`) backed by pure Markdown section files (`spec/*.md`) and a structured `spec-meta.json` so humans and agents co-edit cleanly without clobbering each other's work.

## Canonical Multi-File VFS Contract

Every spec artifact uses only extensions in `[.tsx, .ts, .md, .json]`:

| VFS Path | Ownership | Purpose |
| --- | --- | --- |
| `spec-meta.json` | **Shared (Human + Agent)** | Spec metadata, ordered doc manifest, ADRs (`decisions`), `openQuestions`, `@agent` `comments`, and optional `phases` completion tracker. |
| `spec/*.md` | **Shared (Human + Agent)** | One pure Markdown file per section (e.g. `spec/01-overview.md`, `spec/02-requirements.md`, `spec/03-architecture.md`, `spec/04-rollout.md`). |
| `spec/index.ts` | **Static import map** | Maps each `spec/*.md` path to its imported string so `esbuild-wasm` bundles all sections statically. |
| `workbench/SpecWorkbench.tsx` | **Immutable runtime** | Copied verbatim from [references/spec-workbench-template.tsx](references/spec-workbench-template.tsx). Never edit on iterations. |
| `App.tsx` | **Thin entrypoint** | ~8-line wrapper passing `initialMeta` and `initialDocs` to `SpecWorkbench`. |

Canonical `App.tsx`:

```tsx
import specMeta from "./spec-meta.json";
import { SPEC_DOCS } from "./spec/index";
import { SpecWorkbench, type SpecMeta } from "./workbench/SpecWorkbench";

export default function App() {
  return <SpecWorkbench initialMeta={specMeta as SpecMeta} initialDocs={SPEC_DOCS} />;
}
```

Canonical `spec/index.ts` (update only when adding/renaming a `spec/*.md` file):

```ts
import overviewMd from "./01-overview.md";
import requirementsMd from "./02-requirements.md";
import architectureMd from "./03-architecture.md";
import rolloutMd from "./04-rollout.md";

export const SPEC_DOCS: Record<string, string> = {
  "spec/01-overview.md": overviewMd,
  "spec/02-requirements.md": requirementsMd,
  "spec/03-architecture.md": architectureMd,
  "spec/04-rollout.md": rolloutMd,
};
```

---

## Mode A — Create PRD / RFC / Tech Spec

1. **Ground in Codebase & Brief**
   - Inspect relevant files, APIs, schemas, and constraints before writing. Never invent symbol names, endpoints, or SLAs not supported by the brief or codebase.
   - Choose `kind`: `"prd"` | `"rfc"` | `"tech-spec"` | `"adr"`.
2. **Draft Against the Zero-Fluff Spine**
   - Read [references/spec-craft-rubric.md](references/spec-craft-rubric.md) and [references/spec-schema-guide.md](references/spec-schema-guide.md).
   - Split content into focused `spec/01-*.md` … `spec/0N-*.md` sections with falsifiable `- [ ]` acceptance criteria, explicit Non-Goals, real schemas/contracts, and a failure/rollback matrix.
   - Populate `spec-meta.json` with `docs`, `decisions` (ADRs), `openQuestions`, `comments: []`, and optional `phases` when the spec is delivered in implementation phases.
   - Run the 7-point pre-create self-audit in `spec-craft-rubric.md` before bundling.
3. **Validate & Create in Arti**
   - Copy [references/spec-workbench-template.tsx](references/spec-workbench-template.tsx) verbatim to `workbench/SpecWorkbench.tsx`, wire `spec/index.ts` and `App.tsx`.
   - Call `validate_artifact` with `mimeType: "application/vnd.arti.react"`, `entryPath: "App.tsx"`, and `files`.
   - Call `create_artifact` with `title`, `mimeType: "application/vnd.arti.react"`, `entryPath: "App.tsx"`, `files`, `tags: ["spec", "<kind>"]`, and optional `folderId`.
   - Never call `publish_artifact` unless the user asks. Return `workbenchUrl` and `previewUrl`, and note they can edit Markdown, check off criteria, lock ADRs, and leave `@agent` comments.

---

## Mode B — Human ↔ Agent Co-Work

When the user asks to revise a spec or resolve `@agent` comments:

1. **Fetch Latest `spec-meta.json` & Version**
   - Call `get_artifact({ artifactId, includeContent: true, paths: ["spec-meta.json"] })`.
   - Record `latestVersionNumber` as `baseVersion` (optimistic concurrency).
2. **Collect Open `@agent` Comments & Affected Sections**
   - Filter `comments` for `c.author === "human" && c.status !== "resolved" && !c.resolved`.
   - Fetch **only** the affected `spec/*.md` files via `get_artifact({ artifactId, includeContent: true, paths: affectedPaths })`.
3. **Signal Live Progress (`status: "working"`)**
   - Immediately run a quick `update_artifact` marking targeted comments `status: "working"` so the human sees a live spinner on the spec while you work, then update your `baseVersion` to the returned version.
4. **Patch Surgically Without Clobbering Human Edits**
   - Patch **only** `spec-meta.json` and the affected `spec/*.md` files (plus `spec/index.ts` only if adding/removing a section). Never touch `workbench/SpecWorkbench.tsx` or `App.tsx`.
   - **Preserve verbatim**: every human prose edit, checked `- [x]` checkbox, and `locked: true` decision.
5. **Resolve Comments & Commit with OCC**
   - Never silently delete human comments.
   - For each addressed comment, append `{ author: "agent", text: "<concise change summary>", at: "<ISO-8601>" }` to `replies` and set `status: "resolved"` + `resolved: true`.
   - If ambiguous, append a clarifying question to `replies` and set `status: "open"` + `resolved: false`.
   - Commit via `update_artifact({ artifactId, baseVersion, upsertFiles, changeSummary })`. On version conflict, re-fetch, re-apply on top of newer human edits, and retry.

---

## Mode C — Folder-Linked Build Handover

Keep every design & engineering artifact for a feature together in one Arti **Folder (`/f/:slug`)**:

- Co-locate **Spec (`arti:specs`) + Diagram (`arti:diagrams`) + Mockup (`arti:mockups`) + PR Review (`arti:reviews`)** in a single folder via `create_folder` and pass `folderId` on `create_artifact` (or `update_artifact`).
- Reference companion artifact URLs in `spec-meta.json` (`links`) or `spec/01-overview.md` so downstream coding agents have one canonical handover hub.
- **Phased rollout & ticket tracking (`phases[]`):** For phased specs, populate `spec-meta.json.phases[]`. Coding agents implementing each phase should update its `status` (`in-progress` → `in-review` → `done`), attach `prUrl`, `ticket`, and `links` (e.g. an `arti:reviews` PR walkthrough URL), and set `completedAt` via `update_artifact` on `spec-meta.json`.
- Call `publish_folder` **only** when the user explicitly asks to share the folder publicly.

## Reference Index

- [references/spec-craft-rubric.md](references/spec-craft-rubric.md) — Anti-fluff banned-words table, falsifiable acceptance criteria, failure/rollback rules, decision hygiene, and 7-point pre-create audit.
- [references/spec-schema-guide.md](references/spec-schema-guide.md) — Exact `SpecMeta` / `SpecDocEntry` / `SpecDecision` / `SpecOpenQuestion` / `SectionComment` / `SpecPhase` TypeScript schema, `spec/index.ts` pattern, and example `spec-meta.json`.
- [references/spec-workbench-template.tsx](references/spec-workbench-template.tsx) — Ready-to-copy interactive React 19 spec workbench (`workbench/SpecWorkbench.tsx`).
