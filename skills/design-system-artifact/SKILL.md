---
name: design-system-artifact
description: >-
  Create, iterate on, and extract interactive UI/UX design systems and screen
  mockups as multi-file Arti React artifacts with W3C DTCG tokens, light/dark
  theming, responsive @container viewports, interactive scenarios, and
  production extraction guides. Use when designing new interfaces, prototyping
  screens or component kits, iterating on visual mockups, or extracting an
  approved Arti design-system artifact into a target codebase.
license: MIT
compatibility: >-
  Works with Arti MCP tools (preferred), @arti/cli (arti pull/create/validate),
  or curl against ARTI_API_URL.
metadata:
  package: "@arti/skills"
  spec-version: "1"
---

# Design System Artifact — Create, Iterate & Extract

Build self-contained, interactive UI/UX design systems and screen prototypes as multi-file Arti React artifacts (`application/vnd.arti.react`) structured for clean, zero-friction extraction into production repositories.

## Canonical Multi-File VFS Contract

Every file in the artifact VFS MUST use extensions in `[.tsx, .ts, .css, .json]` (zero `.md` files). Separate production-extractable code from disposable showcase chrome:

| Layer | VFS Paths | Purpose |
| --- | --- | --- |
| **Extractable** | `design-spec.json` | Machine-readable manifest (`extractable`, `fixtures`, `workbenchOnly`, screens, scenarios, tokens, optional `version` & `releaseNotes`). |
| **Extractable** | `tokens.json` | W3C DTCG design tokens (`$value`, `$type`) for color, typography, spacing, radius, and motion. |
| **Extractable** | `theme.css` | Pure CSS custom properties (`--ds-*`) scoped to `.ds-stage[data-ds-theme="light"\|"dark"]` + motion keyframes. **No `@import "tailwindcss"` or `@theme`.** |
| **Extractable** | `tailwind.theme.css` | Unimported Tailwind v4 `@theme` drop-in mapping `--color-*`, `--font-*`, `--radius-*` to `var(--ds-*)`. |
| **Extractable** | `components/primitives.tsx` | Domain-styled reusable primitives (`Button`, `Card`, `Badge`, `Input`, etc.). Never place under reserved `@/components/ui/*`. |
| **Extractable** | `screens/*.tsx` | 1–4 interactive, responsive screen components accepting typed props + `uiState`. |
| **Fixtures** | `data/fixtures.ts` | Realistic domain mock data and scenario presets (replaced with real data on extraction). |
| **Workbench-only** | `workbench/Workbench.tsx` | Disposable showcase shell copied verbatim from [references/workbench-template.tsx](references/workbench-template.tsx). |
| **Workbench-only** | `App.tsx` | Thin entrypoint importing `./theme.css`, `Workbench`, primitives, screens, fixtures, and `design-spec.json`. |

---

## Mode A — Create / Iterate

### Step 1 — Ingest Context & Lock Direction

Gather inputs from the user's brief, reference screenshots, or existing repo styling (`tailwind.config.*`, `globals.css`, `tokens.json`). Define an explicit brand aesthetic direction, palette polarity (light + dark), typography pairing, and target screens before writing code.

### Step 2 — Author the Design System First

Read [references/design-craft-rubric.md](references/design-craft-rubric.md) and author the foundational files before any screen:

1. `tokens.json` — W3C DTCG tokens with verified WCAG AA contrast (`>= 4.5:1` body, `>= 3:1` UI/large) in both light and dark modes.
2. `theme.css` — pure CSS custom properties (`--ds-*`) on `.ds-stage[data-ds-theme="light"]` and `.ds-stage[data-ds-theme="dark"]`, plus purposeful micro-animation keyframes with `@media (prefers-reduced-motion: reduce)` and `[data-ds-motion="reduced"]` fallbacks. Never include `@import "tailwindcss"` or `@theme`.
3. `tailwind.theme.css` — standalone, unimported Tailwind v4 `@theme` block mirroring `theme.css` for one-step extraction.
4. `components/primitives.tsx` — crisp, accessible UI primitives styled with `var(--ds-*)` tokens and optional `data-inspect` attributes. Never create files under `@/components/ui/*`.

### Step 3 — Build 1–4 Interactive, Animated Screens

Create `screens/<ScreenName>.tsx` and `data/fixtures.ts`:

- **Responsive reflow:** Use Tailwind v4 container queries (`@sm:`, `@md:`, `@lg:`) inside screens instead of viewport media queries so `390px` / `768px` / `1440px` workbench frames reflow accurately.
- **Token-driven styling:** Reference `var(--ds-*)` via Tailwind arbitrary values or utility classes; avoid hardcoded hex colors.
- **Interactive scenarios & states:** Support `uiState` (`"default" | "loading" | "empty" | "error"`) plus 2–4 realistic interactive scenarios (tabs, filters, drawers/modals, simulated submit → toast) with local React state and reduced-motion-safe micro-animations.
- **Inspectability:** Annotate key layout regions and primitives with `data-inspect="<token-or-component>"` for the workbench inspector overlay.
- **Sandbox invariant:** Zero runtime `fetch()` (`connect-src 'none'`), no external CSS `<link>`, and no nested `<iframe>`.

### Step 4 — Wire Workbench, Entrypoint & Manifest

1. Copy [references/workbench-template.tsx](references/workbench-template.tsx) verbatim to `workbench/Workbench.tsx`. It includes:
   - **Live Preview (Presentation) Mode:** Click **Live Preview** or press `p` / `Cmd+Shift+P` (or append `?preview=live` to any `/s/:slug`, `/embed/:slug?chrome=none`, or `/a/:id` URL) to hide all Workbench chrome and walk through screens full-bleed like a live website (`Esc` exits).
   - **Live Scenario Switcher & Creator Modal:** Press `Cmd/Ctrl+K` or `Shift+S` (in either Workbench or Live Preview mode) to search/switch scenarios, capture the current view into a new custom scenario, copy scenario JSON, or copy direct deep-link query params (`?preview=live&scenario=<id>`, `?screen=<id>&uiState=<default|loading|empty|error>&mockupTheme=light|dark`).
2. Write `design-spec.json` declaring `extractable`, `fixtures`, `workbenchOnly`, screens, scenarios, token groups, and optional `version` / `releaseNotes` (`DesignSystemSpec`).
3. Write `App.tsx` importing `./theme.css`, `Workbench`, your screens, primitives showcase, and `design-spec.json`.

### Step 5 — Validate, Create / Update & Inspect

1. Call `validate_artifact` (`mimeType: "application/vnd.arti.react"`, `entrypoint: "App.tsx"`, `files: [...]`) to confirm zero TypeScript, JSX, or CSS errors.
2. Call `create_artifact` (new mockup) or `update_artifact` with `upsertFiles` (fast targeted iteration without resending unchanged files; bump `version` and prepend a `releaseNotes` entry in `design-spec.json` on revisions).
3. Call `inspect_artifact` if available to catch blank renders, runtime exceptions, or horizontal overflow across viewports (fix up to 3 iterations).
4. **Never call `publish_artifact`** unless the user explicitly asks for a public or unlisted shareable link.

---

## Mode B — Extract / Implement into Target Repo

### Step 1 — Fetch All VFS Files

Retrieve the complete artifact file tree using the best available interface:

- **MCP (Preferred):** `get_artifact({ id, includeContent: true })`
- **CLI:** `arti pull <artifact-id> /tmp/arti-design-extract`
- **Script / Public Share URL:**
  ```bash
  bash scripts/extract-artifact.sh "<artifact-id-or-share-url>" --out /tmp/arti-design-extract
  ```

### Step 2 — Read `design-spec.json` & Strip Workbench Chrome

Inspect `design-spec.json` and **skip all `workbenchOnly` files** (`App.tsx`, `workbench/*`). Only port files listed under `extractable` (and use `data/fixtures.ts` solely as a typed reference for real data contracts).

### Step 3 — Map Tokens into the Target Stack

Follow [references/extraction-guide.md](references/extraction-guide.md) to map `tokens.json`, `theme.css`, and `tailwind.theme.css` into the target repository's stack (Tailwind v4, Tailwind v3, shadcn/ui, or plain CSS variables), unwrapping `.ds-stage[data-ds-theme]` into `:root` / `.dark`.

### Step 4 — Port Primitives & Screens, Then Verify

1. Reconcile `components/primitives.tsx` with the repo's existing UI kit (reuse existing components where equivalent; extract only net-new primitives or theme overrides).
2. Port `screens/*.tsx` into the repo's routes/pages, stripping `data-inspect` attributes, replacing `data/fixtures.ts` imports with real typed props/hooks/queries, and converting `@sm:`/`@md:`/`@lg:` to viewport breakpoints (`sm:`/`md:`/`lg:`) where appropriate.
3. Run the target repo's typecheck, lint, and build commands to verify a clean integration.

---

## Reference Index

- [references/design-craft-rubric.md](references/design-craft-rubric.md) — Visual craft, anti-slop checklist, interactive scenarios, motion craft, Arti runtime guardrails, and `tokens.json` / `design-spec.json` schemas.
- [references/extraction-guide.md](references/extraction-guide.md) — Token mapping matrix (Tailwind v4, Tailwind v3, shadcn/ui, Plain CSS) and showcase-stripping checklist.
- [references/workbench-template.tsx](references/workbench-template.tsx) — Reusable interactive workbench shell (copy verbatim to `workbench/Workbench.tsx`).
- [scripts/extract-artifact.sh](scripts/extract-artifact.sh) — Fetch VFS files via `arti pull` or `curl` (authenticated or public share URL) and print a JSON manifest summary.
