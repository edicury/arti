# ADR-0006: Canonical Artifact MIME Type Registry

- **Status:** Accepted
- **Date:** 2026-12-11
- **Phase:** 00

## Context

`arti` accepts artifacts from REST clients, MCP servers, CLI scripts, and the Web Studio across UI apps, documents, diagrams, code snippets, datasets, and slide decks. Allowing free-form MIME strings or ad-hoc type aliases leads to inconsistent validation, ambiguous default entrypoints, mismatched CSP policies, and broken export pipelines.

## Decision

1. **Canonical 11-Type Registry (`packages/shared/src/mime.ts`):** Define a single authoritative `ARTIFACT_MIME_TYPES` const tuple, TypeScript union `ArtifactMimeType`, Zod enum `artifactMimeTypeSchema`, and `isArtifactMimeType()` type guard shared across all packages and apps:

| Artifact Type | Default Entrypoint | Primary Renderer | Interactive |
|---|---|---|---|
| `application/vnd.arti.react` | `App.tsx` | `packages/compiler` + React 19 + Tailwind v4 | Yes |
| `text/html` | `index.html` | Direct sandboxed HTML/CSS/JS + bridge shim | Yes |
| `image/svg+xml` | `diagram.svg` | DOMPurify static SVG (default) or sandboxed interactive SVG | Optional |
| `text/vnd.mermaid` | `diagram.mmd` | Mermaid (`securityLevel: 'strict'`) + pan/zoom | Pan/Zoom |
| `text/markdown` | `README.md` | `remark`/`rehype` + GFM + KaTeX + Shiki + `rehype-sanitize` | Links/TOC |
| `text/mdx` | `doc.mdx` | `@mdx-js/mdx` → `packages/compiler` React 19 + KaTeX + Shiki | Yes |
| `text/code` | `main.<ext>` | Shiki / CodeMirror read-only viewer + line anchors | Copy/Search |
| `text/csv` | `data.csv` | Virtualized TanStack Table + Recharts auto-charting | Yes |
| `application/json` | `data.json` | Virtualized JSON tree/table + Recharts auto-charting | Yes |
| `application/vnd.arti.vega-lite` | `chart.vl.json` | `vega-embed` / Vega-Lite v5 schema-validated visualization | Yes |
| `text/vnd.slides` | `slides.md` | Markdown/React slide deck, presenter mode, speaker notes | Yes |

2. **Explicit Type & Default Entrypoint Resolution:** Every artifact declares exactly one primary `type` from `ARTIFACT_MIME_TYPES`. When `entrypoint` is omitted on creation, `apps/api` resolves the canonical default entrypoint for that type (or the sole file for `text/code`).
3. **Exhaustive Dispatch:** Renderer selection in `apps/preview`, CSP policy lookup (ADR-0004), and export format capability checks switch exhaustively over `ArtifactMimeType` so adding a new type triggers compile-time TypeScript errors until every layer handles it.

## Consequences

- **Positive:** One source of truth drives OpenAPI schemas, MCP tool schemas, CLI validation, preview dispatch, and CSP selection; zero drift between client and server contracts.
- **Negative:** Introducing an additional artifact type requires updating `packages/shared`, CSP rules, renderer dispatch, and golden rendering tests together.

## Invariants

1. `ARTIFACT_MIME_TYPES` in `packages/shared/src/mime.ts` contains the exact 11 canonical types and is the sole source of truth for validation across REST, MCP, CLI, Preview, and Studio.
2. Unrecognized MIME types are rejected at API/MCP/CLI boundaries with `VALIDATION_ERROR`.
3. `apps/preview` renderer dispatch and CSP policy lookup are exhaustively typed against `ArtifactMimeType` with no silent fallback to `text/html`.
4. Static `image/svg+xml`, `text/markdown`, and `text/vnd.mermaid` always apply sanitization/strict security settings before rendering.
