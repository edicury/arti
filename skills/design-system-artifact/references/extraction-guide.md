# Extraction Guide — Artifact to Production Codebase

Use this guide in **Mode B (Extract / Implement)** to port an approved Arti design-system artifact cleanly into a target repository without leaking showcase chrome.

## 1. Token Mapping Matrix

| Target Stack | Source Files | Integration Path |
| --- | --- | --- |
| **Tailwind v4** | `theme.css` + `tailwind.theme.css` | Unwrap `theme.css` into `:root` / `.dark` in your main CSS file, then paste the `@theme { ... }` block from `tailwind.theme.css` directly below `@import "tailwindcss";`. |
| **Tailwind v3** | `theme.css` + `tokens.json` | Unwrap `theme.css` into `globals.css` (`:root` / `.dark`), then map `--ds-*` variables under `theme.extend` (`colors`, `fontFamily`, `borderRadius`) in `tailwind.config.{js,ts}`. |
| **shadcn/ui** | `theme.css` + `tokens.json` | Map `--ds-*` tokens onto shadcn semantic variables (`--background`, `--card`, `--foreground`, `--primary`, `--border`, `--radius`) in `:root` / `.dark`; keep extra domain `--ds-*` tokens alongside. |
| **Plain CSS Variables** | `theme.css` (+ `tokens.json`) | Import unwrapped `theme.css` at app root and consume `var(--ds-*)` in CSS Modules/vanilla CSS. Optionally feed `tokens.json` (W3C DTCG) into Style Dictionary. |

## 2. Unwrapping `theme.css` (`ds-stage` → `:root` / `.dark`)

Replace the workbench-scoped selectors:

```css
/* Before (Arti workbench) */
.ds-stage[data-ds-theme="light"] { --ds-bg-canvas: #FAF9F6; --ds-text-primary: #141413; }
.ds-stage[data-ds-theme="dark"]  { --ds-bg-canvas: #111110; --ds-text-primary: #F5F4F0; }

/* After (Production app) */
:root { --ds-bg-canvas: #FAF9F6; --ds-text-primary: #141413; }
.dark { --ds-bg-canvas: #111110; --ds-text-primary: #F5F4F0; }
```

### Stack-Specific Token Snippets

**Tailwind v4 (`app.css`):**
```css
@import "tailwindcss";
/* Unwrapped :root / .dark variables from theme.css here */
@theme {
  --color-canvas: var(--ds-bg-canvas);
  --color-surface: var(--ds-bg-surface);
  --color-accent: var(--ds-accent-primary);
  --radius-md: var(--ds-radius-md);
}
```

**Tailwind v3 (`tailwind.config.ts`):**
```ts
export default {
  theme: {
    extend: {
      colors: { canvas: "var(--ds-bg-canvas)", surface: "var(--ds-bg-surface)", accent: "var(--ds-accent-primary)" },
      borderRadius: { md: "var(--ds-radius-md)" },
    },
  },
};
```

**shadcn/ui (`globals.css`):**
```css
:root {
  --background: var(--ds-bg-canvas);
  --card: var(--ds-bg-surface);
  --foreground: var(--ds-text-primary);
  --muted-foreground: var(--ds-text-muted);
  --primary: var(--ds-accent-primary);
  --primary-foreground: var(--ds-accent-on-primary);
  --border: var(--ds-border-subtle);
  --radius: var(--ds-radius-md);
}
```

## 3. Showcase-Stripping Checklist

Verify every item before finalizing the extraction:

- [ ] **Skip `workbenchOnly` files:** Never copy `App.tsx` or `workbench/Workbench.tsx` (check `design-spec.json` → `files.workbenchOnly`).
- [ ] **Unwrap `.ds-stage` selectors:** Convert `.ds-stage[data-ds-theme="light"|"dark"]` to `:root` / `.dark` (or the target repo's theme selector).
- [ ] **Simplify reduced-motion rules:** Keep `@media (prefers-reduced-motion: reduce)` and drop `.ds-stage[data-ds-motion="reduced"]` unless the app has an explicit reduced-motion toggle.
- [ ] **Strip `data-inspect` attributes:** Remove `data-inspect="..."` markers from `components/primitives.tsx` and `screens/*.tsx`.
- [ ] **Replace `data/fixtures.ts` with real data:** Do not ship `data/fixtures.ts` into production. Wire screen props to real typed domain models, hooks, loaders, or server queries, mapping `uiState` (`loading`, `empty`, `error`) to real async states.
- [ ] **Audit `@container` breakpoints:** Keep `@sm:`/`@md:`/`@lg:` (with an ancestor `@container`) for embedded widgets/cards/split-panes; swap to viewport breakpoints (`sm:`/`md:`/`lg:`) for full-page routes or Tailwind v3 repos without `@tailwindcss/container-queries`.
- [ ] **Reconcile `components/primitives.tsx`:** Compare each primitive (`Button`, `Card`, `Badge`, `Input`, `Dialog`, `Toast`) against the repo's existing UI kit (`@/components/ui/*`, etc.). Reuse existing components via theme tokens/variants; extract only net-new domain primitives.
- [ ] **Verify build health:** Run the target repo's `typecheck`, `lint`, and `build` commands, and spot-check light + dark modes across mobile (`390px`), tablet (`768px`), and desktop (`1440px`).
