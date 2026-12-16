# Arti React Runtime, Libraries, UI Kit & Sandbox CSP

Reference for authoring `application/vnd.arti.react` and `text/mdx` artifacts. Always verify live server limits via `list_runtime_capabilities` or `arti://runtime/capabilities`.

---

## 1. Pinned React 19 & `esm.sh` Packages (`PINNED_PACKAGES`)

The Arti compiler builds a browser `<script type="importmap">` pinned to a single React `19.1.0` instance (`?deps=react@19.1.0,react-dom@19.1.0`) served via `https://esm.sh`:

| Package / Specifier | Pinned Version | Notes |
|---|---|---|
| `react` | `19.1.0` | Always mapped in import map |
| `react/jsx-runtime` | `19.1.0` | Automatic JSX runtime |
| `react/jsx-dev-runtime` | `19.1.0` | Dev JSX runtime |
| `react-dom` | `19.1.0` | Core DOM renderer |
| `react-dom/client` | `19.1.0` | `createRoot` entry |
| `lucide-react` | `0.511.0` | Icon library (`import { Check, Plus } from "lucide-react"`) |
| `recharts` | `2.15.3` | Responsive React charts (`ResponsiveContainer`, `BarChart`, `LineChart`, etc.) |
| `clsx` | `2.1.1` | Conditional class joining |
| `tailwind-merge` | `3.3.0` | Tailwind class deduplication |
| `framer-motion` | `12.12.1` | Animations and transitions |
| `date-fns` | `4.1.0` | Date formatting and math |
| `d3` | `7.9.0` | Low-level data visualization utilities |

- **Other npm packages:** Bare imports not in `PINNED_PACKAGES` resolve automatically via `https://esm.sh/<pkg>?deps=react@19.1.0,react-dom@19.1.0` unless blocked by server allowlist/denylist.
- **Local VFS imports:** Relative paths (`./Component`, `../data`) and `@/...` (other than `@/components/ui/*` and `@/lib/utils`) resolve inside the artifact's multi-file VFS map.

---

## 2. Built-in Virtual UI Kit (22 `@/components/ui/*` + `@/lib/utils`)

Zero-CDN, self-contained shadcn/ui-compatible components served locally at `/_arti/ui/<name>.js`.

- **Utility:** `@/lib/utils` → exports `cn(...inputs)`.
- **All 22 `@/components/ui/*` modules:**

| Module Import | Key Exports |
|---|---|
| `@/components/ui/accordion` | `Accordion`, `AccordionItem`, `AccordionTrigger`, `AccordionContent` |
| `@/components/ui/alert` | `Alert`, `AlertTitle`, `AlertDescription` |
| `@/components/ui/avatar` | `Avatar`, `AvatarImage`, `AvatarFallback` |
| `@/components/ui/badge` | `Badge`, `badgeVariants` |
| `@/components/ui/button` | `Button`, `buttonVariants` |
| `@/components/ui/card` | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` |
| `@/components/ui/checkbox` | `Checkbox` |
| `@/components/ui/dialog` | `Dialog`, `DialogTrigger`, `DialogPortal`, `DialogOverlay`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`, `DialogClose` |
| `@/components/ui/dropdown-menu` | `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`, `DropdownMenuGroup`, `DropdownMenuShortcut` |
| `@/components/ui/input` | `Input` |
| `@/components/ui/label` | `Label` |
| `@/components/ui/progress` | `Progress` |
| `@/components/ui/scroll-area` | `ScrollArea`, `ScrollBar` |
| `@/components/ui/select` | `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem`, `SelectGroup`, `SelectLabel`, `SelectSeparator` |
| `@/components/ui/separator` | `Separator` |
| `@/components/ui/sheet` | `Sheet`, `SheetTrigger`, `SheetContent`, `SheetHeader`, `SheetFooter`, `SheetTitle`, `SheetDescription`, `SheetClose` |
| `@/components/ui/slider` | `Slider` |
| `@/components/ui/switch` | `Switch` |
| `@/components/ui/table` | `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableHead`, `TableRow`, `TableCell`, `TableCaption` |
| `@/components/ui/tabs` | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` |
| `@/components/ui/textarea` | `Textarea` |
| `@/components/ui/tooltip` | `TooltipProvider`, `Tooltip`, `TooltipTrigger`, `TooltipContent` |

---

## 3. Tailwind v4 & Semantic Theme Tokens

The preview shell loads `@tailwindcss/browser@4` and injects `SHADCN_THEME_CSS` with automatic light/dark synchronization via `.dark` and `[data-theme="dark"]`:

- **Surfaces & text:** `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`
- **Brand & state:** `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`
- **Chrome & geometry:** `--border`, `--input`, `--ring`, `--radius` (`0.625rem`)
- **Charts:** `--chart-1`, `--chart-2`, `--chart-3`, `--chart-4`, `--chart-5`

Use Tailwind semantic utilities (`bg-background`, `text-foreground`, `bg-card`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-primary-foreground`) instead of hardcoded hex colors so both themes stay readable.

---

## 4. Sandbox CSP & Platform Limits

Artifacts render on an isolated preview origin with strict security headers:

- **CSP directives:**
  - `default-src 'none'`, `form-action 'none'`, `object-src 'none'`, `base-uri 'none'` (`base-uri 'self'` for `text/html` so relative VFS `<script src="app.js">` and `<link href="styles.css">` resolve via `<base>`).
  - `connect-src 'none'` for `application/vnd.arti.react`, `text/mdx`, `text/html`, and `application/vnd.arti.vega-lite` — **outbound `fetch()` / `XMLHttpRequest` / `WebSocket` calls are blocked**. Embed sample data or accept local user input instead.
  - `script-src`:
    - `text/html`: `'self' 'unsafe-inline' blob: https://esm.sh https://cdn.jsdelivr.net` — **full inline `<script>`, `<script type="module">`, inline `onclick="..."` handlers, local VFS scripts, and CDN libraries (`jsdelivr` / `esm.sh`) are supported** (no need for CSS-only radio-button hacks).
    - React/MDX: nonce-gated inline shell + `'self'`, `https://esm.sh`, `https://cdn.jsdelivr.net`, `blob:`.
    - All other renderers (Markdown, SVG, Mermaid, CSV, JSON, Slides): strict per-request `'nonce-...'`.
  - `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob: https:`, `font-src 'self' data: https:`.
- **Other security headers:** `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`.
- **Iframe sandbox:** `allow-scripts allow-forms allow-downloads` (never `allow-same-origin` when sharing a registrable domain).
- **Default payload limits:** Max `5 MB` per React/HTML/JSON artifact (`10 MB` CSV, `2 MB` SVG/Markdown/MDX/Code/Vega-Lite/Slides, `512 KB` Mermaid) and up to `100` files per version.
