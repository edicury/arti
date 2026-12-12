# Phase 06 — Data and slides renderers

**Status:** ✅ COMPLETE
**Dependencies:** 04 (Sandboxed preview origin and core renderers), 05 (React/TSX compiler and shadcn runtime).
**Type:** Shared data/slide parsers (`packages/shared`) and preview renderers in `apps/preview` completing all 11 canonical artifact MIME types (`text/csv`, `application/json`, `application/vnd.arti.vega-lite`, `text/vnd.slides`).
**Execution:** main thread = shared parsers/validators + `text/csv` & `application/json` interactive renderers; subagent A = `application/vnd.arti.vega-lite` chart renderer + `text/vnd.slides` Markdown presentation renderer + unit/DOM tests.

## Scope
- **`text/csv` interactive data grid renderer**:
  - Parses CSV/TSV via PapaParse with automatic delimiter detection, header detection, and malformed-row warning banner.
  - Virtualized data table (`@tanstack/react-table` + `@tanstack/react-virtual`) handling 50k+ rows smoothly without freezing the browser.
  - Column sorting, global search, per-column type inference (`number`, `boolean`, `date`, `string`), quick column summary stats popover (row count, non-null count, distinct count, min/max/mean for numerics), and CSV / JSON download buttons.
- **`application/json` structured inspector renderer**:
  - Collapsible virtualized JSON tree view with type-colored primitives, array/object item counts, expand-all/collapse-all depth controls, key/value search, and JSONPath filter.
  - Click-to-copy JSONPath or formatted value, raw formatted view toggle, and safe payload guards (auto-collapse past depth 4 for large documents > 1 MB).
  - Clean parse-error overlay showing line/column for invalid JSON.
- **`application/vnd.arti.vega-lite` declarative chart renderer**:
  - Validates JSON spec against Vega-Lite v5 structure before mounting with `vega-embed` (`vega`, `vega-lite`, `vega-embed`).
  - Automatic dark/light theme config synchronized with `arti:set-theme` (axes, labels, gridlines, legend, background).
  - Responsive container width, interactive hover tooltips, and toolbar actions for SVG/PNG export (also wired to `arti:request-export` bridge command).
  - External data URL loading disabled by default unless `ALLOW_VEGA_EXTERNAL_DATA=true` (CSP-enforced).
- **`text/vnd.slides` Markdown presentation deck renderer**:
  - Splits slides on `---` horizontal rule; parses optional YAML frontmatter (`title`, `theme`, `aspectRatio: 16:9 | 4:3`, `paginate: true`) and per-slide speaker notes (`<!-- Note: ... -->` or `Note:` block).
  - Full Markdown + GFM + KaTeX math + Shiki code blocks + inline Mermaid diagrams inside slides.
  - Keyboard navigation (`ArrowLeft`, `ArrowRight`, `Space`, `Home`, `End`, `F` fullscreen, `O` slide overview grid, `S` speaker-notes drawer), slide counter & progress bar, responsive aspect-ratio scaling.
  - Print/PDF stylesheet (`@media print` with `break-after: page`) so browser print or Playwright PDF produces one crisp slide per page.
- **Out of scope:** Spreadsheet editing/formulas, SQL-over-CSV DuckDB engine (post-MVP), real-time multi-presenter sync.

## Core invariants
1. **All 11 MIME types covered**: After Phase 06, every value in `ARTIFACT_MIME_TYPES` resolves to a dedicated, tested renderer in `apps/preview` (no fallback-to-raw-text placeholders).
2. **Large-payload resilience**: CSV (50k rows) and JSON (5 MB) renderers use virtualization and never block the main thread or crash the preview iframe.
3. **CSP & XSS safety**: No `eval` or unsanitized HTML injection in CSV cells, JSON values, Vega tooltips, or Markdown slides.
4. **Export bridge parity**: All 4 renderers respond cleanly to `arti:set-theme` and `arti:request-export` (`svg` / `png` / `csv` / `json` as applicable).

## Data model / API surface
- **Shared parsers (`packages/shared/src/parsers/`)**:
  - `parseSlidesDeck(markdown: string): { frontmatter: SlideFrontmatter; slides: SlideItem[] }`
  - `inferCsvColumnStats(rows: string[][], headers: string[]): ColumnStat[]`
  - `validateVegaLiteSpec(raw: string): { ok: true; spec: Record<string, unknown> } | { ok: false; error: string }`
- **Preview dispatcher (`apps/preview/src/renderers/registry.ts`)**:
  - Exhaustive `Record<ArtifactMimeType, RendererHandler>` (TypeScript compile-time exhaustiveness check guaranteeing all 11 MIME types are registered).

## Tasks
- [x] Implement `parseSlidesDeck`, `inferCsvColumnStats`, and `validateVegaLiteSpec` in `packages/shared/src/parsers/` with unit tests.
- [x] Implement `text/csv` virtualized table + stats renderer in `apps/preview`.
- [x] Implement `application/json` virtualized tree + JSONPath search + raw toggle renderer in `apps/preview`.
- [x] Implement `application/vnd.arti.vega-lite` renderer with dark/light theme sync, validation overlay, and SVG/PNG export hook.
- [x] Implement `text/vnd.slides` deck renderer with frontmatter, keyboard shortcuts, overview grid, speaker notes drawer, KaTeX/Shiki/Mermaid support, and `@media print` CSS.
- [x] Enforce compile-time exhaustive renderer registry covering all 11 `ARTIFACT_MIME_TYPES` in `apps/preview`.
- [x] Write unit & integration tests for all 4 renderers (CSV delimiter/stats, JSON invalid syntax & search, Vega-Lite spec validation & CSP, Slides frontmatter/split/notes, exhaustive MIME registry test).
- [x] Run verification gates and record output in `.phase-status/06.done`.

## Verification gates
- `pnpm --filter @arti/shared test`
- `pnpm --filter @arti/preview typecheck`
- `pnpm --filter @arti/preview test`
- `pnpm check:boundaries && pnpm typecheck && pnpm lint && pnpm test`
- Output recorded in `.phase-status/06.done`.
