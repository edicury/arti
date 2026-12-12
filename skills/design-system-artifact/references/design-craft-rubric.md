# Design Craft Rubric & Arti Runtime Guardrails

Use this rubric before authoring `tokens.json`, `theme.css`, `components/primitives.tsx`, and `screens/*.tsx`.

## 1. Visual Craft & Anti-Slop Checklist

- **Explicit brand aesthetic direction:** Commit to a clear visual point of view (e.g., editorial warm paper, Swiss grid utility, industrial telemetry, tactile consumer craft) and reflect it consistently across typography, radii, elevation, and density.
- **Zero generic AI slop:** Avoid default purple-indigo gradients, neon cyan-on-slate glassmorphism, gratuitous glowing orbs, and uniform rainbow icon badges unless explicitly requested by the brand.
- **Real domain copy:** Write realistic product names, metrics, timestamps, error messages, and microcopy. Never use `Lorem ipsum`, `Acme Corp`, `Test User`, or `Item 1 / Item 2`.
- **WCAG AA contrast in both themes:** Verify `>= 4.5:1` contrast for body text and `>= 3:1` for large text (`>= 18px` bold / `>= 24px`) and interactive UI boundaries in **both** `light` and `dark` modes.
- **Hierarchy & rhythm:** Establish clear primary/secondary/muted text tiers, deliberate whitespace, aligned baselines, and tabular numerals (`tabular-nums`) for metrics and tables.

## 2. Interactive Scenarios & Motion Craft

- **2–4 realistic scenarios per mockup:** Declare named scenarios in `design-spec.json` and wire them in `data/fixtures.ts` (e.g., *Happy Path*, *Empty First Run*, *Error Recovery*, *Power-User / High-Density Flow*).
- **Working local state:** Every screen must feel alive without a backend—implement interactive tabs, search/filter pills, selectable rows, slide-over drawers or modals, inline validation, and simulated submit actions that trigger a confirmation toast.
- **All four `uiState` modes:** Every screen accepts `uiState: "default" | "loading" | "empty" | "error"` with tailored skeleton shimmers, helpful empty states with primary CTAs, and actionable error recovery banners.
- **Purposeful micro-animations in `theme.css`:**
  - Screen entrance fade-slide (`160ms–220ms`, `cubic-bezier(0.22, 1, 0.36, 1)`).
  - Skeleton shimmer (`1.4s` linear gradient sweep).
  - Drawer/modal entrance and backdrop fade.
  - Tactile button press (`active:scale-[0.98]`) and smooth progress/meter width transitions.
- **Reduced motion safety:** Always gate animations with both `@media (prefers-reduced-motion: reduce)` and `.ds-stage[data-ds-motion="reduced"]`:
  ```css
  @media (prefers-reduced-motion: reduce) {
    .ds-stage *, .ds-stage *::before, .ds-stage *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
  .ds-stage[data-ds-motion="reduced"] *,
  .ds-stage[data-ds-motion="reduced"] *::before,
  .ds-stage[data-ds-motion="reduced"] *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
  ```

## 3. Arti Runtime Guardrails

- **Pure CSS variables in `theme.css`:** Arti injects Tailwind v4 in the preview runtime. **Never** write `@import "tailwindcss";` or `@theme { ... }` inside `theme.css`. Put Tailwind v4 `@theme` mappings in a separate, unimported `tailwind.theme.css` file solely for extraction.
- **Container queries over viewport media queries:** Wrap screen roots in `@container` (handled by `Workbench.tsx`) and use `@sm:`, `@md:`, `@lg:` inside `screens/*.tsx` so `390px` (Mobile), `768px` (Tablet), and `1440px` (Desktop) preview frames reflow accurately.
- **Never shadow `@/components/ui/*`:** Arti reserves `@/components/ui/*` for its built-in runtime kit. Author all custom design-system primitives in `components/primitives.tsx` (or `components/*.tsx`).
- **Strict sandbox invariants:** Preview iframes enforce `connect-src 'none'`. Never call `fetch()`, load external `<link rel="stylesheet">`, embed remote images that break offline (prefer crisp inline SVG or CSS gradients/data URIs), or render nested `<iframe>` elements.
- **Allowed VFS extensions only:** Every file must end in `.tsx`, `.ts`, `.css`, or `.json` (never `.md`).

## 4. Minimal Schema Examples

### W3C DTCG `tokens.json`

```json
{
  "$schema": "https://design-tokens.github.io/community-group/format/",
  "color": {
    "bg": { "canvas": { "$type": "color", "$value": "#FAF9F6" }, "surface": { "$type": "color", "$value": "#FFFFFF" } },
    "text": { "primary": { "$type": "color", "$value": "#141413" }, "muted": { "$type": "color", "$value": "#5C5B57" } },
    "accent": { "primary": { "$type": "color", "$value": "#0F766E" }, "onPrimary": { "$type": "color", "$value": "#FFFFFF" } }
  },
  "radius": { "sm": { "$type": "dimension", "$value": "6px" }, "md": { "$type": "dimension", "$value": "10px" } },
  "font": { "sans": { "$type": "fontFamily", "$value": "Inter, system-ui, sans-serif" } }
}
```

### `design-spec.json`

```json
{
  "specVersion": "1",
  "name": "Meridian Ledger",
  "version": "1.0.0",
  "aesthetic": "Warm editorial finance — alabaster paper, deep pine accent, tabular numerals",
  "releaseNotes": [
    {
      "version": "1.0.0",
      "date": "2026-04-17",
      "summary": "Initial Meridian Ledger design system and Account Overview mockup.",
      "changes": ["Added W3C DTCG light/dark tokens", "Built Account Overview with 3 scenarios"],
      "breaking": []
    }
  ],
  "files": {
    "extractable": [
      "design-spec.json", "tokens.json", "theme.css", "tailwind.theme.css",
      "components/primitives.tsx", "screens/OverviewScreen.tsx"
    ],
    "fixtures": ["data/fixtures.ts"],
    "workbenchOnly": ["workbench/Workbench.tsx", "App.tsx"]
  },
  "screens": [{ "id": "overview", "title": "Account Overview", "file": "screens/OverviewScreen.tsx" }],
  "scenarios": [
    { "id": "happy-path", "label": "Active Portfolio", "uiState": "default" },
    { "id": "first-run", "label": "Empty First Run", "uiState": "empty" },
    { "id": "sync-error", "label": "Bank Sync Error", "uiState": "error" }
  ]
}
```

> **Optional versioning & release notes:** `version` (`"1.0.0"`) and `releaseNotes` (`[{ version, date?, summary, changes?, breaking? }]`) are optional.
> Bump `version` and prepend a `releaseNotes` entry when iterating via `update_artifact` so handovers carry clear change history.
