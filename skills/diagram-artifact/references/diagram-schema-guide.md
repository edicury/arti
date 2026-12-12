# Diagram Schema & Layout Guide

Canonical reference for `diagram.json` consumed by `canvas/DiagramCanvas.tsx`.

## TypeScript Schema

```ts
export type DiagramKind = "architecture" | "flowchart" | "sequence" | "erd" | "mindmap" | "freeform";
export type DiagramDirection = "LR" | "TD";
export type DiagramNodeType = "rect" | "rounded" | "pill" | "diamond" | "cylinder" | "group" | "sticky" | "text";
export type DiagramColor = "slate" | "blue" | "indigo" | "emerald" | "amber" | "rose" | "violet" | "cyan";

export interface StickyReply {
  author: "human" | "agent";
  text: string;
  at: string; // ISO-8601 timestamp
}

export interface DiagramNode {
  id: string;
  type: DiagramNodeType;
  label: string;
  subtitle?: string;
  x?: number;               // Omit for auto-layout or smart neighbor placement
  y?: number;
  w?: number;               // Optional explicit size (defaults by node type)
  h?: number;
  color?: DiagramColor;
  parentId?: string;        // Enclosing group node id
  anchorId?: string;        // Related node id (for @agent stickies & smart placement)
  locked?: boolean;         // When true, agent must not move or alter position
  author?: "human" | "agent";
  resolved?: boolean;       // For @agent stickies: true once addressed
  replies?: StickyReply[];  // Threaded human <-> agent replies
  meta?: Record<string, string>;
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label?: string;           // Concise verb or protocol (e.g. "HTTPS", "SQL")
  style?: "solid" | "dashed" | "dotted";
  bidirectional?: boolean;
  color?: DiagramColor;
}

export interface DiagramDocument {
  version: 1;
  title: string;
  subtitle?: string;
  kind: DiagramKind;
  direction?: DiagramDirection; // Default: "LR"
  theme?: "light" | "dark";
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}
```

## Semantic Color Palette

| Color | Semantic Role | Typical Nodes |
| --- | --- | --- |
| `blue` | Entrypoints & clients | Web app, mobile, API gateway, CDN |
| `indigo` | Core compute & services | Backend API, microservices, workers |
| `emerald` | Data stores & persistence | Postgres, Redis, S3, vector DB |
| `violet` | AI / ML & orchestration | LLM router, agents, workflow engine |
| `amber` | Queues, decisions & stickies | Kafka, SQS, `@agent` stickies, branches |
| `rose` | Auth, security & failure | IAM, WAF, DLQ, rate limiter, alerts |
| `cyan` | External SaaS & webhooks | Stripe, GitHub, OAuth IdP, Slack |
| `slate` | Neutral containers & infra | VPC `group`, subnets, annotations |

## Smart Auto-Placement Rules

When `x` or `y` is omitted on a node, `DiagramCanvas` resolves coordinates automatically:

- **Initial full layout** (most nodes lack `x, y`): layered topological layout along `direction` (`LR` columns or `TD` rows), auto-sizing `group` bounds around `parentId` children.
- **Incremental co-edit placement** (existing nodes have `x, y`, new nodes omit `x, y`):
  - **Connected**: placed one grid step downstream (`+dx` in `LR`, `+dy` in `TD`) from incoming `from` neighbor (or upstream if outgoing-only).
  - **Anchored (`anchorId`)**: placed adjacent to anchor (top-right offset for `sticky`, downstream slot for nodes).
  - **Grouped (`parentId`)**: placed in the target group's next free slot, expanding group bounds if needed.
  - **Collision avoidance**: shifts along the perpendicular axis in `24px` increments until clear.

## Mermaid Export Mapping

| `DiagramNode.type` | Mermaid Shape | `DiagramEdge.style` / Container | Mermaid Syntax |
| --- | --- | --- | --- |
| `rect` | `id["label"]` | `solid` | `-->` / `<-->` |
| `rounded` | `id("label")` | `dashed` | `-.->` / `<-.->` |
| `pill` | `id(["label"])` | `dotted` | `-.->` (with label) |
| `diamond` | `id{"label"}` | `group` | `subgraph id["label"] ... end` |
| `cylinder` | `id[("label")]` | `sticky` / `text` | Omitted or `%%` comment |

## Example `diagram.json`

```json
{
  "version": 1,
  "title": "Checkout Service Architecture",
  "kind": "architecture",
  "direction": "LR",
  "nodes": [
    { "id": "grp-core", "type": "group", "label": "Core Platform", "color": "slate" },
    { "id": "client", "type": "pill", "label": "Web Client", "subtitle": "Next.js", "color": "blue" },
    { "id": "gw", "type": "rounded", "label": "API Gateway", "subtitle": "JWT + Rate Limit", "color": "rose" },
    { "id": "orders", "type": "rect", "label": "Orders Service", "subtitle": "Node.js", "color": "indigo", "parentId": "grp-core" },
    { "id": "db", "type": "cylinder", "label": "Postgres", "subtitle": "Primary", "color": "emerald", "parentId": "grp-core" },
    { "id": "stripe", "type": "rounded", "label": "Stripe API", "subtitle": "Payments", "color": "cyan" },
    { "id": "note-1", "type": "sticky", "label": "@agent add Redis idempotency cache before Stripe", "color": "amber", "anchorId": "orders", "author": "human", "resolved": false, "replies": [] }
  ],
  "edges": [
    { "id": "e1", "from": "client", "to": "gw", "label": "HTTPS" },
    { "id": "e2", "from": "gw", "to": "orders", "label": "gRPC" },
    { "id": "e3", "from": "orders", "to": "db", "label": "SQL" },
    { "id": "e4", "from": "orders", "to": "stripe", "label": "Charge", "style": "dashed" }
  ]
}
```
