---
name: diagram-artifact
description: >-
  Creates freeform interactive diagrams in Arti with human+agent co-editing via
  a shared diagram.json contract, @agent sticky notes, auto-layout, and
  SVG/PNG/Mermaid export. Use when designing system architectures, flowcharts,
  ERDs, mindmaps, or pipelines, or when iterating on an existing diagram
  artifact and resolving human @agent feedback stickies.
license: MIT
compatibility: >-
  Works with Arti MCP tools (preferred), @arti/cli (arti create/validate/pull),
  or curl against ARTI_API_URL.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Diagram Artifact — Freeform Interactive Diagrams & Human+Agent Co-Editing

Build self-contained, interactive diagrams as multi-file Arti React artifacts (`application/vnd.arti.react`) backed by a single declarative `diagram.json` that humans drag-edit on the canvas and agents patch safely without clobbering layout.

## Canonical 3-File VFS Contract

Every diagram artifact contains **exactly three files**:

| VFS Path | Ownership | Purpose |
| --- | --- | --- |
| `diagram.json` | **Shared (Human + Agent)** | The **ONLY** file humans and agents patch. Holds nodes, groups, edges, `@agent` stickies, and layout coordinates. |
| `canvas/DiagramCanvas.tsx` | **Immutable runtime** | Interactive canvas copied verbatim from [references/diagram-canvas-template.tsx](references/diagram-canvas-template.tsx) (pan/zoom, drag/resize, auto-layout, `@agent` stickies, SVG/PNG/Mermaid export). |
| `App.tsx` | **Thin entrypoint** | ~8-line shell importing `./diagram.json` and `./canvas/DiagramCanvas`. |

Canonical `App.tsx`:

```tsx
import diagram from "./diagram.json";
import { DiagramCanvas, type DiagramDocument } from "./canvas/DiagramCanvas";

export default function App() {
  return <DiagramCanvas initialDocument={diagram as DiagramDocument} />;
}
```

---

## Mode A — Create Diagram

1. **Understand the System & Lock Direction**
   - Identify components, trust boundaries/zones, data stores, external services, and primary flow.
   - Choose `kind` (`architecture` | `flowchart` | `sequence` | `erd` | `mindmap` | `freeform`) and `direction`:
     - **`LR`** for request pipelines, distributed architectures, and event flows.
     - **`TD`** for org/component hierarchies, decision trees, and layered stacks.
2. **Author Clean `diagram.json`**
   - Read [references/diagram-schema-guide.md](references/diagram-schema-guide.md) for the exact schema, semantic colors, and auto-placement rules.
   - Aim for **8–20 nodes** grouped into logical `group` containers, with semantic colors by role and concise labeled edges (`verb` or `protocol`).
   - Either **omit `x` and `y`** to let `DiagramCanvas` run layered auto-layout on first load, or provide clean grid-aligned initial coordinates (multiples of `20`).
   - Keep labels crisp (2–4 words; put protocols/details in `subtitle`).
3. **Assemble, Validate & Create in Arti**
   - Copy [references/diagram-canvas-template.tsx](references/diagram-canvas-template.tsx) verbatim to `canvas/DiagramCanvas.tsx`, write `App.tsx` and `diagram.json`.
   - Call `validate_artifact` with `mimeType: "application/vnd.arti.react"`, `entryPath: "App.tsx"`, and `files`.
   - Call `create_artifact` with a clear `title`, `mimeType: "application/vnd.arti.react"`, `entryPath: "App.tsx"`, `files`, and tags `["diagram", "<kind>"]`.
   - Optionally call `inspect_artifact` to verify zero runtime errors or overlapping nodes. Never call `publish_artifact` unless the user asks.
   - Return `workbenchUrl` and `previewUrl`, plus note that the user can drag nodes, drop `@agent` stickies, save, and ask you to iterate.

---

## Mode B — Co-Edit Existing Diagram (Human ↔ Agent Loop)

When the user asks to update, expand, or respond to `@agent` stickies on an existing diagram artifact:

1. **Fetch Latest Saved `diagram.json` & Version**
   - Call `get_artifact({ artifactId, includeContent: true, paths: ["diagram.json"] })`.
   - Record `latestVersionNumber` to pass as `baseVersion` (optimistic concurrency prevents overwriting concurrent human saves).
2. **Collect Work Items**
   - Scan `nodes` for open human `@agent` stickies:
     ```ts
     node.type === "sticky" && node.author === "human" && !node.resolved
     ```
   - Combine sticky instructions (using `anchorId` / `parentId` for context) with any explicit chat instruction from the user.
   - **Optional live spinner:** Before applying non-trivial edits, immediately patch `status: "working"` on the targeted stickies via `update_artifact` so the human sees an animated spinner (`AGENT WORKING…`) on the canvas while you work (and bump your `baseVersion` accordingly).
3. **Patch `diagram.json` Without Clobbering Human Layout**
   - **Preserve every existing node's `id`, `x`, `y`, `w`, `h`, and `locked` verbatim** — never re-layout, re-number, or wipe coordinates the human arranged.
   - Never move or modify `locked: true` nodes unless explicitly instructed by the user.
   - For **newly added nodes**, **omit `x` and `y`** (and set `parentId` or `anchorId` when attaching to a group or neighbor) so `DiagramCanvas` auto-places them cleanly next to connected neighbors without overlapping existing nodes.
   - Keep `canvas/DiagramCanvas.tsx` and `App.tsx` untouched — only patch `diagram.json`.
4. **Resolve Addressed `@agent` Stickies**
   - **Never silently delete human stickies.**
   - For each addressed sticky, append `{ author: "agent", text: "<concise summary of change>", at: "<ISO-8601>" }` to `replies` and set `status: "resolved"` + `resolved: true`.
   - If a sticky is ambiguous or needs a decision, append a clarifying reply and set `status: "open"` + `resolved: false`.
5. **Save Atomically via `update_artifact`**
   - Call `update_artifact({ artifactId, baseVersion: latestVersionNumber, upsertFiles: { "diagram.json": JSON.stringify(nextDoc, null, 2) }, changeSummary })`.
   - If `baseVersion` conflicts, re-fetch `diagram.json`, re-apply your diff on top of the newer human layout, and retry.
6. **Summarize the Patch**
   - Report nodes/edges added or updated, which `@agent` stickies were resolved, and link `workbenchUrl`.

---

## Exporting (SVG / PNG / Mermaid)

`DiagramCanvas` provides built-in one-click export to **SVG**, **PNG**, and **Mermaid** (`flowchart LR`/`TD` with `subgraph` groups and edge labels). Mention these toolbar exports when users ask for static images or Markdown-embeddable Mermaid.

## Reference Index

- [references/diagram-schema-guide.md](references/diagram-schema-guide.md) — Full TypeScript schema (`DiagramDocument`, `DiagramNode`, `DiagramEdge`, `StickyReply`), semantic color palette, Mermaid export mapping, smart auto-placement rules, and example `diagram.json`.
- [references/diagram-canvas-template.tsx](references/diagram-canvas-template.tsx) — Ready-to-copy interactive React 19 canvas runtime (`canvas/DiagramCanvas.tsx`).
