# Arti Specs

Specification documents for **arti** — an open-source, self-hostable-first, agent-agnostic artifact platform — organized using the GitHub spec-kit layout.

Each numbered folder is a self-contained spec (`spec.md` + `plan.md` + domain specs + `tasks.md` + supporting docs) that can be implemented across one or more sessions.

| # | Spec | Status |
|---|------|--------|
| [001](./001-arti-mvp/spec.md) | Arti MVP — open-source, agent-agnostic artifact platform | Draft |

## Reading order

For someone new to the project, read in this order:

1. `001-arti-mvp/spec.md` — product vision, non-negotiable principles, functional requirements (`FR-01`–`FR-12`), and acceptance outcomes
2. `001-arti-mvp/plan.md` — monorepo architecture, stack, domain entities, data flow, and phased roadmap (Phases 00–14)
3. `001-arti-mvp/rendering.md` — artifact type registry, VFS compilation, React/shadcn runtime, renderers, SSE streaming, and inspector contracts
4. `001-arti-mvp/security.md` — threat model, isolated preview origin, CSP matrix, dual auth modes, OAuth 2.1, and headless inspector hardening
5. `001-arti-mvp/design.md` — Web Studio, Share Viewer, Version Diff, Settings, and MCP Apps inline viewer UX
6. `001-arti-mvp/data-model.md` — Drizzle schema, content-addressed blobs, versioning, and tenancy relationships *(added in Phase 00/01)*
7. `001-arti-mvp/contracts/` — OpenAPI REST, SSE, MCP tool/resource, and CLI JSON contracts *(added in Phase 00/02)*
8. `001-arti-mvp/tasks.md` — phased implementation checklist *(Phases 00–14)*
9. `001-arti-mvp/quickstart.md` — local development and self-hosting setup

## How to add a new spec

1. Copy the structure of `001-arti-mvp/`
2. Increment the number (`002-...`)
3. Add a row to the table above
