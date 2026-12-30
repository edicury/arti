import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Command,
  Copy,
  Crosshair,
  HelpCircle,
  Layers,
  Link2,
  Maximize2,
  Menu,
  Minus,
  Monitor,
  Moon,
  Play,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Sparkles,
  Sun,
  Tablet,
  Trash2,
  X,
  Zap,
  ZapOff,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ============================================================================
// Exported Contract Types
// ============================================================================

export type UiState = "default" | "loading" | "empty" | "error";
export type ViewportMode = "desktop" | "tablet" | "mobile" | "full";
export type StageTheme = "light" | "dark";
export type MotionMode = "normal" | "reduced";

export interface TokenColorEntry {
  key: string;
  cssVar: string;
  label: string;
  role: "surface" | "text" | "brand" | "semantic";
  light: string;
  dark: string;
  pairedBgKey?: string;
}

export interface TypeScaleEntry {
  name: string;
  size: string;
  lineHeight: string;
  weight: string;
  tracking?: string;
  sample: string;
  fontFamily?: "sans" | "display" | "mono";
}

export interface MotionTokenEntry {
  name: string;
  duration: string;
  easing: string;
  usage: string;
}

export interface ComponentSpec {
  id: string;
  name: string;
  category: string;
  description: string;
  tokens: string[];
  variants: string[];
  sizes?: string[];
  codeSnippet: string;
  renderPreview: (props: {
    variant: string;
    size: string;
    disabled: boolean;
    loading: boolean;
  }) => React.ReactNode;
}

export interface MockupScenario {
  id: string;
  label: string;
  description: string;
  screenId: string;
  uiState: UiState;
  theme?: StageTheme;
  badge?: string;
}

export interface ScreenProps {
  uiState: UiState;
  theme: StageTheme;
  scenarioId: string;
  onNavigate: (screenId: string) => void;
  onNotify?: (message: string) => void;
}

export interface ScreenDefinition {
  id: string;
  title: string;
  group?: string;
  route?: string;
  description?: string;
  component: React.FC<ScreenProps>;
}

export interface ReleaseNoteEntry {
  version: string;
  date?: string;
  summary: string;
  changes?: string[];
  breaking?: string[];
}

export interface DesignSystemSpec {
  name: string;
  tagline: string;
  domain: string;
  version?: string;
  releaseNotes?: ReleaseNoteEntry[];
  defaultTheme?: StageTheme;
  defaultViewport?: ViewportMode;
  artifactId?: string;
  fontStacks: {
    sans: string;
    display?: string;
    mono: string;
  };
  colors: TokenColorEntry[];
  typography: TypeScaleEntry[];
  spacing: Array<{ name: string; px: number }>;
  radii: Array<{ name: string; value: string }>;
  shadows: Array<{ name: string; light: string; dark: string }>;
  motion: MotionTokenEntry[];
  components: ComponentSpec[];
  scenarios?: MockupScenario[];
  rawFiles?: {
    themeCss?: string;
    tailwindThemeCss?: string;
    tokensJson?: string;
    designSpecJson?: string;
  };
}

export interface WorkbenchProps {
  spec: DesignSystemSpec;
  screens: ScreenDefinition[];
  initialScreenId?: string;
}

// ============================================================================
// Internal Types
// ============================================================================

type ActiveView = "screens" | "system" | "extract";
type ExtractTab = "prompt" | "theme" | "tailwind" | "tokens" | "components";
type ScenarioModalTab = "switch" | "create";

interface ParsedWorkbenchQuery {
  liveMode: boolean;
  scenarioId: string;
  screenId: string;
  uiState: UiState;
  stageTheme: StageTheme;
  viewport: ViewportMode;
  motionMode: MotionMode;
}

function slugifyScenarioId(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function getScenarioStorageKey(spec: DesignSystemSpec): string {
  const key = spec.artifactId?.trim() || slugifyScenarioId(spec.name) || "mockup";
  return `arti:ds-scenarios:${key}`;
}

function loadStoredScenarios(storageKey: string): MockupScenario[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MockupScenario =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as MockupScenario).id === "string" &&
        typeof (item as MockupScenario).label === "string" &&
        typeof (item as MockupScenario).screenId === "string",
    );
  } catch {
    return [];
  }
}

function saveStoredScenarios(storageKey: string, scenarios: MockupScenario[]): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(scenarios));
  } catch {
    // Ignore storage errors in restricted sandbox iframes
  }
}

function isTruthyQueryParam(val: string | null): boolean {
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  return lower === "1" || lower === "true" || lower === "yes";
}

function parseInitialWorkbenchQuery(
  spec: DesignSystemSpec,
  screens: ScreenDefinition[],
  allScenarios: MockupScenario[],
  fallbackScreenId: string,
): ParsedWorkbenchQuery {
  let liveMode = false;
  let scenarioId = "";
  let screenId = fallbackScreenId;
  let uiState: UiState = "default";
  let stageTheme: StageTheme = spec.defaultTheme ?? "light";
  let viewport: ViewportMode = spec.defaultViewport ?? "desktop";
  let motionMode: MotionMode = "normal";

  if (typeof window === "undefined") {
    return { liveMode, scenarioId, screenId, uiState, stageTheme, viewport, motionMode };
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const previewParam = params.get("preview")?.trim().toLowerCase();
    if (previewParam === "live" || isTruthyQueryParam(previewParam ?? null)) {
      liveMode = true;
    }

    const rawScenario = params.get("scenario")?.trim();
    if (rawScenario) {
      const matched = allScenarios.find(
        (sc) => sc.id === rawScenario || sc.id.toLowerCase() === rawScenario.toLowerCase(),
      );
      if (matched) {
        scenarioId = matched.id;
        if (screens.some((s) => s.id === matched.screenId)) {
          screenId = matched.screenId;
        }
        uiState = matched.uiState;
        if (matched.theme) {
          stageTheme = matched.theme;
        }
      }
    }

    const rawScreen = params.get("screen")?.trim();
    if (rawScreen) {
      const matchedScreen = screens.find(
        (s) => s.id === rawScreen || s.id.toLowerCase() === rawScreen.toLowerCase(),
      );
      if (matchedScreen) {
        screenId = matchedScreen.id;
      }
    }

    const rawState = params.get("uiState")?.trim().toLowerCase();
    if (
      rawState === "default" ||
      rawState === "loading" ||
      rawState === "empty" ||
      rawState === "error"
    ) {
      uiState = rawState;
    }

    const rawMockupTheme = params.get("mockupTheme")?.trim().toLowerCase();
    if (rawMockupTheme === "light" || rawMockupTheme === "dark") {
      stageTheme = rawMockupTheme;
    }

    const rawViewport = params.get("viewport")?.trim().toLowerCase();
    if (
      rawViewport === "desktop" ||
      rawViewport === "tablet" ||
      rawViewport === "mobile" ||
      rawViewport === "full"
    ) {
      viewport = rawViewport;
    }

    const rawMotion = params.get("motion")?.trim().toLowerCase();
    if (rawMotion === "normal" || rawMotion === "reduced") {
      motionMode = rawMotion;
    }
  } catch {
    // Ignore URL parsing errors in restricted environments
  }

  return { liveMode, scenarioId, screenId, uiState, stageTheme, viewport, motionMode };
}

function buildDeepLinkQuery(opts: {
  live?: boolean;
  scenarioId?: string;
  screenId?: string;
  uiState?: UiState;
  mockupTheme?: StageTheme;
}): string {
  const params = new URLSearchParams();
  if (opts.live) params.set("preview", "live");
  if (opts.scenarioId) {
    params.set("scenario", opts.scenarioId);
  } else {
    if (opts.screenId) params.set("screen", opts.screenId);
    if (opts.uiState && opts.uiState !== "default") params.set("uiState", opts.uiState);
    if (opts.mockupTheme) params.set("mockupTheme", opts.mockupTheme);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

interface InspectBox {
  label: string;
  tag: string;
  componentId?: string;
  tokens: string[];
  top: number;
  left: number;
  width: number;
  height: number;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  borderRadius: string;
}

interface CopyFallbackState {
  title: string;
  content: string;
}

// ============================================================================
// Color & WCAG 2.1 Contrast Utilities (Pure TS)
// ============================================================================

function normalizeCssVar(raw: string): string {
  return raw.startsWith("--") ? raw : `--${raw}`;
}

function formatVersionLabel(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return "";
  return /^v/i.test(trimmed) ? trimmed : `v${trimmed}`;
}

function parseColorToRgb(input: string): [number, number, number] | null {
  const trimmed = input.trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    }
    return null;
  }

  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  return null;
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function computeContrastRatio(fg: string, bg: string): number | null {
  const fgRgb = parseColorToRgb(fg);
  const bgRgb = parseColorToRgb(bg);
  if (!fgRgb || !bgRgb) return null;
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function getWcagGrade(ratio: number | null): {
  label: "AAA" | "AA" | "AA Large" | "Fail" | "N/A";
  tone: "pass" | "warn" | "fail" | "muted";
} {
  if (ratio === null) return { label: "N/A", tone: "muted" };
  if (ratio >= 7) return { label: "AAA", tone: "pass" };
  if (ratio >= 4.5) return { label: "AA", tone: "pass" };
  if (ratio >= 3) return { label: "AA Large", tone: "warn" };
  return { label: "Fail", tone: "fail" };
}

// ============================================================================
// Scoped CSS & Extract File Generators
// ============================================================================

function buildScopedStageCss(spec: DesignSystemSpec): string {
  const lightVars: string[] = [
    `  --ds-font-sans: ${spec.fontStacks.sans};`,
    `  --ds-font-display: ${spec.fontStacks.display ?? spec.fontStacks.sans};`,
    `  --ds-font-mono: ${spec.fontStacks.mono};`,
  ];
  const darkVars: string[] = [
    `  --ds-font-sans: ${spec.fontStacks.sans};`,
    `  --ds-font-display: ${spec.fontStacks.display ?? spec.fontStacks.sans};`,
    `  --ds-font-mono: ${spec.fontStacks.mono};`,
  ];

  for (const color of spec.colors) {
    const varName = normalizeCssVar(color.cssVar);
    lightVars.push(`  ${varName}: ${color.light};`);
    darkVars.push(`  ${varName}: ${color.dark};`);
  }

  for (const radius of spec.radii) {
    const key = radius.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lightVars.push(`  --ds-radius-${key}: ${radius.value};`);
    darkVars.push(`  --ds-radius-${key}: ${radius.value};`);
  }

  for (const shadow of spec.shadows) {
    const key = shadow.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lightVars.push(`  --ds-shadow-${key}: ${shadow.light};`);
    darkVars.push(`  --ds-shadow-${key}: ${shadow.dark};`);
  }

  for (const motion of spec.motion) {
    const key = motion.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lightVars.push(`  --ds-motion-${key}: ${motion.duration} ${motion.easing};`);
    darkVars.push(`  --ds-motion-${key}: ${motion.duration} ${motion.easing};`);
  }

  return [
    `.ds-stage {`,
    `  container-type: inline-size;`,
    `  font-family: var(--ds-font-sans);`,
    `  color: var(--ds-text, inherit);`,
    `  background-color: var(--ds-bg, transparent);`,
    `  color-scheme: light;`,
    `}`,
    `.ds-stage[data-ds-theme="light"] {`,
    `  color-scheme: light;`,
    ...lightVars,
    `}`,
    `.ds-stage[data-ds-theme="dark"] {`,
    `  color-scheme: dark;`,
    ...darkVars,
    `}`,
    `.ds-stage[data-ds-motion="reduced"],`,
    `.ds-stage[data-ds-motion="reduced"] *,`,
    `.ds-stage[data-ds-motion="reduced"] *::before,`,
    `.ds-stage[data-ds-motion="reduced"] *::after {`,
    `  animation-duration: 0.01ms !important;`,
    `  animation-iteration-count: 1 !important;`,
    `  transition-duration: 0.01ms !important;`,
    `  scroll-behavior: auto !important;`,
    `}`,
    `@keyframes ds-screen-enter {`,
    `  from { opacity: 0; transform: translateY(6px); }`,
    `  to { opacity: 1; transform: translateY(0); }`,
    `}`,
    `.ds-screen-transition {`,
    `  animation: ds-screen-enter 180ms cubic-bezier(0.16, 1, 0.3, 1) both;`,
    `}`,
  ].join("\n");
}

function generateThemeCss(spec: DesignSystemSpec): string {
  if (spec.rawFiles?.themeCss) return spec.rawFiles.themeCss;

  const lightLines: string[] = [
    `  /* Typography */`,
    `  --ds-font-sans: ${spec.fontStacks.sans};`,
    `  --ds-font-display: ${spec.fontStacks.display ?? spec.fontStacks.sans};`,
    `  --ds-font-mono: ${spec.fontStacks.mono};`,
    ``,
    `  /* Colors */`,
  ];
  for (const c of spec.colors) {
    lightLines.push(`  ${normalizeCssVar(c.cssVar)}: ${c.light}; /* ${c.label} */`);
  }

  if (spec.spacing.length > 0) {
    lightLines.push(``, `  /* Spacing */`);
    for (const s of spec.spacing) {
      const key = s.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      lightLines.push(`  --ds-space-${key}: ${s.px}px;`);
    }
  }

  if (spec.radii.length > 0) {
    lightLines.push(``, `  /* Radii */`);
    for (const r of spec.radii) {
      const key = r.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      lightLines.push(`  --ds-radius-${key}: ${r.value};`);
    }
  }

  if (spec.shadows.length > 0) {
    lightLines.push(``, `  /* Shadows */`);
    for (const sh of spec.shadows) {
      const key = sh.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      lightLines.push(`  --ds-shadow-${key}: ${sh.light};`);
    }
  }

  if (spec.motion.length > 0) {
    lightLines.push(``, `  /* Motion */`);
    for (const m of spec.motion) {
      const key = m.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
      lightLines.push(`  --ds-motion-${key}-duration: ${m.duration};`);
      lightLines.push(`  --ds-motion-${key}-easing: ${m.easing};`);
    }
  }

  const darkLines: string[] = [];
  for (const c of spec.colors) {
    darkLines.push(`  ${normalizeCssVar(c.cssVar)}: ${c.dark};`);
  }
  for (const sh of spec.shadows) {
    const key = sh.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    darkLines.push(`  --ds-shadow-${key}: ${sh.dark};`);
  }

  return [
    `/* ${spec.name} — Design System Tokens (${spec.domain}) */`,
    `:root,`,
    `[data-theme="light"] {`,
    ...lightLines,
    `}`,
    ``,
    `[data-theme="dark"] {`,
    ...darkLines,
    `}`,
    ``,
    `@media (prefers-reduced-motion: reduce) {`,
    `  *, *::before, *::after {`,
    `    animation-duration: 0.01ms !important;`,
    `    transition-duration: 0.01ms !important;`,
    `  }`,
    `}`,
  ].join("\n");
}

function generateTailwindThemeCss(spec: DesignSystemSpec): string {
  if (spec.rawFiles?.tailwindThemeCss) return spec.rawFiles.tailwindThemeCss;

  const lines: string[] = [
    `/* ${spec.name} — Tailwind CSS v4 @theme mapping */`,
    `@import "tailwindcss";`,
    ``,
    `@theme {`,
    `  --font-sans: var(--ds-font-sans);`,
    `  --font-display: var(--ds-font-display);`,
    `  --font-mono: var(--ds-font-mono);`,
  ];

  for (const c of spec.colors) {
    const tokenSlug = c.key.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lines.push(`  --color-ds-${tokenSlug}: var(${normalizeCssVar(c.cssVar)});`);
  }

  for (const r of spec.radii) {
    const key = r.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lines.push(`  --radius-ds-${key}: ${r.value};`);
  }

  for (const sh of spec.shadows) {
    const key = sh.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
    lines.push(`  --shadow-ds-${key}: var(--ds-shadow-${key});`);
  }

  lines.push(`}`);
  return lines.join("\n");
}

function generateTokensJson(spec: DesignSystemSpec): string {
  if (spec.rawFiles?.tokensJson) return spec.rawFiles.tokensJson;

  const colorLight: Record<string, { $value: string; $type: string; $description: string }> = {};
  const colorDark: Record<string, { $value: string; $type: string; $description: string }> = {};
  for (const c of spec.colors) {
    colorLight[c.key] = {
      $value: c.light,
      $type: "color",
      $description: `${c.label} (${c.role}) — ${normalizeCssVar(c.cssVar)}`,
    };
    colorDark[c.key] = {
      $value: c.dark,
      $type: "color",
      $description: `${c.label} (${c.role}) — ${normalizeCssVar(c.cssVar)}`,
    };
  }

  const typography: Record<
    string,
    {
      $type: string;
      $value: {
        fontFamily: string;
        fontSize: string;
        fontWeight: string;
        lineHeight: string;
        letterSpacing?: string;
      };
    }
  > = {};
  for (const t of spec.typography) {
    const family =
      t.fontFamily === "mono"
        ? spec.fontStacks.mono
        : t.fontFamily === "display"
          ? (spec.fontStacks.display ?? spec.fontStacks.sans)
          : spec.fontStacks.sans;
    typography[t.name] = {
      $type: "typography",
      $value: {
        fontFamily: family,
        fontSize: t.size,
        fontWeight: t.weight,
        lineHeight: t.lineHeight,
        ...(t.tracking ? { letterSpacing: t.tracking } : {}),
      },
    };
  }

  const spacing: Record<string, { $value: string; $type: string }> = {};
  for (const s of spec.spacing) {
    spacing[s.name] = { $value: `${s.px}px`, $type: "dimension" };
  }

  const radius: Record<string, { $value: string; $type: string }> = {};
  for (const r of spec.radii) {
    radius[r.name] = { $value: r.value, $type: "dimension" };
  }

  const shadow: Record<
    string,
    { light: { $value: string; $type: string }; dark: { $value: string; $type: string } }
  > = {};
  for (const sh of spec.shadows) {
    shadow[sh.name] = {
      light: { $value: sh.light, $type: "shadow" },
      dark: { $value: sh.dark, $type: "shadow" },
    };
  }

  const motion: Record<
    string,
    {
      duration: { $value: string; $type: string };
      easing: { $value: string; $type: string };
      $description: string;
    }
  > = {};
  for (const m of spec.motion) {
    motion[m.name] = {
      duration: { $value: m.duration, $type: "duration" },
      easing: { $value: m.easing, $type: "cubicBezier" },
      $description: m.usage,
    };
  }

  const doc = {
    $schema: "https://tr.designtokens.org/format/",
    $metadata: {
      name: spec.name,
      domain: spec.domain,
      tagline: spec.tagline,
    },
    color: { light: colorLight, dark: colorDark },
    typography,
    spacing,
    radius,
    shadow,
    motion,
  };

  return JSON.stringify(doc, null, 2);
}

function generateAgentPrompt(spec: DesignSystemSpec, screens: ScreenDefinition[]): string {
  const resolvedVersion = spec.version?.trim() || spec.releaseNotes?.[0]?.version?.trim() || "";
  const versionLabel = resolvedVersion ? formatVersionLabel(resolvedVersion) : "";

  const lines: string[] = [
    `Implement the "${spec.name}" UI (${spec.domain}) using the design system specification below.`,
    ``,
    `Summary: ${spec.tagline}`,
  ];

  if (versionLabel) {
    lines.push(`Version: ${versionLabel}`);
  }

  if (spec.artifactId) {
    lines.push(`Reference Artifact ID: ${spec.artifactId}`);
  }

  lines.push(
    ``,
    `## 1. Typography`,
    `- Sans: ${spec.fontStacks.sans}`,
    ...(spec.fontStacks.display ? [`- Display: ${spec.fontStacks.display}`] : []),
    `- Mono: ${spec.fontStacks.mono}`,
    ``,
    `## 2. Core Color Tokens (Light / Dark)`,
    ...spec.colors.map(
      (c) =>
        `- ${normalizeCssVar(c.cssVar)} (${c.role}): light ${c.light} / dark ${c.dark} — ${c.label}`,
    ),
    ``,
    `## 3. Screens to Build (${screens.length})`,
    ...screens.map(
      (s) =>
        `- ${s.title}${s.route ? ` (${s.route})` : ""}${s.description ? ` — ${s.description}` : ""}`,
    ),
  );

  if (spec.components.length > 0) {
    lines.push(
      ``,
      `## 4. Reusable Components (${spec.components.length})`,
      ...spec.components.map(
        (comp) =>
          `- ${comp.name} [${comp.category}]: variants (${comp.variants.join(", ")})${
            comp.sizes?.length ? `, sizes (${comp.sizes.join(", ")})` : ""
          } — tokens: ${comp.tokens.join(", ")}`,
      ),
    );
  }

  lines.push(
    ``,
    `## 5. Implementation Requirements`,
    `- Use semantic CSS custom properties (--ds-*) from theme.css so light and dark themes switch without hardcoding hex values.`,
    `- Support default, loading, empty, and error states on data-driven screens.`,
    `- Respect prefers-reduced-motion for all transitions and micro-interactions.`,
    `- Ensure responsive reflow across mobile (390px), tablet (768px), and desktop (1440px).`,
  );

  if (spec.releaseNotes && spec.releaseNotes.length > 0) {
    const recentNotes = spec.releaseNotes.slice(0, 3);
    const latestVersion = formatVersionLabel(recentNotes[0].version) || versionLabel;
    lines.push(``, `## Release Notes${latestVersion ? ` (Latest: ${latestVersion})` : ""}`);
    for (const entry of recentNotes) {
      const entryVersion = formatVersionLabel(entry.version);
      const dateSuffix = entry.date ? ` (${entry.date})` : "";
      lines.push(`### ${entryVersion}${dateSuffix} — ${entry.summary}`);
      if (entry.changes && entry.changes.length > 0) {
        for (const change of entry.changes) {
          lines.push(`- ${change}`);
        }
      }
      if (entry.breaking && entry.breaking.length > 0) {
        for (const breakingItem of entry.breaking) {
          lines.push(`- [BREAKING] ${breakingItem}`);
        }
      }
    }
  }

  return lines.join("\n");
}

// ============================================================================
// Clipboard Helper (Zero-network, iframe-safe)
// ============================================================================

async function tryCopyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    if (typeof document !== "undefined") {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    }
  } catch {
    return false;
  }

  return false;
}

// ============================================================================
// Sub-Components (System View Helpers)
// ============================================================================

function MotionPreviewRow({ token }: { token: MotionTokenEntry }) {
  const [playing, setPlaying] = useState(false);

  const handlePlay = () => {
    setPlaying(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setPlaying(true);
      });
    });
  };

  useEffect(() => {
    if (!playing) return;
    const ms = Number.parseFloat(token.duration) * (token.duration.endsWith("ms") ? 1 : 1000);
    const resetDelay = Number.isFinite(ms) ? Math.max(ms + 450, 750) : 900;
    const timer = window.setTimeout(() => setPlaying(false), resetDelay);
    return () => window.clearTimeout(timer);
  }, [playing, token.duration]);

  return (
    <div className="grid grid-cols-1 gap-3 border-b border-[#262626] px-4 py-3 last:border-b-0 md:grid-cols-[140px_90px_180px_1fr_170px] md:items-center">
      <div className="font-mono text-xs font-medium text-[#F5F5F5]">{token.name}</div>
      <div className="font-mono text-xs text-[#D4D4D4]">{token.duration}</div>
      <div className="truncate font-mono text-xs text-[#737373]" title={token.easing}>
        {token.easing}
      </div>
      <div className="text-xs text-[#D4D4D4]">{token.usage}</div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handlePlay}
          className="inline-flex h-7 items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 text-[11px] font-medium text-[#F5F5F5] hover:border-[#737373] hover:bg-[#1A1A1A]"
        >
          <Play className="h-3 w-3" />
          Play
        </button>
        <div className="relative h-5 flex-1 overflow-hidden rounded-full border border-[#262626] bg-[#0A0A0A]">
          <div
            className="absolute top-0.5 left-0.5 h-3.5 w-3.5 rounded-full bg-[#F5F5F5]"
            style={{
              transform: playing ? "translateX(calc(100% + 44px))" : "translateX(0px)",
              transition: playing ? `transform ${token.duration} ${token.easing}` : "none",
            }}
          />
        </div>
      </div>
    </div>
  );
}

function ComponentMatrixCard({
  comp,
  previewTheme,
  highlighted,
  onCopy,
}: {
  comp: ComponentSpec;
  previewTheme: StageTheme;
  highlighted: boolean;
  onCopy: (label: string, text: string) => void;
}) {
  const [variant, setVariant] = useState(comp.variants[0] ?? "default");
  const [size, setSize] = useState(comp.sizes?.[0] ?? "md");
  const [disabled, setDisabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showCode, setShowCode] = useState(false);

  return (
    <div
      id={`ds-comp-${comp.id}`}
      className={`overflow-hidden rounded-lg border bg-[#0A0A0A] transition-colors ${
        highlighted ? "border-[#F5F5F5]" : "border-[#262626]"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#262626] bg-[#111111] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <h4 className="text-sm font-semibold text-[#F5F5F5]">{comp.name}</h4>
            <span className="rounded border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10px] text-[#737373]">
              {comp.category}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#737373]">{comp.description}</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCode((v) => !v)}
          className="inline-flex h-7 items-center gap-1.5 rounded border border-[#262626] bg-[#0A0A0A] px-2.5 text-xs text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
        >
          <Code2 className="h-3.5 w-3.5" />
          {showCode ? "Hide TSX" : "TSX"}
        </button>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#262626] bg-[#0A0A0A] px-4 py-2 text-xs">
        {comp.variants.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] text-[#737373]">Variant</span>
            {comp.variants.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVariant(v)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  variant === v
                    ? "bg-[#F5F5F5] text-[#000000]"
                    : "border border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        )}

        {comp.sizes && comp.sizes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] text-[#737373]">Size</span>
            {comp.sizes.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSize(s)}
                className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                  size === s
                    ? "bg-[#F5F5F5] text-[#000000]"
                    : "border border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setDisabled((d) => !d)}
            className={`rounded border px-2 py-0.5 text-[11px] ${
              disabled
                ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#000000]"
                : "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
            }`}
          >
            Disabled
          </button>
          <button
            type="button"
            onClick={() => setLoading((l) => !l)}
            className={`rounded border px-2 py-0.5 text-[11px] ${
              loading
                ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#000000]"
                : "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
            }`}
          >
            Loading
          </button>
        </div>
      </div>

      {/* Mini Theme-Scoped Stage */}
      <div
        className="ds-stage flex min-h-[120px] items-center justify-center p-6"
        data-ds-theme={previewTheme}
      >
        {comp.renderPreview({ variant, size, disabled, loading })}
      </div>

      {/* Token Footer */}
      {comp.tokens.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#262626] bg-[#0A0A0A] px-4 py-2">
          <span className="text-[10px] uppercase tracking-wider text-[#737373]">Tokens</span>
          {comp.tokens.map((tok) => (
            <span
              key={tok}
              className="rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#D4D4D4]"
            >
              {tok}
            </span>
          ))}
        </div>
      )}

      {/* Collapsible TSX Snippet */}
      {showCode && (
        <div className="border-t border-[#262626] bg-[#000000]">
          <div className="flex items-center justify-between border-b border-[#262626] px-4 py-1.5">
            <span className="font-mono text-[11px] text-[#737373]">{comp.name}.tsx</span>
            <button
              type="button"
              onClick={() => onCopy(`${comp.name}.tsx`, comp.codeSnippet)}
              className="inline-flex items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
            >
              <Copy className="h-3 w-3" />
              Copy
            </button>
          </div>
          <pre className="max-h-72 overflow-auto p-4 font-mono text-xs leading-relaxed text-[#D4D4D4]">
            <code>{comp.codeSnippet}</code>
          </pre>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Main Workbench Shell
// ============================================================================

export function Workbench({ spec, screens, initialScreenId }: WorkbenchProps) {
  const firstScreenId = initialScreenId ?? screens[0]?.id ?? "";
  const scenarioStorageKey = useMemo(() => getScenarioStorageKey(spec), [spec]);

  // Custom user-created scenarios (session-persisted when sandbox permits)
  const [customScenarios, setCustomScenarios] = useState<MockupScenario[]>(() =>
    loadStoredScenarios(getScenarioStorageKey(spec)),
  );

  const allScenarios = useMemo<MockupScenario[]>(() => {
    const base = spec.scenarios ?? [];
    const seen = new Set(base.map((sc) => sc.id));
    const extras = customScenarios.filter((sc) => !seen.has(sc.id));
    return [...base, ...extras];
  }, [spec.scenarios, customScenarios]);

  // Parse initial URL query params once on mount (?preview=live&scenario=...&screen=...&uiState=...)
  const initialQueryRef = useRef<ParsedWorkbenchQuery | null>(null);
  if (initialQueryRef.current === null) {
    const initialList = [
      ...(spec.scenarios ?? []),
      ...loadStoredScenarios(getScenarioStorageKey(spec)),
    ];
    initialQueryRef.current = parseInitialWorkbenchQuery(
      spec,
      screens,
      initialList,
      firstScreenId,
    );
  }
  const initialQuery = initialQueryRef.current;

  // Core workbench state
  const [liveMode, setLiveMode] = useState<boolean>(initialQuery.liveMode);
  const [activeView, setActiveView] = useState<ActiveView>("screens");
  const [activeScreenId, setActiveScreenId] = useState<string>(initialQuery.screenId);
  const [navHistory, setNavHistory] = useState<string[]>(
    initialQuery.screenId ? [initialQuery.screenId] : [],
  );
  const [viewport, setViewport] = useState<ViewportMode>(initialQuery.viewport);
  const [stageTheme, setStageTheme] = useState<StageTheme>(initialQuery.stageTheme);
  const [systemTheme, setSystemTheme] = useState<StageTheme>(spec.defaultTheme ?? "light");
  const [uiState, setUiState] = useState<UiState>(initialQuery.uiState);
  const [motionMode, setMotionMode] = useState<MotionMode>(initialQuery.motionMode);
  const [activeScenarioId, setActiveScenarioId] = useState<string>(initialQuery.scenarioId);
  const [resetKey, setResetKey] = useState<number>(0);

  // Inspect / Redline state
  const [inspectMode, setInspectMode] = useState<boolean>(false);
  const [hoveredBox, setHoveredBox] = useState<InspectBox | null>(null);
  const [selectedBox, setSelectedBox] = useState<InspectBox | null>(null);
  const [highlightedComponentId, setHighlightedComponentId] = useState<string | null>(null);

  // Chrome & Modal state
  const [mobileRailOpen, setMobileRailOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState<boolean>(false);
  const [scenarioModalOpen, setScenarioModalOpen] = useState<boolean>(false);
  const [scenarioModalTab, setScenarioModalTab] = useState<ScenarioModalTab>("switch");
  const [scenarioSearch, setScenarioSearch] = useState<string>("");
  const [scenarioHighlightIdx, setScenarioHighlightIdx] = useState<number>(0);
  const scenarioSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [draftLabel, setDraftLabel] = useState<string>("");
  const [draftId, setDraftId] = useState<string>("");
  const [draftIdTouched, setDraftIdTouched] = useState<boolean>(false);
  const [draftDescription, setDraftDescription] = useState<string>("");
  const [draftScreenId, setDraftScreenId] = useState<string>(initialQuery.screenId);
  const [draftUiState, setDraftUiState] = useState<UiState>(initialQuery.uiState);
  const [draftTheme, setDraftTheme] = useState<StageTheme | "inherit">("inherit");
  const [draftBadge, setDraftBadge] = useState<string>("");
  const [copyFallback, setCopyFallback] = useState<CopyFallbackState | null>(null);
  const [promptCopied, setPromptCopied] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [extractTab, setExtractTab] = useState<ExtractTab>("prompt");
  const [selectedExtractCompId, setSelectedExtractCompId] = useState<string>(
    spec.components[0]?.id ?? "",
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Responsive stage scaling & zoom/pinch state
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const dsStageRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(1440);
  const [measuredStageHeight, setMeasuredStageHeight] = useState<number>(900);
  const [manualZoom, setManualZoom] = useState<number | null>(null);

  // Derived data
  const resolvedVersion = spec.version?.trim() || spec.releaseNotes?.[0]?.version?.trim() || "";
  const versionLabel = resolvedVersion ? formatVersionLabel(resolvedVersion) : "";
  const hasReleaseNotes = Boolean(spec.releaseNotes && spec.releaseNotes.length > 0);

  const scopedCss = useMemo(() => buildScopedStageCss(spec), [spec]);
  const themeCssText = useMemo(() => generateThemeCss(spec), [spec]);
  const tailwindCssText = useMemo(() => generateTailwindThemeCss(spec), [spec]);
  const tokensJsonText = useMemo(() => generateTokensJson(spec), [spec]);
  const agentPromptText = useMemo(() => generateAgentPrompt(spec, screens), [spec, screens]);

  const activeScreen = useMemo(
    () => screens.find((s) => s.id === activeScreenId) ?? screens[0],
    [screens, activeScreenId],
  );

  const activeScenario = useMemo(
    () => allScenarios.find((sc) => sc.id === activeScenarioId) ?? null,
    [allScenarios, activeScenarioId],
  );

  const customScenarioIds = useMemo(
    () => new Set(customScenarios.map((sc) => sc.id)),
    [customScenarios],
  );

  const filteredScenarios = useMemo(() => {
    const q = scenarioSearch.trim().toLowerCase();
    if (!q) return allScenarios;
    return allScenarios.filter((sc) => {
      const screenTitle = screens.find((s) => s.id === sc.screenId)?.title ?? "";
      return (
        sc.label.toLowerCase().includes(q) ||
        sc.id.toLowerCase().includes(q) ||
        sc.description.toLowerCase().includes(q) ||
        (sc.badge?.toLowerCase().includes(q) ?? false) ||
        sc.uiState.toLowerCase().includes(q) ||
        screenTitle.toLowerCase().includes(q)
      );
    });
  }, [allScenarios, scenarioSearch, screens]);

  const groupedScreens = useMemo(() => {
    const groups = new Map<string, ScreenDefinition[]>();
    for (const screen of screens) {
      const groupName = screen.group ?? "Screens";
      const list = groups.get(groupName) ?? [];
      list.push(screen);
      groups.set(groupName, list);
    }
    return Array.from(groups.entries());
  }, [screens]);

  const baseFrameWidth =
    viewport === "desktop" ? 1440 : viewport === "tablet" ? 768 : viewport === "mobile" ? 390 : 0;

  const fitRatio = useMemo(() => {
    if (viewport === "full" || baseFrameWidth === 0) return 1;
    const available = Math.max(320, containerWidth - 48);
    return Math.min(1, available / baseFrameWidth);
  }, [viewport, baseFrameWidth, containerWidth]);

  const effectiveZoom = useMemo(() => {
    const raw = manualZoom ?? fitRatio;
    return Math.min(2, Math.max(0.35, Number(raw.toFixed(4))));
  }, [manualZoom, fitRatio]);

  const zoomIn = useCallback(() => {
    setManualZoom((prev) => {
      const base = prev ?? fitRatio;
      return Math.min(2, Number((base + 0.1).toFixed(2)));
    });
  }, [fitRatio]);

  const zoomOut = useCallback(() => {
    setManualZoom((prev) => {
      const base = prev ?? fitRatio;
      return Math.max(0.35, Number((base - 0.1).toFixed(2)));
    });
  }, [fitRatio]);

  const resetZoomToFit = useCallback(() => {
    setManualZoom(null);
  }, []);

  // Measure outer stage container width for scaling
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeView]);

  // Measure inner stage height so scaled wrapper avoids excessive whitespace or clipping
  useEffect(() => {
    if (viewport === "full") return;
    const el = dsStageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const minH = viewport === "mobile" ? 844 : 900;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setMeasuredStageHeight(Math.max(minH, Math.ceil(entry.contentRect.height)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewport, activeScreenId, resetKey, activeView]);

  // Smooth trackpad pinch & Ctrl/Cmd+Wheel zoom on the studio stage
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || activeView !== "screens") return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rawDelta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
      if (rawDelta === 0) return;
      const clamped = Math.max(-60, Math.min(60, rawDelta));
      const factor = Math.exp(-clamped * 0.0045);
      setManualZoom((prev) => {
        const base = prev ?? fitRatio;
        return Math.min(2, Math.max(0.35, Number((base * factor).toFixed(4))));
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [activeView, fitRatio]);

  // Notify parent Arti host (Studio/Share) so its outer header hides/shows with Live Preview
  useEffect(() => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "arti:live-mode", active: liveMode }, "*");
      }
    } catch {
      // Ignore cross-origin postMessage errors
    }
  }, [liveMode]);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Clipboard action with sandbox fallback modal
  const handleCopy = useCallback(async (label: string, content: string, badgeId?: string) => {
    const ok = await tryCopyText(content);
    if (ok) {
      if (badgeId) {
        setCopiedId(badgeId);
        window.setTimeout(() => setCopiedId((prev) => (prev === badgeId ? null : prev)), 2000);
      }
      setToastMessage(`Copied ${label}`);
    } else {
      setCopyFallback({ title: label, content });
    }
  }, []);

  const handleCopyPrompt = useCallback(async () => {
    const ok = await tryCopyText(agentPromptText);
    if (ok) {
      setPromptCopied(true);
      window.setTimeout(() => setPromptCopied(false), 2000);
    } else {
      setCopyFallback({ title: "Agent Prompt", content: agentPromptText });
    }
  }, [agentPromptText]);

  // Screen navigation
  const navigateToScreen = useCallback(
    (screenId: string, pushHistory = true) => {
      if (!screens.some((s) => s.id === screenId)) return;
      setActiveScreenId(screenId);
      setHoveredBox(null);
      setSelectedBox(null);
      setMobileRailOpen(false);
      if (pushHistory) {
        setNavHistory((prev) => (prev[prev.length - 1] === screenId ? prev : [...prev, screenId]));
      }
    },
    [screens],
  );

  const handleGoBack = useCallback(() => {
    setNavHistory((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      const targetId = next[next.length - 1];
      if (targetId) {
        setActiveScreenId(targetId);
        setHoveredBox(null);
        setSelectedBox(null);
      }
      return next;
    });
  }, []);

  const handleSelectScenario = useCallback(
    (scenarioId: string) => {
      setActiveScenarioId(scenarioId);
      if (!scenarioId) return;
      const found = allScenarios.find((sc) => sc.id === scenarioId);
      if (!found) return;
      setUiState(found.uiState);
      if (found.theme) setStageTheme(found.theme);
      navigateToScreen(found.screenId, true);
      setResetKey((k) => k + 1);
    },
    [allScenarios, navigateToScreen],
  );

  const openScenarioModal = useCallback(
    (tab: ScenarioModalTab = "switch") => {
      setScenarioModalTab(tab);
      setScenarioSearch("");
      setScenarioHighlightIdx(0);
      if (tab === "create") {
        setDraftScreenId(activeScreenId);
        setDraftUiState(uiState);
        setDraftTheme(stageTheme);
      }
      setScenarioModalOpen(true);
    },
    [activeScreenId, uiState, stageTheme],
  );

  const handleCaptureCurrentViewToDraft = useCallback(() => {
    setDraftScreenId(activeScreenId);
    setDraftUiState(uiState);
    setDraftTheme(stageTheme);
    setToastMessage("Captured current screen, state & theme");
  }, [activeScreenId, uiState, stageTheme]);

  const handleCreateScenario = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const label = draftLabel.trim();
      if (!label) {
        setToastMessage("Enter a scenario label first");
        return;
      }
      const baseId = slugifyScenarioId(draftId.trim() || label) || `scenario-${Date.now()}`;
      let uniqueId = baseId;
      let suffix = 2;
      while (allScenarios.some((sc) => sc.id === uniqueId)) {
        uniqueId = `${baseId}-${suffix}`;
        suffix += 1;
      }
      const created: MockupScenario = {
        id: uniqueId,
        label,
        description:
          draftDescription.trim() ||
          `${screens.find((s) => s.id === draftScreenId)?.title ?? draftScreenId} (${draftUiState})`,
        screenId: draftScreenId || firstScreenId,
        uiState: draftUiState,
        ...(draftTheme !== "inherit" ? { theme: draftTheme } : {}),
        ...(draftBadge.trim() ? { badge: draftBadge.trim() } : {}),
      };
      const nextCustom = [...customScenarios, created];
      setCustomScenarios(nextCustom);
      saveStoredScenarios(scenarioStorageKey, nextCustom);
      setActiveScenarioId(created.id);
      setUiState(created.uiState);
      if (created.theme) setStageTheme(created.theme);
      navigateToScreen(created.screenId, true);
      setResetKey((k) => k + 1);
      setDraftLabel("");
      setDraftId("");
      setDraftIdTouched(false);
      setDraftDescription("");
      setDraftBadge("");
      setScenarioModalTab("switch");
      setScenarioModalOpen(false);
      setToastMessage(`Created & activated "${created.label}" (?scenario=${created.id})`);
    },
    [
      allScenarios,
      customScenarios,
      draftBadge,
      draftDescription,
      draftId,
      draftLabel,
      draftScreenId,
      draftTheme,
      draftUiState,
      firstScreenId,
      navigateToScreen,
      scenarioStorageKey,
      screens,
    ],
  );

  const handleDeleteCustomScenario = useCallback(
    (scenarioId: string) => {
      const nextCustom = customScenarios.filter((sc) => sc.id !== scenarioId);
      setCustomScenarios(nextCustom);
      saveStoredScenarios(scenarioStorageKey, nextCustom);
      if (activeScenarioId === scenarioId) {
        setActiveScenarioId("");
      }
      setToastMessage("Removed custom scenario");
    },
    [activeScenarioId, customScenarios, scenarioStorageKey],
  );

  const handleCopyScenarioQuery = useCallback(
    (scenarioId?: string, live = true) => {
      const qs = buildDeepLinkQuery({
        live,
        scenarioId,
        screenId: scenarioId ? undefined : activeScreenId,
        uiState: scenarioId ? undefined : uiState,
        mockupTheme: scenarioId ? undefined : stageTheme,
      });
      void handleCopy("Live query params", qs);
    },
    [activeScreenId, handleCopy, stageTheme, uiState],
  );

  useEffect(() => {
    if (scenarioModalOpen && scenarioModalTab === "switch") {
      window.setTimeout(() => scenarioSearchInputRef.current?.focus(), 0);
    }
  }, [scenarioModalOpen, scenarioModalTab]);

  const handleResetFlow = useCallback(() => {
    setResetKey((k) => k + 1);
    setHoveredBox(null);
    setSelectedBox(null);
    setToastMessage("Flow reset");
  }, []);

  // Inspect / Redline extraction
  const readInspectBox = useCallback(
    (el: HTMLElement): InspectBox | null => {
      const stageEl = dsStageRef.current;
      if (!stageEl) return null;
      const stageRect = stageEl.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      const scale = effectiveZoom;
      const styles = window.getComputedStyle(el);
      const rawTokens = el.getAttribute("data-tokens") ?? "";
      const tokens = rawTokens
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const label = el.getAttribute("data-inspect") ?? el.tagName.toLowerCase();
      const explicitCompId = el.getAttribute("data-component-id") ?? undefined;
      const matchedComp =
        spec.components.find((c) => c.id === explicitCompId) ??
        spec.components.find(
          (c) =>
            c.id.toLowerCase() === label.toLowerCase() ||
            c.name.toLowerCase() === label.toLowerCase(),
        );

      return {
        label,
        tag: el.tagName.toLowerCase(),
        componentId: matchedComp?.id,
        tokens: tokens.length > 0 ? tokens : (matchedComp?.tokens ?? []),
        top: (rect.top - stageRect.top) / scale,
        left: (rect.left - stageRect.left) / scale,
        width: rect.width / scale,
        height: rect.height / scale,
        fontSize: styles.fontSize,
        fontWeight: styles.fontWeight,
        lineHeight: styles.lineHeight,
        borderRadius: styles.borderRadius,
      };
    },
    [effectiveZoom, spec.components],
  );

  // Inspect / Redline event delegation (only attached when inspectMode is active)
  useEffect(() => {
    if (!inspectMode) return;
    const stageEl = dsStageRef.current;
    if (!stageEl) return;

    const handleMouseMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const inspectable = target?.closest("[data-inspect]") as HTMLElement | null;
      if (!inspectable || !stageEl.contains(inspectable)) {
        setHoveredBox(null);
        return;
      }
      setHoveredBox(readInspectBox(inspectable));
    };

    const handleMouseLeave = () => {
      setHoveredBox(null);
    };

    const handleClickCapture = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const inspectable = target?.closest("[data-inspect]") as HTMLElement | null;
      if (!inspectable || !stageEl.contains(inspectable)) return;
      e.preventDefault();
      e.stopPropagation();
      setSelectedBox(readInspectBox(inspectable));
    };

    stageEl.addEventListener("mousemove", handleMouseMove);
    stageEl.addEventListener("mouseleave", handleMouseLeave);
    stageEl.addEventListener("click", handleClickCapture, true);

    return () => {
      stageEl.removeEventListener("mousemove", handleMouseMove);
      stageEl.removeEventListener("mouseleave", handleMouseLeave);
      stageEl.removeEventListener("click", handleClickCapture, true);
    };
  }, [inspectMode, readInspectBox]);

  const handleJumpToSystemComponent = useCallback((componentId?: string) => {
    setActiveView("system");
    if (componentId) {
      setHighlightedComponentId(componentId);
      requestAnimationFrame(() => {
        const el = document.getElementById(`ds-comp-${componentId}`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      window.setTimeout(() => setHighlightedComponentId(null), 2400);
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Global Cmd/Ctrl+K works anywhere (including inside Live Preview & inputs)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        if (scenarioModalOpen) {
          setScenarioModalOpen(false);
        } else {
          openScenarioModal("switch");
        }
        return;
      }

      // Global Cmd/Ctrl+Shift+P toggles Live Preview anywhere
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        setLiveMode((v) => !v);
        setInspectMode(false);
        setHoveredBox(null);
        setSelectedBox(null);
        return;
      }

      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );

      if (e.key === "Escape") {
        if (copyFallback) {
          setCopyFallback(null);
        } else if (scenarioModalOpen) {
          setScenarioModalOpen(false);
        } else if (releaseNotesOpen) {
          setReleaseNotesOpen(false);
        } else if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (mobileRailOpen) {
          setMobileRailOpen(false);
        } else if (selectedBox) {
          setSelectedBox(null);
        } else if (inspectMode) {
          setInspectMode(false);
          setHoveredBox(null);
        } else if (liveMode) {
          setLiveMode(false);
        }
        return;
      }

      if (inEditable) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "S" && e.shiftKey) {
        e.preventDefault();
        openScenarioModal("switch");
        return;
      }

      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        setLiveMode((v) => !v);
        setInspectMode(false);
        setHoveredBox(null);
        setSelectedBox(null);
        return;
      }

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      // In Live Preview mode, keep single-key shortcuts minimal so typing/interacting feels native
      if (liveMode) return;

      if (e.key === "1") {
        setActiveView("screens");
        return;
      }
      if (e.key === "2") {
        setActiveView("system");
        return;
      }
      if (e.key === "3") {
        setActiveView("extract");
        return;
      }
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomIn();
        return;
      }
      if (e.key === "-") {
        e.preventDefault();
        zoomOut();
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        resetZoomToFit();
        return;
      }
      if (e.key === "d" || e.key === "D") {
        setStageTheme((t) => (t === "light" ? "dark" : "light"));
        setSystemTheme((t) => (t === "light" ? "dark" : "light"));
        return;
      }
      if (e.key === "i" || e.key === "I") {
        setActiveView("screens");
        setInspectMode((v) => {
          if (v) {
            setHoveredBox(null);
            setSelectedBox(null);
          }
          return !v;
        });
        return;
      }
      if (e.key === "r" || e.key === "R") {
        handleResetFlow();
        return;
      }
      if ((e.key === "[" || e.key === "]") && screens.length > 1) {
        const idx = screens.findIndex((s) => s.id === activeScreenId);
        if (idx === -1) return;
        const nextIdx =
          e.key === "]" ? (idx + 1) % screens.length : (idx - 1 + screens.length) % screens.length;
        const nextScreen = screens[nextIdx];
        if (nextScreen) navigateToScreen(nextScreen.id, true);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeScreenId,
    copyFallback,
    handleResetFlow,
    inspectMode,
    liveMode,
    mobileRailOpen,
    navigateToScreen,
    openScenarioModal,
    releaseNotesOpen,
    resetZoomToFit,
    scenarioModalOpen,
    screens,
    selectedBox,
    shortcutsOpen,
    zoomIn,
    zoomOut,
  ]);

  // Helper to resolve paired background color for WCAG computation
  const resolvePairedBg = useCallback(
    (entry: TokenColorEntry, theme: StageTheme): { value: string; label: string } => {
      if (entry.pairedBgKey) {
        const found = spec.colors.find((c) => c.key === entry.pairedBgKey);
        if (found) return { value: found[theme], label: found.key };
      }
      const defaultBg =
        spec.colors.find((c) => c.key === "bg" || c.key === "background" || c.key === "surface") ??
        spec.colors.find((c) => c.role === "surface");
      if (defaultBg && defaultBg.key !== entry.key) {
        return { value: defaultBg[theme], label: defaultBg.key };
      }
      return { value: theme === "light" ? "#FFFFFF" : "#000000", label: theme };
    },
    [spec.colors],
  );

  // Extract tab active payload
  const activeExtractPayload = useMemo(() => {
    if (extractTab === "prompt") {
      return { filename: "agent-prompt.md", content: agentPromptText };
    }
    if (extractTab === "theme") {
      return { filename: "theme.css", content: themeCssText };
    }
    if (extractTab === "tailwind") {
      return { filename: "tailwind.theme.css", content: tailwindCssText };
    }
    if (extractTab === "tokens") {
      return { filename: "tokens.json", content: tokensJsonText };
    }
    const comp = spec.components.find((c) => c.id === selectedExtractCompId) ?? spec.components[0];
    return {
      filename: comp ? `${comp.name}.tsx` : "Component.tsx",
      content: comp?.codeSnippet ?? "// No components defined in DesignSystemSpec.",
    };
  }, [
    extractTab,
    agentPromptText,
    themeCssText,
    tailwindCssText,
    tokensJsonText,
    spec.components,
    selectedExtractCompId,
  ]);

  const ActiveScreenComponent = activeScreen?.component;

  // Shared Scenario Switcher & Creator Modal (used in both Live Preview and Workbench)
  const scenarioModalNode = scenarioModalOpen ? (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#000000]/80 p-4 pt-[8vh] backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) setScenarioModalOpen(false);
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#262626] bg-[#0A0A0A] text-[#F5F5F5] shadow-2xl">
        {/* Modal Header + Tabs */}
        <div className="flex items-center justify-between border-b border-[#262626] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-md border border-[#262626] bg-[#000000] p-0.5">
              <button
                type="button"
                onClick={() => setScenarioModalTab("switch")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  scenarioModalTab === "switch"
                    ? "bg-[#F5F5F5] text-[#000000]"
                    : "text-[#A3A3A3] hover:text-[#F5F5F5]"
                }`}
              >
                <Command className="h-3 w-3" />
                <span>Switch Scenario</span>
                <span className="rounded bg-[#000000]/15 px-1 font-mono text-[10px]">
                  {allScenarios.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftScreenId(activeScreenId);
                  setDraftUiState(uiState);
                  setDraftTheme(stageTheme);
                  setScenarioModalTab("create");
                }}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  scenarioModalTab === "create"
                    ? "bg-[#F5F5F5] text-[#000000]"
                    : "text-[#A3A3A3] hover:text-[#F5F5F5]"
                }`}
              >
                <Plus className="h-3 w-3" />
                <span>Create Scenario</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setScenarioModalOpen(false)}
            aria-label="Close scenario modal"
            className="rounded p-1 text-[#737373] hover:bg-[#1A1A1A] hover:text-[#F5F5F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* TAB 1: SWITCH SCENARIO */}
        {scenarioModalTab === "switch" && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-[#262626] bg-[#000000] px-3.5 py-2.5">
              <Search className="h-4 w-4 shrink-0 text-[#737373]" />
              <input
                ref={scenarioSearchInputRef}
                type="text"
                value={scenarioSearch}
                onChange={(e) => {
                  setScenarioSearch(e.target.value);
                  setScenarioHighlightIdx(0);
                }}
                onKeyDown={(e) => {
                  const total = filteredScenarios.length + 1; // +1 for Free Explore
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setScenarioHighlightIdx((i) => (i + 1) % total);
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setScenarioHighlightIdx((i) => (i - 1 + total) % total);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    if (scenarioHighlightIdx === 0) {
                      handleSelectScenario("");
                      setScenarioModalOpen(false);
                    } else {
                      const picked = filteredScenarios[scenarioHighlightIdx - 1];
                      if (picked) {
                        handleSelectScenario(picked.id);
                        setScenarioModalOpen(false);
                      }
                    }
                  }
                }}
                placeholder="Search scenarios by name, id, screen, or state..."
                className="w-full bg-transparent text-xs text-[#F5F5F5] placeholder-[#737373] focus:outline-none"
              />
              <kbd className="hidden rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#737373] sm:inline-block">
                Esc
              </kbd>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {/* Free Explore Option */}
              <button
                type="button"
                onMouseEnter={() => setScenarioHighlightIdx(0)}
                onClick={() => {
                  handleSelectScenario("");
                  setScenarioModalOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left transition-colors ${
                  scenarioHighlightIdx === 0 ? "bg-[#1A1A1A]" : "hover:bg-[#141414]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[#F5F5F5]">Free Explore</span>
                    {!activeScenarioId && (
                      <span className="rounded bg-[#F5F5F5] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#000000]">
                        ACTIVE
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#737373]">
                    Walk through screens freely without a locked scenario preset
                  </p>
                </div>
              </button>

              {/* Scenarios List */}
              {filteredScenarios.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#262626] px-4 py-6 text-center">
                  <p className="text-xs text-[#A3A3A3]">
                    {allScenarios.length === 0
                      ? "No scenarios defined yet."
                      : `No scenarios matching "${scenarioSearch}".`}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftScreenId(activeScreenId);
                      setDraftUiState(uiState);
                      setDraftTheme(stageTheme);
                      setScenarioModalTab("create");
                    }}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded border border-[#262626] bg-[#111111] px-2.5 py-1 text-xs font-medium text-[#F5F5F5] hover:border-[#737373]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create your first scenario</span>
                  </button>
                </div>
              ) : (
                filteredScenarios.map((sc, idx) => {
                  const rowIdx = idx + 1;
                  const isSelected = activeScenarioId === sc.id;
                  const isHighlighted = scenarioHighlightIdx === rowIdx;
                  const isCustom = customScenarioIds.has(sc.id);
                  const targetScreen = screens.find((s) => s.id === sc.screenId);
                  return (
                    <div
                      key={sc.id}
                      onMouseEnter={() => setScenarioHighlightIdx(rowIdx)}
                      className={`group flex items-start justify-between gap-2 rounded-lg px-3 py-2 transition-colors ${
                        isHighlighted ? "bg-[#1A1A1A]" : "hover:bg-[#141414]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          handleSelectScenario(sc.id);
                          setScenarioModalOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[#F5F5F5]">{sc.label}</span>
                          {sc.badge && (
                            <span className="rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 text-[10px] text-[#D4D4D4]">
                              {sc.badge}
                            </span>
                          )}
                          {isCustom && (
                            <span className="rounded border border-[#3B82F6]/40 bg-[#3B82F6]/15 px-1.5 py-0.5 font-mono text-[9.5px] text-[#93C5FD]">
                              Custom
                            </span>
                          )}
                          {isSelected && (
                            <span className="rounded bg-[#F5F5F5] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[#000000]">
                              ACTIVE
                            </span>
                          )}
                        </div>
                        {sc.description && (
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-[#A3A3A3]">
                            {sc.description}
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#737373]">
                          <span>?scenario={sc.id}</span>
                          <span>·</span>
                          <span>{targetScreen?.title ?? sc.screenId}</span>
                          <span>·</span>
                          <span>{sc.uiState}</span>
                          {sc.theme && (
                            <>
                              <span>·</span>
                              <span>{sc.theme}</span>
                            </>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleCopyScenarioQuery(sc.id, true)}
                          title={`Copy ?preview=live&scenario=${sc.id}`}
                          aria-label={`Copy query params for ${sc.label}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262626] bg-[#111111] text-[#A3A3A3] hover:border-[#737373] hover:text-[#F5F5F5]"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomScenario(sc.id)}
                            title="Remove custom scenario"
                            aria-label={`Delete ${sc.label}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262626] bg-[#111111] text-[#A3A3A3] hover:border-[#EF4444]/60 hover:text-[#FCA5A5]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {/* Quick Jump to Screen */}
              {screens.length > 1 && (
                <div className="mt-2 border-t border-[#262626] pt-2.5">
                  <div className="px-2 pb-1.5 text-[10px] font-semibold tracking-wider text-[#737373] uppercase">
                    Jump to Screen
                  </div>
                  <div className="flex flex-wrap gap-1.5 px-2 pb-1">
                    {screens.map((scr) => {
                      const active = scr.id === activeScreenId;
                      return (
                        <button
                          key={scr.id}
                          type="button"
                          onClick={() => {
                            setActiveScenarioId("");
                            navigateToScreen(scr.id, true);
                            setScenarioModalOpen(false);
                          }}
                          className={`rounded border px-2 py-1 text-[11px] transition-colors ${
                            active
                              ? "border-[#F5F5F5] bg-[#F5F5F5] font-medium text-[#000000]"
                              : "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
                          }`}
                        >
                          {scr.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#262626] bg-[#050505] px-3.5 py-2 text-[11px] text-[#737373]">
              <span>
                Pass <code className="font-mono text-[#D4D4D4]">?preview=live&amp;scenario=&lt;id&gt;</code>{" "}
                in any Arti link to open directly
              </span>
              <div className="hidden items-center gap-1.5 sm:flex">
                <kbd className="rounded border border-[#262626] bg-[#111111] px-1 font-mono text-[10px]">
                  ↑↓
                </kbd>
                <kbd className="rounded border border-[#262626] bg-[#111111] px-1 font-mono text-[10px]">
                  ↵
                </kbd>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CREATE SCENARIO */}
        {scenarioModalTab === "create" && (
          <form
            onSubmit={handleCreateScenario}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 text-xs"
          >
            <div className="mb-3 flex items-center justify-between rounded-lg border border-[#262626] bg-[#111111] px-3 py-2">
              <div className="text-[11px] text-[#A3A3A3]">
                Build a reusable scenario preset and switch to it anytime with{" "}
                <kbd className="rounded border border-[#262626] bg-[#000000] px-1 font-mono text-[10px] text-[#F5F5F5]">
                  ⌘K
                </kbd>{" "}
                or <code className="font-mono text-[#D4D4D4]">?scenario=...</code>
              </div>
              <button
                type="button"
                onClick={handleCaptureCurrentViewToDraft}
                className="ml-2 shrink-0 rounded border border-[#262626] bg-[#000000] px-2 py-1 text-[11px] font-medium text-[#F5F5F5] hover:border-[#737373]"
              >
                Capture Current View
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="wb-sc-label"
                    className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                  >
                    Scenario Name *
                  </label>
                  <input
                    id="wb-sc-label"
                    type="text"
                    required
                    value={draftLabel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftLabel(val);
                      if (!draftIdTouched) {
                        setDraftId(slugifyScenarioId(val));
                      }
                    }}
                    placeholder="e.g. Empty Inbox State"
                    className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2.5 text-xs text-[#F5F5F5] placeholder-[#525252] focus:border-[#737373] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="wb-sc-id"
                    className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                  >
                    Query Param ID
                  </label>
                  <input
                    id="wb-sc-id"
                    type="text"
                    value={draftId}
                    onChange={(e) => {
                      setDraftIdTouched(true);
                      setDraftId(slugifyScenarioId(e.target.value));
                    }}
                    placeholder="empty-inbox-state"
                    className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2.5 font-mono text-xs text-[#F5F5F5] placeholder-[#525252] focus:border-[#737373] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="wb-sc-desc"
                  className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                >
                  Description
                </label>
                <input
                  id="wb-sc-desc"
                  type="text"
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  placeholder="What this scenario demonstrates (e.g. First-time user with zero projects)"
                  className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2.5 text-xs text-[#F5F5F5] placeholder-[#525252] focus:border-[#737373] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="wb-sc-screen"
                    className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                  >
                    Target Screen
                  </label>
                  <select
                    id="wb-sc-screen"
                    value={draftScreenId}
                    onChange={(e) => setDraftScreenId(e.target.value)}
                    className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2 text-xs text-[#F5F5F5] focus:border-[#737373] focus:outline-none"
                  >
                    {screens.map((scr) => (
                      <option key={scr.id} value={scr.id}>
                        {scr.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="wb-sc-state"
                    className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                  >
                    UI State
                  </label>
                  <select
                    id="wb-sc-state"
                    value={draftUiState}
                    onChange={(e) => setDraftUiState(e.target.value as UiState)}
                    className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2 text-xs text-[#F5F5F5] focus:border-[#737373] focus:outline-none"
                  >
                    <option value="default">default</option>
                    <option value="loading">loading</option>
                    <option value="empty">empty</option>
                    <option value="error">error</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="wb-sc-theme"
                    className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                  >
                    Stage Theme
                  </label>
                  <select
                    id="wb-sc-theme"
                    value={draftTheme}
                    onChange={(e) => setDraftTheme(e.target.value as StageTheme | "inherit")}
                    className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2 text-xs text-[#F5F5F5] focus:border-[#737373] focus:outline-none"
                  >
                    <option value="inherit">Inherit current</option>
                    <option value="light">light</option>
                    <option value="dark">dark</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="wb-sc-badge"
                  className="mb-1 block text-[11px] font-medium text-[#D4D4D4]"
                >
                  Badge (optional)
                </label>
                <input
                  id="wb-sc-badge"
                  type="text"
                  value={draftBadge}
                  onChange={(e) => setDraftBadge(e.target.value)}
                  placeholder="e.g. Edge case, Happy path, Demo"
                  className="h-8 w-full rounded border border-[#262626] bg-[#000000] px-2.5 text-xs text-[#F5F5F5] placeholder-[#525252] focus:border-[#737373] focus:outline-none"
                />
              </div>

              {draftLabel.trim() && (
                <div className="rounded border border-[#262626] bg-[#050505] px-3 py-2 font-mono text-[11px] text-[#A3A3A3]">
                  Live URL suffix:{" "}
                  <span className="text-[#F5F5F5]">
                    ?preview=live&amp;scenario={draftId || slugifyScenarioId(draftLabel) || "scenario"}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#262626] pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const previewObj: MockupScenario = {
                      id: draftId || slugifyScenarioId(draftLabel) || "new-scenario",
                      label: draftLabel.trim() || "New Scenario",
                      description: draftDescription.trim() || "Custom scenario",
                      screenId: draftScreenId || firstScreenId,
                      uiState: draftUiState,
                      ...(draftTheme !== "inherit" ? { theme: draftTheme } : {}),
                      ...(draftBadge.trim() ? { badge: draftBadge.trim() } : {}),
                    };
                    void handleCopy("Scenario JSON", JSON.stringify(previewObj, null, 2));
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[#262626] bg-[#111111] px-2.5 text-xs text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy JSON</span>
                </button>
                {allScenarios.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy("All Scenarios JSON", JSON.stringify(allScenarios, null, 2))
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded border border-[#262626] bg-[#111111] px-2.5 text-xs text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>Copy All ({allScenarios.length})</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[#F5F5F5] px-3 text-xs font-semibold text-[#000000] hover:bg-[#D4D4D4]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create &amp; Activate</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  ) : null;

  // ========================================================================
  // LIVE PREVIEW (PRESENTATION) MODE — Full-bleed website walkthrough
  // ========================================================================
  if (liveMode) {
    return (
      <div className="relative min-h-screen w-full overflow-x-clip antialiased">
        <style>{scopedCss}</style>

        <div
          ref={dsStageRef}
          className="ds-stage relative min-h-screen w-full"
          data-ds-theme={stageTheme}
          data-ds-motion={motionMode}
        >
          <div
            key={`${activeScreen?.id ?? "none"}-${resetKey}`}
            className="ds-screen-transition min-h-screen w-full"
          >
            {ActiveScreenComponent ? (
              <ActiveScreenComponent
                uiState={uiState}
                theme={stageTheme}
                scenarioId={activeScenarioId}
                onNavigate={(id) => navigateToScreen(id, true)}
                onNotify={(msg) => setToastMessage(msg)}
              />
            ) : (
              <div className="flex min-h-screen items-center justify-center text-sm text-[#737373]">
                No screen registered.
              </div>
            )}
          </div>
        </div>

        {/* Subtle Floating Live Preview HUD Pill */}
        <div className="fixed right-4 bottom-4 z-40 flex items-center gap-1 rounded-full border border-[#262626]/90 bg-[#0A0A0A]/85 px-2 py-1 text-[11px] text-[#E5E5E5] opacity-55 shadow-2xl backdrop-blur-md transition-opacity duration-150 hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            onClick={() => openScenarioModal("switch")}
            title="Switch or create scenario (⌘K / Shift+S)"
            className="inline-flex h-6 items-center gap-1.5 rounded-full px-2 font-medium text-[#F5F5F5] hover:bg-[#1F1F1F]"
          >
            <Command className="h-3 w-3 text-[#A3A3A3]" />
            <span className="max-w-[140px] truncate">
              {activeScenario ? activeScenario.label : (activeScreen?.title ?? "Live Preview")}
            </span>
            <kbd className="rounded border border-[#262626] bg-[#000000] px-1 font-mono text-[9.5px] text-[#A3A3A3]">
              ⌘K
            </kbd>
          </button>

          <span className="h-3.5 w-px bg-[#262626]" />

          <button
            type="button"
            onClick={() => handleCopyScenarioQuery(activeScenarioId || undefined, true)}
            title="Copy live query params (?preview=live&scenario=...)"
            aria-label="Copy live link query params"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[#A3A3A3] hover:bg-[#1F1F1F] hover:text-[#F5F5F5]"
          >
            <Link2 className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => setStageTheme((t) => (t === "light" ? "dark" : "light"))}
            title="Toggle light/dark theme"
            aria-label="Toggle light or dark theme"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[#A3A3A3] hover:bg-[#1F1F1F] hover:text-[#F5F5F5]"
          >
            {stageTheme === "light" ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={() => setLiveMode(false)}
            title="Exit Live Preview (Esc)"
            className="inline-flex h-6 items-center gap-1 rounded-full bg-[#1F1F1F] px-2 font-medium text-[#F5F5F5] hover:bg-[#333333]"
          >
            <X className="h-3 w-3" />
            <span>Exit</span>
          </button>
        </div>

        {/* Toast Notification in Live Preview */}
        {toastMessage && (
          <div className="fixed bottom-14 right-4 z-50 flex items-center gap-2 rounded-lg border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-xs text-[#F5F5F5] shadow-xl">
            <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
            <span>{toastMessage}</span>
          </div>
        )}

        {scenarioModalNode}

        {copyFallback && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/80 p-4">
            <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#262626] bg-[#0A0A0A] shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#F5F5F5]">
                    Copy {copyFallback.title}
                  </h2>
                  <p className="text-[11px] text-[#737373]">
                    Clipboard access is restricted in this sandbox. Press Cmd/Ctrl+C to copy.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCopyFallback(null)}
                  aria-label="Close copy dialog"
                  className="text-[#737373] hover:text-[#F5F5F5]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-4">
                <textarea
                  readOnly
                  value={copyFallback.content}
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-72 w-full rounded border border-[#262626] bg-[#000000] p-3 font-mono text-xs text-[#D4D4D4] focus:border-[#737373] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#000000] text-[#F5F5F5] antialiased">
      {/* Scoped Stage CSS Variables (strictly isolated to .ds-stage) */}
      <style>{scopedCss}</style>

      {/* ================================================================== */}
      {/* Top Command Bar (h-12)                                             */}
      {/* ================================================================== */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#262626] bg-[#0A0A0A] px-3">
        <div className="flex min-w-0 items-center gap-2">
          {activeView === "screens" && (
            <button
              type="button"
              onClick={() => setMobileRailOpen((v) => !v)}
              aria-label="Toggle screens rail"
              className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#F5F5F5] text-[#000000]">
              <Layers className="h-3.5 w-3.5" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-[#F5F5F5]">
              {spec.name}
            </span>
            {versionLabel &&
              (hasReleaseNotes ? (
                <button
                  type="button"
                  onClick={() => setReleaseNotesOpen(true)}
                  title="View release notes"
                  className="shrink-0 rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#D4D4D4] transition-colors hover:border-[#737373] hover:bg-[#1A1A1A] hover:text-[#F5F5F5]"
                >
                  {versionLabel}
                </button>
              ) : (
                <span className="shrink-0 rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[#A3A3A3]">
                  {versionLabel}
                </span>
              ))}
            <span className="hidden rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#737373] sm:inline-block">
              {spec.domain}
            </span>
          </div>
        </div>

        {/* 3-Tab Switcher */}
        <nav
          aria-label="Workbench views"
          className="flex items-center rounded-md border border-[#262626] bg-[#000000] p-0.5"
        >
          {(
            [
              { id: "screens", label: "Screens", keyHint: "1" },
              { id: "system", label: "System", keyHint: "2" },
              { id: "extract", label: "Extract", keyHint: "3" },
            ] as const
          ).map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[#F5F5F5] text-[#000000]"
                    : "text-[#D4D4D4] hover:bg-[#111111] hover:text-[#F5F5F5]"
                }`}
              >
                <span>{tab.label}</span>
                <kbd
                  className={`hidden rounded px-1 font-mono text-[10px] sm:inline-block ${
                    active ? "bg-[#000000]/15 text-[#000000]" : "bg-[#111111] text-[#737373]"
                  }`}
                >
                  {tab.keyHint}
                </kbd>
              </button>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setInspectMode(false);
              setHoveredBox(null);
              setSelectedBox(null);
              setLiveMode(true);
            }}
            title="Walk through mockup fullscreen like a live website (p)"
            className="inline-flex h-8 items-center gap-1.5 rounded border border-[#262626] bg-[#111111] px-2.5 text-xs font-medium text-[#F5F5F5] transition-colors hover:border-[#737373] hover:bg-[#1A1A1A]"
          >
            <Play className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Live Preview</span>
          </button>
          <button
            type="button"
            onClick={handleCopyPrompt}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-[#262626] bg-[#F5F5F5] px-2.5 text-xs font-medium text-[#000000] transition-colors hover:bg-[#D4D4D4]"
          >
            {promptCopied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Copied</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Copy Agent Prompt</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* ================================================================== */}
      {/* VIEW 1: SCREENS                                                    */}
      {/* ================================================================== */}
      {activeView === "screens" && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Sub-Toolbar */}
          <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-[#262626] bg-[#0A0A0A] px-3 py-1.5 text-xs">
            {/* Scenario Switcher & Creator */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="wb-scenario-select" className="text-[11px] text-[#737373]">
                Scenario
              </label>
              <div className="relative">
                <select
                  id="wb-scenario-select"
                  value={activeScenarioId}
                  onChange={(e) => handleSelectScenario(e.target.value)}
                  className="h-7 appearance-none rounded border border-[#262626] bg-[#111111] pr-6 pl-2 text-xs text-[#F5F5F5] focus:border-[#737373] focus:outline-none"
                >
                  <option value="">Free Explore</option>
                  {allScenarios.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute top-1.5 right-1.5 h-3.5 w-3.5 text-[#737373]" />
              </div>
              <button
                type="button"
                onClick={() => openScenarioModal("switch")}
                title="Open Scenario Switcher & Creator (⌘K / Shift+S)"
                className="inline-flex h-7 items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 text-[11px] text-[#D4D4D4] transition-colors hover:border-[#737373] hover:text-[#F5F5F5]"
              >
                <Plus className="h-3 w-3" />
                <kbd className="font-mono text-[10px] text-[#A3A3A3]">⌘K</kbd>
              </button>
              <button
                type="button"
                onClick={() => handleCopyScenarioQuery(activeScenarioId || undefined, true)}
                title="Copy live deep-link query (?preview=live&scenario=...)"
                aria-label="Copy live deep-link query params"
                className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#262626] bg-[#111111] text-[#A3A3A3] transition-colors hover:border-[#737373] hover:text-[#F5F5F5]"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Viewport Switcher */}
            <div className="flex items-center rounded border border-[#262626] bg-[#000000] p-0.5">
              {(
                [
                  { id: "desktop", label: "1440", icon: Monitor },
                  { id: "tablet", label: "768", icon: Tablet },
                  { id: "mobile", label: "390", icon: Smartphone },
                  { id: "full", label: "Full", icon: Maximize2 },
                ] as const
              ).map((vp) => {
                const Icon = vp.icon;
                const active = viewport === vp.id;
                return (
                  <button
                    key={vp.id}
                    type="button"
                    onClick={() => setViewport(vp.id)}
                    className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium transition-colors ${
                      active ? "bg-[#262626] text-[#F5F5F5]" : "text-[#737373] hover:text-[#D4D4D4]"
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{vp.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Zoom Controls (pinch / Ctrl+scroll / + / - / 0) */}
            <div className="flex items-center rounded border border-[#262626] bg-[#000000] p-0.5">
              <button
                type="button"
                onClick={zoomOut}
                disabled={effectiveZoom <= 0.35}
                title="Zoom out (-)"
                aria-label="Zoom out"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#A3A3A3] transition-colors hover:bg-[#1A1A1A] hover:text-[#F5F5F5] disabled:opacity-35"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setManualZoom((prev) => (prev === 1 ? null : 1))}
                title="Click to toggle 100% / Fit (0)"
                className="h-6 min-w-[44px] rounded px-1.5 font-mono text-[10.5px] font-medium text-[#D4D4D4] transition-colors hover:bg-[#1A1A1A] hover:text-[#F5F5F5]"
              >
                {Math.round(effectiveZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={zoomIn}
                disabled={effectiveZoom >= 2}
                title="Zoom in (+)"
                aria-label="Zoom in"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#A3A3A3] transition-colors hover:bg-[#1A1A1A] hover:text-[#F5F5F5] disabled:opacity-35"
              >
                <Plus className="h-3 w-3" />
              </button>
              {manualZoom !== null && (
                <button
                  type="button"
                  onClick={resetZoomToFit}
                  title="Reset zoom to Fit (0)"
                  className="ml-0.5 h-6 rounded px-1.5 text-[10.5px] font-medium text-[#A3A3A3] transition-colors hover:bg-[#1A1A1A] hover:text-[#F5F5F5]"
                >
                  Fit
                </button>
              )}
            </div>

            {/* Stage Theme */}
            <div className="flex items-center rounded border border-[#262626] bg-[#000000] p-0.5">
              <button
                type="button"
                onClick={() => setStageTheme("light")}
                title="Light stage theme (d)"
                className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                  stageTheme === "light"
                    ? "bg-[#262626] text-[#F5F5F5]"
                    : "text-[#737373] hover:text-[#D4D4D4]"
                }`}
              >
                <Sun className="h-3 w-3" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => setStageTheme("dark")}
                title="Dark stage theme (d)"
                className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                  stageTheme === "dark"
                    ? "bg-[#262626] text-[#F5F5F5]"
                    : "text-[#737373] hover:text-[#D4D4D4]"
                }`}
              >
                <Moon className="h-3 w-3" />
                <span>Dark</span>
              </button>
            </div>

            {/* UI State */}
            <div className="flex items-center rounded border border-[#262626] bg-[#000000] p-0.5">
              {(["default", "loading", "empty", "error"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setUiState(st)}
                  className={`h-6 rounded px-2 text-[11px] font-medium capitalize ${
                    uiState === st
                      ? "bg-[#262626] text-[#F5F5F5]"
                      : "text-[#737373] hover:text-[#D4D4D4]"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>

            {/* Motion Toggle */}
            <button
              type="button"
              onClick={() => setMotionMode((m) => (m === "normal" ? "reduced" : "normal"))}
              title="Toggle reduced motion"
              className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                motionMode === "reduced"
                  ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#000000]"
                  : "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
              }`}
            >
              {motionMode === "reduced" ? (
                <ZapOff className="h-3 w-3" />
              ) : (
                <Zap className="h-3 w-3" />
              )}
              <span>{motionMode === "reduced" ? "Reduced" : "Motion"}</span>
            </button>

            {/* Right-aligned Inspect + Reset */}
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setInspectMode((v) => {
                    if (v) {
                      setHoveredBox(null);
                      setSelectedBox(null);
                    }
                    return !v;
                  });
                }}
                title="Toggle Inspect / Redline mode (i)"
                className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                  inspectMode
                    ? "border-[#F5F5F5] bg-[#F5F5F5] text-[#000000]"
                    : "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#737373]"
                }`}
              >
                <Crosshair className="h-3 w-3" />
                <span>Inspect</span>
                <kbd
                  className={`rounded px-1 font-mono text-[10px] ${
                    inspectMode ? "bg-[#000000]/15 text-[#000000]" : "bg-[#000000] text-[#737373]"
                  }`}
                >
                  i
                </kbd>
              </button>

              <button
                type="button"
                onClick={handleResetFlow}
                title="Reset active screen flow (r)"
                className="inline-flex h-7 items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 text-[11px] font-medium text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* Main Workspace Area */}
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            {/* Mobile Drawer Backdrop */}
            {mobileRailOpen && (
              <button
                type="button"
                aria-label="Close screens rail"
                onClick={() => setMobileRailOpen(false)}
                className="fixed inset-0 z-30 bg-[#000000]/70 lg:hidden"
              />
            )}

            {/* Left Screen Rail */}
            <aside
              className={`z-40 flex w-52 shrink-0 flex-col border-r border-[#262626] bg-[#0A0A0A] transition-transform lg:static lg:translate-x-0 ${
                mobileRailOpen
                  ? "fixed inset-y-12 left-0 translate-x-0"
                  : "fixed inset-y-12 left-0 -translate-x-full lg:flex"
              }`}
            >
              <div className="flex items-center justify-between border-b border-[#262626] px-3 py-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#737373]">
                  Screens ({screens.length})
                </span>
                <button
                  type="button"
                  onClick={() => setMobileRailOpen(false)}
                  aria-label="Close rail"
                  className="text-[#737373] hover:text-[#F5F5F5] lg:hidden"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-2">
                {groupedScreens.map(([groupName, groupItems]) => (
                  <div key={groupName} className="mb-3 last:mb-0">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#737373]">
                      {groupName}
                    </div>
                    <div className="space-y-0.5">
                      {groupItems.map((screen) => {
                        const isActive = screen.id === activeScreen?.id;
                        return (
                          <button
                            key={screen.id}
                            type="button"
                            onClick={() => navigateToScreen(screen.id, true)}
                            className={`flex w-full flex-col items-start rounded-md px-2.5 py-1.5 text-left transition-colors ${
                              isActive
                                ? "bg-[#111111] text-[#F5F5F5] ring-1 ring-[#262626]"
                                : "text-[#D4D4D4] hover:bg-[#111111]/60 hover:text-[#F5F5F5]"
                            }`}
                          >
                            <div className="flex w-full items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  isActive ? "bg-[#F5F5F5]" : "bg-[#262626]"
                                }`}
                              />
                              <span className="truncate text-xs font-medium">{screen.title}</span>
                            </div>
                            {screen.route && (
                              <span className="mt-0.5 pl-3 font-mono text-[10px] text-[#737373]">
                                {screen.route}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </aside>

            {/* Center Studio Stage */}
            <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#000000]">
              {/* Breadcrumb + Scenario + Toast Bar */}
              <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#0A0A0A]/80 px-3 py-1 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={navHistory.length <= 1}
                    onClick={handleGoBack}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 text-[11px] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>Back</span>
                  </button>
                  <span className="truncate font-medium text-[#F5F5F5]">
                    {activeScreen?.title ?? "Untitled Screen"}
                  </span>
                  {activeScreen?.route && (
                    <span className="hidden rounded bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#737373] sm:inline">
                      {activeScreen.route}
                    </span>
                  )}
                  {activeScenario && (
                    <span className="inline-flex items-center gap-1 rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 text-[10px] font-medium text-[#D4D4D4]">
                      <span>{activeScenario.badge ?? "Scenario"}:</span>
                      <span className="text-[#F5F5F5]">{activeScenario.label}</span>
                    </span>
                  )}
                </div>

                {toastMessage && (
                  <div className="inline-flex items-center gap-2 rounded border border-[#262626] bg-[#111111] px-2.5 py-0.5 text-[11px] text-[#F5F5F5]">
                    <span>{toastMessage}</span>
                    <button
                      type="button"
                      onClick={() => setToastMessage(null)}
                      aria-label="Dismiss notification"
                      className="text-[#737373] hover:text-[#F5F5F5]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>

              {/* Dot-Grid Stage Canvas */}
              <div
                ref={stageContainerRef}
                className="relative flex-1 overflow-auto"
                style={{
                  backgroundImage: "radial-gradient(#262626 1px, transparent 1px)",
                  backgroundSize: "20px 20px",
                }}
              >
                <div
                  className={
                    viewport === "full"
                      ? "h-full min-h-full w-full"
                      : "flex min-h-full w-full justify-center p-6"
                  }
                >
                  {/* Scaled / Device Frame Outer Box */}
                  <div
                    style={
                      viewport === "full"
                        ? {
                            width: `${Math.round(100 * effectiveZoom)}%`,
                            minHeight: "100%",
                          }
                        : {
                            width: `${Math.round(baseFrameWidth * effectiveZoom)}px`,
                            height: `${Math.round(measuredStageHeight * effectiveZoom)}px`,
                            position: "relative",
                            flexShrink: 0,
                          }
                    }
                  >
                    {/* Transform-Isolated Device Frame (traps position: fixed) */}
                    <div
                      className={
                        viewport === "full"
                          ? "relative min-h-full w-full overflow-x-clip"
                          : "relative overflow-hidden rounded-xl border border-[#262626] shadow-2xl"
                      }
                      style={{
                        width:
                          viewport === "full"
                            ? `${(100 / effectiveZoom).toFixed(4)}%`
                            : `${baseFrameWidth}px`,
                        minHeight:
                          viewport === "mobile"
                            ? "844px"
                            : viewport === "tablet"
                              ? "900px"
                              : viewport === "desktop"
                                ? "900px"
                                : "100%",
                        transform:
                          effectiveZoom !== 1
                            ? `scale(${effectiveZoom}) translateZ(0)`
                            : "translateZ(0)",
                        transformOrigin: "top left",
                      }}
                    >
                      {/* Scoped Design System Stage */}
                      <div
                        ref={dsStageRef}
                        className={`ds-stage relative min-h-full w-full ${
                          inspectMode ? "cursor-crosshair" : ""
                        }`}
                        data-ds-theme={stageTheme}
                        data-ds-motion={motionMode}
                      >
                        <div
                          key={`${activeScreen?.id ?? "none"}-${resetKey}`}
                          className="ds-screen-transition min-h-full w-full"
                        >
                          {ActiveScreenComponent ? (
                            <ActiveScreenComponent
                              uiState={uiState}
                              theme={stageTheme}
                              scenarioId={activeScenarioId}
                              onNavigate={(id) => navigateToScreen(id, true)}
                              onNotify={(msg) => setToastMessage(msg)}
                            />
                          ) : (
                            <div className="flex min-h-[400px] items-center justify-center text-sm text-[#737373]">
                              No screen registered.
                            </div>
                          )}
                        </div>

                        {/* Inspect Hover Overlay */}
                        {inspectMode && hoveredBox && (
                          <div
                            className="pointer-events-none absolute z-50 border border-dashed border-[#3B82F6] bg-[#3B82F6]/10"
                            style={{
                              top: `${hoveredBox.top}px`,
                              left: `${hoveredBox.left}px`,
                              width: `${hoveredBox.width}px`,
                              height: `${hoveredBox.height}px`,
                            }}
                          >
                            <div className="absolute -top-5 left-0 flex items-center gap-1 whitespace-nowrap rounded bg-[#3B82F6] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#FFFFFF]">
                              <span>{hoveredBox.label}</span>
                              <span className="opacity-80">
                                {Math.round(hoveredBox.width)}×{Math.round(hoveredBox.height)}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Inspect Selected Overlay */}
                        {inspectMode && selectedBox && (
                          <div
                            className="pointer-events-none absolute z-50 border-2 border-[#10B981] bg-[#10B981]/10"
                            style={{
                              top: `${selectedBox.top}px`,
                              left: `${selectedBox.left}px`,
                              width: `${selectedBox.width}px`,
                              height: `${selectedBox.height}px`,
                            }}
                          >
                            <div className="absolute -top-5 left-0 flex items-center gap-1 whitespace-nowrap rounded bg-[#10B981] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#000000]">
                              <span>{selectedBox.label}</span>
                              <span>
                                {Math.round(selectedBox.width)}×{Math.round(selectedBox.height)}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </main>

            {/* Right-hand Inspector Drawer */}
            {inspectMode && (
              <aside className="flex w-[272px] shrink-0 flex-col border-l border-[#262626] bg-[#0A0A0A]">
                <div className="flex items-center justify-between border-b border-[#262626] px-3 py-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F5F5F5]">
                    <Crosshair className="h-3.5 w-3.5" />
                    <span>Inspector</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setInspectMode(false);
                      setHoveredBox(null);
                      setSelectedBox(null);
                    }}
                    aria-label="Close inspector"
                    className="text-[#737373] hover:text-[#F5F5F5]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {!selectedBox ? (
                  <div className="p-4 text-xs leading-relaxed text-[#737373]">
                    Hover and click any element tagged with{" "}
                    <code className="rounded bg-[#111111] px-1 py-0.5 font-mono text-[#D4D4D4]">
                      data-inspect
                    </code>{" "}
                    on the stage to inspect its dimensions, typography, and design tokens.
                  </div>
                ) : (
                  <div className="flex-1 space-y-4 overflow-y-auto p-3 text-xs">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-[#737373]">
                        Element
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="font-semibold text-[#F5F5F5]">{selectedBox.label}</span>
                        <span className="rounded bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#737373]">
                          &lt;{selectedBox.tag}&gt;
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded border border-[#262626] bg-[#111111] p-2">
                        <div className="text-[10px] text-[#737373]">Dimensions</div>
                        <div className="mt-0.5 font-mono text-xs text-[#F5F5F5]">
                          {Math.round(selectedBox.width)} × {Math.round(selectedBox.height)}
                        </div>
                      </div>
                      <div className="rounded border border-[#262626] bg-[#111111] p-2">
                        <div className="text-[10px] text-[#737373]">Radius</div>
                        <div className="mt-0.5 truncate font-mono text-xs text-[#F5F5F5]">
                          {selectedBox.borderRadius}
                        </div>
                      </div>
                    </div>

                    <div className="rounded border border-[#262626] bg-[#111111] p-2.5">
                      <div className="text-[10px] uppercase tracking-wider text-[#737373]">
                        Computed Type
                      </div>
                      <div className="mt-1.5 space-y-1 font-mono text-[11px] text-[#D4D4D4]">
                        <div className="flex justify-between">
                          <span className="text-[#737373]">size</span>
                          <span>{selectedBox.fontSize}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#737373]">weight</span>
                          <span>{selectedBox.fontWeight}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-[#737373]">line-height</span>
                          <span>{selectedBox.lineHeight}</span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[10px] uppercase tracking-wider text-[#737373]">
                        Tokens ({selectedBox.tokens.length})
                      </div>
                      {selectedBox.tokens.length === 0 ? (
                        <div className="text-[11px] text-[#737373]">No tokens annotated.</div>
                      ) : (
                        <div className="space-y-1">
                          {selectedBox.tokens.map((tok) => {
                            const matchedColor = spec.colors.find(
                              (c) =>
                                normalizeCssVar(c.cssVar) === normalizeCssVar(tok) || c.key === tok,
                            );
                            return (
                              <button
                                key={tok}
                                type="button"
                                onClick={() => handleCopy(tok, tok)}
                                className="flex w-full items-center justify-between rounded border border-[#262626] bg-[#111111] px-2 py-1.5 text-left font-mono text-[11px] text-[#D4D4D4] hover:border-[#737373]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  {matchedColor && (
                                    <span
                                      className="h-3 w-3 shrink-0 rounded-sm border border-[#262626]"
                                      style={{ backgroundColor: matchedColor[stageTheme] }}
                                    />
                                  )}
                                  <span className="truncate">{tok}</span>
                                </span>
                                <Copy className="h-3 w-3 shrink-0 text-[#737373]" />
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleJumpToSystemComponent(selectedBox.componentId)}
                      className="flex w-full items-center justify-center gap-1.5 rounded bg-[#F5F5F5] px-3 py-2 text-xs font-medium text-[#000000] hover:bg-[#D4D4D4]"
                    >
                      <span>View in System</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </aside>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW 2: SYSTEM                                                     */}
      {/* ================================================================== */}
      {activeView === "system" && (
        <div className="flex-1 overflow-y-auto bg-[#000000]">
          {/* Sticky Sub-Header */}
          <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#0A0A0A]/95 px-6 py-2.5 backdrop-blur">
            <div>
              <h1 className="text-sm font-semibold text-[#F5F5F5]">{spec.name} Design System</h1>
              <p className="text-xs text-[#737373]">{spec.tagline}</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center rounded border border-[#262626] bg-[#000000] p-0.5">
                <button
                  type="button"
                  onClick={() => setSystemTheme("light")}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                    systemTheme === "light"
                      ? "bg-[#262626] text-[#F5F5F5]"
                      : "text-[#737373] hover:text-[#D4D4D4]"
                  }`}
                >
                  <Sun className="h-3 w-3" />
                  <span>Light</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSystemTheme("dark")}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium ${
                    systemTheme === "dark"
                      ? "bg-[#262626] text-[#F5F5F5]"
                      : "text-[#737373] hover:text-[#D4D4D4]"
                  }`}
                >
                  <Moon className="h-3 w-3" />
                  <span>Dark</span>
                </button>
              </div>
            </div>
          </div>

          <div className="mx-auto max-w-6xl space-y-10 px-6 py-8">
            {/* Colors with Auto WCAG 2.1 Contrast Badges */}
            <section>
              <div className="mb-4 flex items-baseline justify-between">
                <h2 className="text-base font-semibold text-[#F5F5F5]">Color Tokens</h2>
                <span className="text-xs text-[#737373]">
                  Click swatch or token to copy · Auto WCAG 2.1 contrast ({systemTheme})
                </span>
              </div>

              {(["surface", "text", "brand", "semantic"] as const).map((role) => {
                const items = spec.colors.filter((c) => c.role === role);
                if (items.length === 0) return null;
                return (
                  <div key={role} className="mb-6 last:mb-0">
                    <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#737373]">
                      {role}
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {items.map((color) => {
                        const hexVal = color[systemTheme];
                        const cssVar = normalizeCssVar(color.cssVar);
                        const paired = resolvePairedBg(color, systemTheme);
                        const ratio = computeContrastRatio(hexVal, paired.value);
                        const grade = getWcagGrade(ratio);
                        const badgeClass =
                          grade.tone === "pass"
                            ? "border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]"
                            : grade.tone === "warn"
                              ? "border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B]"
                              : grade.tone === "fail"
                                ? "border-[#EF4444]/40 bg-[#EF4444]/15 text-[#EF4444]"
                                : "border-[#262626] bg-[#111111] text-[#737373]";

                        return (
                          <div
                            key={color.key}
                            className="overflow-hidden rounded-lg border border-[#262626] bg-[#0A0A0A]"
                          >
                            <button
                              type="button"
                              onClick={() => handleCopy(color.label, hexVal, `hex-${color.key}`)}
                              className="group relative block h-16 w-full border-b border-[#262626]"
                              style={{ backgroundColor: hexVal }}
                              title={`Copy ${hexVal}`}
                            >
                              <span className="absolute right-2 bottom-1.5 rounded bg-[#000000]/75 px-1.5 py-0.5 font-mono text-[10px] text-[#F5F5F5] opacity-0 transition-opacity group-hover:opacity-100">
                                {copiedId === `hex-${color.key}` ? "Copied" : hexVal}
                              </span>
                            </button>
                            <div className="space-y-1.5 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-xs font-medium text-[#F5F5F5]">
                                  {color.label}
                                </span>
                                <span
                                  title={`Contrast vs ${paired.label} (${paired.value})`}
                                  className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${badgeClass}`}
                                >
                                  {ratio ? `${ratio.toFixed(1)} ${grade.label}` : grade.label}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-1 font-mono text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => handleCopy(cssVar, cssVar, `var-${color.key}`)}
                                  className="truncate text-[#737373] hover:text-[#F5F5F5]"
                                  title={`Copy ${cssVar}`}
                                >
                                  {copiedId === `var-${color.key}` ? "Copied!" : cssVar}
                                </button>
                                <span className="shrink-0 text-[#D4D4D4]">{hexVal}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Typography Scale */}
            {spec.typography.length > 0 && (
              <section>
                <div className="mb-4 flex items-baseline justify-between">
                  <h2 className="text-base font-semibold text-[#F5F5F5]">Typography Scale</h2>
                  <span className="font-mono text-[11px] text-[#737373]">
                    {spec.fontStacks.sans.split(",")[0]}
                  </span>
                </div>
                <div className="divide-y divide-[#262626] overflow-hidden rounded-lg border border-[#262626] bg-[#0A0A0A]">
                  {spec.typography.map((entry) => {
                    const family =
                      entry.fontFamily === "mono"
                        ? spec.fontStacks.mono
                        : entry.fontFamily === "display"
                          ? (spec.fontStacks.display ?? spec.fontStacks.sans)
                          : spec.fontStacks.sans;
                    return (
                      <div
                        key={entry.name}
                        className="grid grid-cols-1 gap-2 px-4 py-4 md:grid-cols-[200px_1fr] md:items-baseline"
                      >
                        <div>
                          <div className="font-mono text-xs font-medium text-[#F5F5F5]">
                            {entry.name}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#737373]">
                            {entry.size} / {entry.lineHeight} · w{entry.weight}
                            {entry.tracking ? ` · ${entry.tracking}` : ""}
                          </div>
                        </div>
                        <div
                          className="truncate text-[#F5F5F5]"
                          style={{
                            fontFamily: family,
                            fontSize: entry.size,
                            lineHeight: entry.lineHeight,
                            fontWeight: entry.weight,
                            letterSpacing: entry.tracking,
                          }}
                        >
                          {entry.sample}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Spacing & Radius Ramps */}
            {(spec.spacing.length > 0 || spec.radii.length > 0) && (
              <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                {spec.spacing.length > 0 && (
                  <div>
                    <h2 className="mb-4 text-base font-semibold text-[#F5F5F5]">Spacing Ramp</h2>
                    <div className="space-y-2 rounded-lg border border-[#262626] bg-[#0A0A0A] p-4">
                      {spec.spacing.map((sp) => (
                        <div key={sp.name} className="flex items-center gap-3 text-xs">
                          <span className="w-16 shrink-0 font-mono text-[#D4D4D4]">{sp.name}</span>
                          <span className="w-12 shrink-0 font-mono text-[#737373]">{sp.px}px</span>
                          <div className="flex-1">
                            <div
                              className="h-3 rounded-sm bg-[#F5F5F5]"
                              style={{ width: `${Math.min(sp.px * 2, 260)}px` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {spec.radii.length > 0 && (
                  <div>
                    <h2 className="mb-4 text-base font-semibold text-[#F5F5F5]">Border Radii</h2>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {spec.radii.map((rad) => (
                        <div
                          key={rad.name}
                          className="flex flex-col items-center justify-center rounded-lg border border-[#262626] bg-[#0A0A0A] p-4"
                        >
                          <div
                            className="h-12 w-12 border border-[#737373] bg-[#111111]"
                            style={{ borderRadius: rad.value }}
                          />
                          <div className="mt-2 font-mono text-xs text-[#F5F5F5]">{rad.name}</div>
                          <div className="font-mono text-[10px] text-[#737373]">{rad.value}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Shadows */}
            {spec.shadows.length > 0 && (
              <section>
                <h2 className="mb-4 text-base font-semibold text-[#F5F5F5]">Elevation & Shadows</h2>
                <div
                  className="ds-stage grid grid-cols-1 gap-4 rounded-lg border border-[#262626] p-6 sm:grid-cols-2 lg:grid-cols-4"
                  data-ds-theme={systemTheme}
                >
                  {spec.shadows.map((sh) => (
                    <div
                      key={sh.name}
                      className="rounded-lg p-4"
                      style={{
                        backgroundColor: "var(--ds-surface, var(--ds-bg, #ffffff))",
                        boxShadow: sh[systemTheme],
                      }}
                    >
                      <div className="font-mono text-xs font-semibold">{sh.name}</div>
                      <div className="mt-1 truncate font-mono text-[10px] opacity-65">
                        {sh[systemTheme]}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Motion Tokens */}
            {spec.motion.length > 0 && (
              <section>
                <h2 className="mb-4 text-base font-semibold text-[#F5F5F5]">Motion Tokens</h2>
                <div className="overflow-hidden rounded-lg border border-[#262626] bg-[#0A0A0A]">
                  {spec.motion.map((tok) => (
                    <MotionPreviewRow key={tok.name} token={tok} />
                  ))}
                </div>
              </section>
            )}

            {/* Interactive Component Matrix */}
            {spec.components.length > 0 && (
              <section>
                <div className="mb-4 flex items-baseline justify-between">
                  <h2 className="text-base font-semibold text-[#F5F5F5]">
                    Component Matrix ({spec.components.length})
                  </h2>
                  <span className="text-xs text-[#737373]">
                    Interactive previews scoped to {systemTheme} theme
                  </span>
                </div>
                <div className="space-y-4">
                  {spec.components.map((comp) => (
                    <ComponentMatrixCard
                      key={comp.id}
                      comp={comp}
                      previewTheme={systemTheme}
                      highlighted={highlightedComponentId === comp.id}
                      onCopy={(label, text) => handleCopy(label, text)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* VIEW 3: EXTRACT                                                    */}
      {/* ================================================================== */}
      {activeView === "extract" && (
        <div className="flex min-h-0 flex-1 flex-col bg-[#000000]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#0A0A0A] px-4 py-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: "prompt", label: "Agent Prompt" },
                  { id: "theme", label: "theme.css" },
                  { id: "tailwind", label: "tailwind.theme.css" },
                  { id: "tokens", label: "tokens.json" },
                  { id: "components", label: "Components" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExtractTab(tab.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                    extractTab === tab.id
                      ? "bg-[#F5F5F5] text-[#000000]"
                      : "text-[#D4D4D4] hover:bg-[#111111] hover:text-[#F5F5F5]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                handleCopy(
                  activeExtractPayload.filename,
                  activeExtractPayload.content,
                  `extract-${extractTab}`,
                )
              }
              className="inline-flex h-7 items-center gap-1.5 rounded border border-[#262626] bg-[#F5F5F5] px-2.5 text-xs font-medium text-[#000000] hover:bg-[#D4D4D4]"
            >
              {copiedId === `extract-${extractTab}` ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy {activeExtractPayload.filename}</span>
                </>
              )}
            </button>
          </div>

          {extractTab === "components" && spec.components.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#262626] bg-[#0A0A0A] px-4 py-2">
              {spec.components.map((comp) => (
                <button
                  key={comp.id}
                  type="button"
                  onClick={() => setSelectedExtractCompId(comp.id)}
                  className={`rounded border px-2 py-1 text-xs font-medium ${
                    selectedExtractCompId === comp.id
                      ? "border-[#F5F5F5] bg-[#111111] text-[#F5F5F5]"
                      : "border-[#262626] bg-[#000000] text-[#737373] hover:text-[#D4D4D4]"
                  }`}
                >
                  {comp.name}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 overflow-auto p-4">
            <div className="mx-auto max-w-5xl overflow-hidden rounded-lg border border-[#262626] bg-[#0A0A0A]">
              <div className="flex items-center justify-between border-b border-[#262626] bg-[#111111] px-4 py-2 text-xs">
                <span className="font-mono text-[#D4D4D4]">{activeExtractPayload.filename}</span>
                <span className="font-mono text-[11px] text-[#737373]">
                  {activeExtractPayload.content.split("\n").length} lines ·{" "}
                  {activeExtractPayload.content.length} chars
                </span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-[#D4D4D4]">
                <code>{activeExtractPayload.content}</code>
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODAL: RELEASE NOTES                                               */}
      {/* ================================================================== */}
      {releaseNotesOpen && spec.releaseNotes && spec.releaseNotes.length > 0 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wb-release-notes-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Close release notes"
            onClick={() => setReleaseNotesOpen(false)}
            className="fixed inset-0 bg-[#000000]/80"
          />
          <div className="relative z-10 flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#262626] bg-[#0A0A0A] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 id="wb-release-notes-title" className="text-sm font-semibold text-[#F5F5F5]">
                  Release Notes
                </h2>
                {versionLabel && (
                  <span className="rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10.5px] text-[#D4D4D4]">
                    {versionLabel}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setReleaseNotesOpen(false)}
                aria-label="Close release notes"
                className="text-[#737373] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-[#262626] overflow-y-auto px-4 py-2">
              {spec.releaseNotes.map((entry, idx) => {
                const entryVersion = formatVersionLabel(entry.version);
                return (
                  <div key={`${entry.version}-${idx}`} className="space-y-2.5 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${
                            idx === 0
                              ? "border-[#F5F5F5]/30 bg-[#F5F5F5] text-[#000000]"
                              : "border-[#262626] bg-[#111111] text-[#F5F5F5]"
                          }`}
                        >
                          {entryVersion}
                        </span>
                        {idx === 0 && (
                          <span className="rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 text-[10px] font-medium text-[#A3A3A3]">
                            Latest
                          </span>
                        )}
                      </div>
                      {entry.date && (
                        <span className="font-mono text-[11px] text-[#737373]">{entry.date}</span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-[#D4D4D4]">{entry.summary}</p>
                    {entry.changes && entry.changes.length > 0 && (
                      <ul className="space-y-1 pl-4 text-xs text-[#D4D4D4] list-disc marker:text-[#737373]">
                        {entry.changes.map((item) => (
                          <li key={item} className="leading-relaxed">
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                    {entry.breaking && entry.breaking.length > 0 && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3">
                        <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                          Breaking
                        </div>
                        <ul className="space-y-1 pl-4 text-xs text-rose-200 list-disc marker:text-rose-400">
                          {entry.breaking.map((item) => (
                            <li key={item} className="leading-relaxed">
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* MODAL: KEYBOARD SHORTCUTS                                          */}
      {/* ================================================================== */}
      {shortcutsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/80 p-4">
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-[#262626] bg-[#0A0A0A] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3">
              <h2 className="text-sm font-semibold text-[#F5F5F5]">Keyboard Shortcuts</h2>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close shortcuts"
                className="text-[#737373] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-[#262626] px-4 py-2 text-xs">
              {[
                { keys: "p / ⌘⇧P", desc: "Toggle Live Preview (website walkthrough)" },
                { keys: "⌘K / ⇧S", desc: "Open Scenario Switcher & Creator modal" },
                { keys: "1 / 2 / 3", desc: "Switch Screens / System / Extract" },
                { keys: "d", desc: "Toggle Light / Dark stage theme" },
                { keys: "i", desc: "Toggle Inspect / Redline mode" },
                { keys: "r", desc: "Reset active screen flow" },
                { keys: "[ / ]", desc: "Previous / Next screen" },
                { keys: "?", desc: "Toggle shortcuts dialog" },
                { keys: "Esc", desc: "Close modals, inspector, or exit Live Preview" },
              ].map((row) => (
                <div key={row.keys} className="flex items-center justify-between py-2">
                  <span className="text-[#D4D4D4]">{row.desc}</span>
                  <kbd className="rounded border border-[#262626] bg-[#111111] px-2 py-0.5 font-mono text-[11px] text-[#F5F5F5]">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {scenarioModalNode}

      {/* ================================================================== */}
      {/* MODAL: CLIPBOARD FALLBACK (sandbox-safe)                           */}
      {/* ================================================================== */}
      {copyFallback && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/80 p-4">
          <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#262626] bg-[#0A0A0A] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[#F5F5F5]">Copy {copyFallback.title}</h2>
                <p className="text-[11px] text-[#737373]">
                  Clipboard access is restricted in this sandbox. Press Cmd/Ctrl+C to copy.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCopyFallback(null)}
                aria-label="Close copy dialog"
                className="text-[#737373] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                readOnly
                value={copyFallback.content}
                onFocus={(e) => e.currentTarget.select()}
                className="h-72 w-full rounded border border-[#262626] bg-[#000000] p-3 font-mono text-xs text-[#D4D4D4] focus:border-[#737373] focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Workbench;
