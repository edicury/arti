# Web Studio, Viewer & MCP Apps UX Specification

## 1. Visual identity & design system
- **Aesthetic:** Studio-grade, quiet craft interface built with **Tailwind v4** and **shadcn/ui**. The artifact canvas is the visual hero; application chrome stays neutral, compact, and high-contrast.
- **Themes:** First-class **dark** and **light** themes (defaulting to system preference) with synchronized theme propagation to `apps/preview` via `arti:theme-sync`.
- **Typography:** Clean geometric sans-serif for UI chrome; monospace with tabular numerals for code editors, artifact IDs, version tags (`v1`, `v2`), SHA-256 hashes, and console timestamps.
- **Responsive targets:** Desktop-first Studio (split pane), fully responsive Share Viewer and Dashboard on tablet/mobile.

## 2. Navigation & routes (`apps/web`, TanStack Router)
| Route | Surface | Access |
|---|---|---|
| `/` | **Dashboard / Library** — search, filter, grid/list of artifacts with OG thumbnails | Owner (`local` or signed-in) |
| `/a/:id` | **Studio** — code/file explorer + live sandboxed preview + console + versions | Owner (read-only if viewing shared) |
| `/a/:id/v/:version` | **Studio (Pinned Version)** — inspect or restore a historical version | Owner / Permitted viewer |
| `/a/:id/diff/:from..:to` | **Version Diff** — file-level unified/split diff + visual preview toggle | Owner / Permitted viewer |
| `/s/:slug` | **Share Viewer** — distraction-free full-bleed viewer for `unlisted`/`public` links | Anyone with link |
| `/settings` | **Settings** — auth mode, API keys, MCP setup snippets, CLI/`SKILL.md`, appearance | Owner |
| `/login`, `/register` | **Auth** — sign-in, sign-up, OAuth 2.1 consent screen | Shown only in `AUTH_MODE=multi-user` |

## 3. Core surfaces

### Dashboard (`/`)
- Top bar: `arti` wordmark, global search (`⌘K`), type filter chips (React, HTML, Mermaid, Markdown, Data, Slides, SVG, Code), visibility filter, `+ New Artifact`, and Settings/Account menu.
- Artifact cards: `16:9` cached `og:image` thumbnail (with crisp type-icon fallback), title, MIME type badge, latest version pill (`v4`), visibility indicator (`Private` / `Unlisted` / `Public`), relative updated time, and quick actions (Open Studio, Copy Share Link, Fork, Delete).
- Empty state: One-click starter templates + copyable MCP (`npx @arti/mcp`), CLI (`npx @arti/cli`), and `SKILL.md` setup commands so a fresh self-host install is productive in under 60 seconds.

### Studio (`/a/:id`)
```text
┌────────────────────────────────────────────────────────────────────────────┐
│ ← arti  │ Quarterly Revenue Dashboard  [React] [v3 ▾]  ● Live  │ Share  Export │
├─────────┼──────────────────────────────────┬───────────────────────────────┤
│ Files   │ Code Editor (App.tsx)            │ Preview  [Desktop|Tab|Mob] ⟳ ⛶│
│ ▸ App   │ 1  import { Card } from "@/comp… │ ┌───────────────────────────┐ │
│   Chart │ 2  import { BarChart } from "re… │ │                           │ │
│   data  │ 3  export default function App() │ │   Isolated apps/preview   │ │
│         │ 4    return (                    │ │        <iframe>           │ │
│         │ 5      <Card className="p-6">    │ │                           │ │
│         │                                  │ └───────────────────────────┘ │
│         │                                  ├───────────────────────────────┤
│         │                                  │ Console (0 errors)  Diagnostics│
└─────────┴──────────────────────────────────┴───────────────────────────────┘
```
- **Layout modes:** Split (default), Preview-only, Code-only; resizable divider persisted in user preferences.
- **Multi-file tree:** Collapsible sidebar for multi-file artifacts; hidden by default for single-file artifacts (expandable with `+ Add file`).
- **Live preview toolbar:** Viewport presets (Full, Desktop `1280px`, Tablet `768px`, Mobile `390px`), reload preview, open preview in new tab, theme sync toggle, and fullscreen button.
- **Version selector (`v3 ▾`):** Lists immutable versions with timestamp, actor/agent label, change summary, one-click **Diff**, and **Restore as new version**.
- **Console & Diagnostics drawer:** Collapsible bottom panel displaying `arti:console` logs, `arti:runtime-error` stack traces, and `arti:compile-error` file/line links, with a **Copy Diagnostics** button formatted for pasting into any AI agent.
- **Streaming indicator:** When an agent is actively streaming over SSE, displays a calm pulsing `Streaming…` pill, streams code live into the editor, and retains the last cleanly compiled preview frame until the next valid compile.

### Share Viewer (`/s/:slug`)
- Full-bleed preview canvas occupying ≥ 95% of the viewport with minimal floating/top chrome: artifact title, type badge, pinned/latest version tag, theme toggle, **View Source** slide-over drawer, **Export** (PNG, PDF, HTML, ZIP), and **Fork / Remix** CTA.
- OpenGraph `<meta>` tags (`og:title`, `og:description`, `og:image` pointing to the generated `1200×630` thumbnail) rendered server-side or via meta proxy for rich Slack/Discord/X/Linear link cards.

### Version Diff (`/a/:id/diff/:from..:to`)
- Version pair pickers (`v1` → `v3`), changed-files sidebar (`+added`, `~modified`, `-deleted` with byte/line deltas), unified or side-by-side syntax-highlighted diff viewer, and a **Visual Compare** toggle showing both versions rendered in side-by-side preview iframes.

### Settings (`/settings`)
- **Connection & Agent Setup:** Pre-filled, copyable configuration snippets for:
  - Streamable HTTP MCP (`/mcp`)
  - Stdio MCP (`npx @arti/mcp`) for Claude Desktop, Cursor, Codex, Windsurf, Antigravity
  - Standalone CLI (`npx @arti/cli`)
  - Cross-agent skill (`npx skills add ...`)
- **API Keys (`multi-user` or `local` with key):** Create scoped Bearer keys, copy once modal, view last-used timestamp, revoke immediately.
- **Account & Security (`multi-user`):** Profile, password change, active sessions/OAuth grants with revoke.

### MCP Apps Inline Viewer (`ui://arti/viewer`, SEP-1865)
- Zero-chrome, compact embedded preview rendered directly inside MCP Apps–capable chat hosts.
- Thin footer bar (`32px` height): artifact title, version badge, console error indicator (if any), and **Open in Studio ↗** link.
- Automatically reports content height via host resize bridge (clamped to sensible min/max bounds) and inherits host light/dark theme.

## 4. Interaction, states & accessibility
- **Error states:** Compile and runtime errors render a clean, structured diagnostic card inside the preview frame (never a blank white screen) with exact file/line/message and a one-click copy action.
- **Loading states:** Subtle skeleton shimmer while blobs fetch or compile; never flash unstyled HTML.
- **Keyboard shortcuts (Studio):** `⌘S` save new version, `⌘1`/`⌘2`/`⌘3` switch Code/Split/Preview, `⌘K` command/search palette, `Esc` exit fullscreen/drawer.
- **Accessibility:** WCAG 2.1 AA contrast across dark and light themes, full keyboard navigation for all Studio/Viewer controls, `aria-label` on icon-only buttons, `aria-live="polite"` announcements for stream completion and compile errors, and non-color-only status indicators (icons + text labels for visibility and error counts).

## 5. Design implementation criteria
- Built exclusively from Tailwind v4 design tokens and `shadcn/ui` primitives in `apps/web`.
- Preview iframe communication is encapsulated in a single reusable `<ArtifactPreviewFrame />` component shared by Studio, Share Viewer, Version Diff, and `ui://arti/viewer`.
- Zero direct API calls inside presentational components; all server state flows through typed TanStack Query hooks generated from `@hono/zod-openapi` schemas.
- Visual regression snapshots cover Dashboard, Studio (split + error state), Share Viewer, Version Diff, and `ui://arti/viewer` in both dark and light themes.
