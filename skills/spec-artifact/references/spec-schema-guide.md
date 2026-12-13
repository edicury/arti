# Spec Schema & VFS Guide

Canonical reference for `spec-meta.json` and `spec/index.ts` consumed by `workbench/SpecWorkbench.tsx`.

## TypeScript Schema

```ts
export type SpecKind = "prd" | "rfc" | "tech-spec" | "adr";
export type SpecStatus = "draft" | "in-review" | "approved" | "implemented" | "superseded";
export type DecisionStatus = "proposed" | "accepted" | "rejected" | "superseded";
export type CommentStatus = "open" | "working" | "resolved";
export type PhaseStatus = "todo" | "in-progress" | "in-review" | "done" | "blocked";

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

export interface SpecPhaseLink {
  label: string;              // e.g. "PR #142 Walkthrough", "Linear Ticket"
  url: string;                // Arti review/diagram/mockup URL, PR, or ticket URL
  kind?: "pr" | "ticket" | "review" | "diagram" | "mockup" | "doc";
}

export interface SpecPhase {
  id: string;                 // Stable phase ID, e.g. "phase-1" or "P1"
  title: string;              // Concise phase title, e.g. "DLQ Schema & Persistence"
  status: PhaseStatus;        // "todo" -> "in-progress" -> "in-review" -> "done" (or "blocked")
  summary?: string;           // Scope and deliverables for this phase
  owner?: string;             // Engineer or team owning execution
  ticket?: string;            // Issue key, e.g. "ENG-412"
  ticketUrl?: string;         // Direct URL to the tracking ticket
  prUrl?: string;             // Primary PR URL implementing this phase
  links?: SpecPhaseLink[];    // Additional links (e.g. arti:reviews walkthrough URL)
  completedAt?: string;       // ISO-8601 date or timestamp when marked "done"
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
  phases?: SpecPhase[];       // Optional phased rollout & completion ticket tracker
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
  "comments": [],
  "phases": [
    {
      "id": "phase-1",
      "title": "DLQ Schema & Worker Persistence",
      "status": "done",
      "summary": "Add Postgres DLQ table with 14-day TTL, RLS policies, and retry worker dead-lettering.",
      "owner": "@platform-eng",
      "ticket": "ENG-412",
      "ticketUrl": "https://linear.app/acme/issue/ENG-412",
      "prUrl": "https://github.com/acme/webhooks/pull/142",
      "links": [
        { "label": "PR #142 Walkthrough", "url": "https://arti.local/a/rev-142", "kind": "review" }
      ],
      "completedAt": "2026-04-14T16:30:00Z"
    },
    {
      "id": "phase-2",
      "title": "Tenant-Scoped Replay API & Rate Limits",
      "status": "in-progress",
      "summary": "Implement cursor-paginated bulk replay endpoint (500/req cap) and integration tests.",
      "owner": "@platform-eng",
      "ticket": "ENG-418",
      "ticketUrl": "https://linear.app/acme/issue/ENG-418"
    }
  ]
}
```
