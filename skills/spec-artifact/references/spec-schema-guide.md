# Spec Schema & VFS Guide

Canonical reference for `spec-meta.json` and `spec/index.ts` consumed by `workbench/SpecWorkbench.tsx`.

## TypeScript Schema

```ts
export type SpecKind = "prd" | "rfc" | "tech-spec" | "adr";
export type SpecStatus = "draft" | "in-review" | "approved" | "implemented" | "superseded";
export type DecisionStatus = "proposed" | "accepted" | "rejected" | "superseded";
export type CommentStatus = "open" | "working" | "resolved";

export interface SpecDocEntry {
  id: string;                 // Stable slug, e.g. "overview", "requirements"
  path: string;               // VFS path matching SPEC_DOCS key, e.g. "spec/01-overview.md"
  title: string;              // Sidebar label, e.g. "Overview & Goals"
  summary?: string;           // One-line section summary
  order: number;              // Ascending sidebar order (1, 2, 3...)
}

export interface SpecDecision {
  id: string;                 // e.g. "ADR-001"
  title: string;              // Concise decision statement
  status: DecisionStatus;
  rationale: string;          // Why this option won
  alternatives?: string[];    // Rejected options with brief reasons
  locked?: boolean;           // When true, agent MUST NOT alter or remove
  decidedAt?: string;         // ISO-8601 date or timestamp
}

export interface SpecOpenQuestion {
  id: string;                 // e.g. "OQ-1"
  question: string;
  owner?: string;             // Person or role responsible for deciding
  docId?: string;             // Related SpecDocEntry.id
  recommendation?: string;    // Agent/author default proposal
  resolved?: boolean;
  resolution?: string;        // Final answer once resolved
}

export interface CommentReply {
  author: "human" | "agent";
  text: string;
  at: string;                 // ISO-8601 timestamp
}

export interface SectionComment {
  id: string;                 // Unique comment id, e.g. "cmt-1"
  docId: string;              // Target SpecDocEntry.id (e.g. "architecture")
  heading?: string;           // Optional Markdown heading anchor inside the section
  quote?: string;             // Optional excerpt the comment refers to
  author: "human" | "agent";
  text: string;               // Instruction or feedback (often prefixed with @agent)
  status: CommentStatus;      // "open" -> "working" -> "resolved"
  resolved?: boolean;         // Mirrors status === "resolved" for compatibility
  createdAt: string;          // ISO-8601 timestamp
  replies?: CommentReply[];
}

export interface SpecLink {
  label: string;              // e.g. "Architecture Diagram", "UI Mockup"
  url: string;                // Arti workbenchUrl, folder URL, or repo PR link
  kind?: "diagram" | "mockup" | "review" | "pr" | "folder" | "doc";
}

export interface SpecMeta {
  version: 1;
  title: string;
  subtitle?: string;
  kind: SpecKind;
  status: SpecStatus;
  owners: string[];
  updatedAt: string;          // ISO-8601 timestamp
  tags?: string[];
  links?: SpecLink[];
  docs: SpecDocEntry[];
  decisions: SpecDecision[];
  openQuestions: SpecOpenQuestion[];
  comments: SectionComment[];
}
```

## Static Markdown Import Map (`spec/index.ts`)

`esbuild-wasm` bundles `.md` imports as raw strings at build time, so every section file **must** be statically imported and mapped by its exact VFS path:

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

> Every `doc.path` in `spec-meta.json` must match a key in `SPEC_DOCS` and an actual file in the VFS.

## Example `spec-meta.json`

```json
{
  "version": 1,
  "title": "Webhook Retry & Dead-Letter Queue",
  "subtitle": "Bounded exponential backoff and tenant-scoped replay API",
  "kind": "tech-spec",
  "status": "in-review",
  "owners": ["@platform-eng"],
  "updatedAt": "2026-04-12T18:00:00Z",
  "tags": ["webhooks", "reliability"],
  "links": [
    { "label": "Pipeline Diagram", "url": "https://arti.local/a/diag-123", "kind": "diagram" }
  ],
  "docs": [
    { "id": "overview", "path": "spec/01-overview.md", "title": "Overview & Non-Goals", "order": 1 },
    { "id": "requirements", "path": "spec/02-requirements.md", "title": "Acceptance Criteria", "order": 2 },
    { "id": "architecture", "path": "spec/03-architecture.md", "title": "Architecture & Contracts", "order": 3 },
    { "id": "rollout", "path": "spec/04-rollout.md", "title": "Failure Matrix & Rollback", "order": 4 }
  ],
  "decisions": [
    {
      "id": "ADR-001",
      "title": "Store DLQ payloads in Postgres with 14-day TTL",
      "status": "accepted",
      "rationale": "Reuses existing tenant RLS and avoids operating a second queue cluster.",
      "alternatives": ["SQS DLQ (lacks tenant-level query/replay UI)"],
      "locked": true,
      "decidedAt": "2026-04-12"
    }
  ],
  "openQuestions": [
    {
      "id": "OQ-1",
      "question": "Should bulk replay cap at 500 or 2,000 events per request?",
      "owner": "@platform-eng",
      "docId": "architecture",
      "recommendation": "Cap at 500 with cursor pagination to stay under p95 < 250 ms.",
      "resolved": false
    }
  ],
  "comments": []
}
```
