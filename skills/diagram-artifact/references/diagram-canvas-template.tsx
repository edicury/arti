import {
  ArrowRight,
  Check,
  ChevronDown,
  Circle,
  Code2,
  Copy,
  Database,
  Diamond,
  Download,
  FileJson,
  GitFork,
  Group,
  Hand,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Minus,
  Moon,
  MousePointer2,
  Plus,
  Redo2,
  Save,
  Send,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  Trash2,
  Type,
  Undo2,
  Unlock,
  User,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ============================================================================
// Exported Co-Editing Schema
// ============================================================================

export type DiagramKind =
  | "architecture"
  | "system"
  | "sequence"
  | "flow"
  | "er"
  | "mindmap"
  | "journey"
  | "brainstorm"
  | "freeform";

export type DiagramDirection = "LR" | "TD" | "free";

export type NodeType = "rect" | "rounded" | "diamond" | "database" | "group" | "sticky" | "text";

export type SemanticColor =
  | "slate"
  | "blue"
  | "indigo"
  | "emerald"
  | "amber"
  | "rose"
  | "violet"
  | "cyan"
  | (string & {});

export interface StickyReply {
  author: "human" | "agent";
  text: string;
  at?: string;
}

export interface DiagramNode {
  id: string;
  type: NodeType;
  label: string;
  sublabel?: string;
  icon?: string;
  color?: SemanticColor;
  tags?: string[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  parentId?: string;
  locked?: boolean;
  author?: "human" | "agent";
  status?: "open" | "working" | "resolved";
  resolved?: boolean;
  anchorId?: string;
  replies?: StickyReply[];
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: "solid" | "dashed" | "dotted";
  arrow?: "end" | "both" | "none";
  routing?: "bezier" | "orthogonal" | "straight";
  color?: SemanticColor;
}

export interface DiagramViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface DiagramDocument {
  schemaVersion: 1;
  title: string;
  description?: string;
  kind: DiagramKind;
  direction?: DiagramDirection;
  theme?: "dark" | "light";
  viewport?: DiagramViewport;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

export interface DiagramCanvasProps {
  document?: DiagramDocument;
  initialDiagram?: DiagramDocument;
  onChange?: (doc: DiagramDocument) => void;
}

// ============================================================================
// Bridge & Internal Types
// ============================================================================

interface ArtiHostCapabilities {
  mode?: "studio" | "share" | "embed";
  canSave?: boolean;
  canFork?: boolean;
  versionNumber?: number;
}

interface ArtiSaveResult {
  ok?: boolean;
  versionNumber?: number;
  error?: string;
  code?: string;
}

interface ArtiBridge {
  protocol?: string;
  artifactId?: string;
  versionNumber?: number;
  canSave?: boolean;
  canFork?: boolean;
  getCapabilities?: () => ArtiHostCapabilities | null;
  onCapabilities?: (cb: (caps: ArtiHostCapabilities) => void) => () => void;
  saveFile?: (
    path: string,
    content: string,
    opts?: { changeSummary?: string },
  ) => Promise<ArtiSaveResult | undefined>;
  requestFork?: () => void;
  fork?: (opts?: {
    files?: Record<string, string>;
    changeSummary?: string;
  }) => Promise<ArtiSaveResult | undefined>;
  setExporter?: (fn: ((format: string) => string | null | Promise<string | null>) | null) => void;
  emitError?: (message: string, details?: Record<string, unknown>) => void;
}

declare global {
  interface Window {
    __artiBridge?: ArtiBridge;
  }
}

type ToolMode =
  | "select"
  | "hand"
  | "rect"
  | "rounded"
  | "diamond"
  | "database"
  | "group"
  | "connector"
  | "sticky"
  | "text";

type CanvasTheme = "dark" | "light";
type ResizeHandle = "nw" | "ne" | "sw" | "se";
type PortSide = "N" | "S" | "E" | "W";

interface ResolvedNode extends DiagramNode {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SnapGuide {
  orientation: "vertical" | "horizontal";
  pos: number;
  start: number;
  end: number;
}

interface InlineEditState {
  targetType: "node" | "edge";
  id: string;
  value: string;
  multiline: boolean;
}

type SaveState = "saved" | "unsaved" | "saving" | "local" | "error";

// ============================================================================
// Constants & Semantic Color Tokens
// ============================================================================

const SEMANTIC_COLOR_KEYS = [
  "slate",
  "blue",
  "indigo",
  "emerald",
  "amber",
  "rose",
  "violet",
  "cyan",
] as const;

interface ColorTokens {
  fill: string;
  stroke: string;
  accent: string;
  text: string;
  subtext: string;
  tagBg: string;
  tagText: string;
  groupFill: string;
  groupStroke: string;
  stickyFill: string;
  stickyFold: string;
}

const DARK_COLORS: Record<string, ColorTokens> = {
  slate: {
    fill: "#14161a",
    stroke: "#343a46",
    accent: "#94a3b8",
    text: "#f1f5f9",
    subtext: "#94a3b8",
    tagBg: "#1e2430",
    tagText: "#cbd5e1",
    groupFill: "rgba(30, 41, 59, 0.24)",
    groupStroke: "#334155",
    stickyFill: "#22262e",
    stickyFold: "#334155",
  },
  blue: {
    fill: "#101b2e",
    stroke: "#2563eb",
    accent: "#60a5fa",
    text: "#eff6ff",
    subtext: "#93c5fd",
    tagBg: "#172a4a",
    tagText: "#bfdbfe",
    groupFill: "rgba(37, 99, 235, 0.10)",
    groupStroke: "#1d4ed8",
    stickyFill: "#14243e",
    stickyFold: "#2563eb",
  },
  indigo: {
    fill: "#161630",
    stroke: "#4f46e5",
    accent: "#818cf8",
    text: "#eef2ff",
    subtext: "#a5b4fc",
    tagBg: "#21204a",
    tagText: "#c7d2fe",
    groupFill: "rgba(79, 70, 229, 0.11)",
    groupStroke: "#4338ca",
    stickyFill: "#1d1d42",
    stickyFold: "#4f46e5",
  },
  emerald: {
    fill: "#0d221c",
    stroke: "#059669",
    accent: "#34d399",
    text: "#ecfdf5",
    subtext: "#6ee7b7",
    tagBg: "#12342a",
    tagText: "#a7f3d0",
    groupFill: "rgba(5, 150, 105, 0.10)",
    groupStroke: "#047857",
    stickyFill: "#112d24",
    stickyFold: "#059669",
  },
  amber: {
    fill: "#261c0c",
    stroke: "#d97706",
    accent: "#fbbf24",
    text: "#fffbeb",
    subtext: "#fcd34d",
    tagBg: "#3b290e",
    tagText: "#fde68a",
    groupFill: "rgba(217, 119, 6, 0.10)",
    groupStroke: "#b45309",
    stickyFill: "#2c210b",
    stickyFold: "#b45309",
  },
  rose: {
    fill: "#29121a",
    stroke: "#e11d48",
    accent: "#fb7185",
    text: "#fff1f2",
    subtext: "#fda4af",
    tagBg: "#3f1826",
    tagText: "#fecdd3",
    groupFill: "rgba(225, 29, 72, 0.10)",
    groupStroke: "#be123c",
    stickyFill: "#33141f",
    stickyFold: "#e11d48",
  },
  violet: {
    fill: "#1e1430",
    stroke: "#7c3aed",
    accent: "#a78bfa",
    text: "#f5f3ff",
    subtext: "#c4b5fd",
    tagBg: "#2e1c4a",
    tagText: "#ddd6fe",
    groupFill: "rgba(124, 58, 237, 0.11)",
    groupStroke: "#6d28d9",
    stickyFill: "#26183e",
    stickyFold: "#7c3aed",
  },
  cyan: {
    fill: "#0d2229",
    stroke: "#0891b2",
    accent: "#22d3ee",
    text: "#ecfeff",
    subtext: "#67e8f9",
    tagBg: "#12343f",
    tagText: "#a5f3fc",
    groupFill: "rgba(8, 145, 178, 0.10)",
    groupStroke: "#0e7490",
    stickyFill: "#102d36",
    stickyFold: "#0891b2",
  },
};

const LIGHT_COLORS: Record<string, ColorTokens> = {
  slate: {
    fill: "#ffffff",
    stroke: "#94a3b8",
    accent: "#475569",
    text: "#0f172a",
    subtext: "#475569",
    tagBg: "#f1f5f9",
    tagText: "#334155",
    groupFill: "rgba(241, 245, 249, 0.65)",
    groupStroke: "#94a3b8",
    stickyFill: "#f8fafc",
    stickyFold: "#cbd5e1",
  },
  blue: {
    fill: "#eff6ff",
    stroke: "#2563eb",
    accent: "#1d4ed8",
    text: "#0f172a",
    subtext: "#1e40af",
    tagBg: "#dbeafe",
    tagText: "#1e40af",
    groupFill: "rgba(219, 234, 254, 0.45)",
    groupStroke: "#3b82f6",
    stickyFill: "#dbeafe",
    stickyFold: "#93c5fd",
  },
  indigo: {
    fill: "#eef2ff",
    stroke: "#4f46e5",
    accent: "#4338ca",
    text: "#0f172a",
    subtext: "#3730a3",
    tagBg: "#e0e7ff",
    tagText: "#3730a3",
    groupFill: "rgba(224, 231, 255, 0.45)",
    groupStroke: "#6366f1",
    stickyFill: "#e0e7ff",
    stickyFold: "#a5b4fc",
  },
  emerald: {
    fill: "#ecfdf5",
    stroke: "#059669",
    accent: "#047857",
    text: "#064e3b",
    subtext: "#047857",
    tagBg: "#d1fae5",
    tagText: "#065f46",
    groupFill: "rgba(209, 250, 229, 0.45)",
    groupStroke: "#10b981",
    stickyFill: "#d1fae5",
    stickyFold: "#6ee7b7",
  },
  amber: {
    fill: "#fffbeb",
    stroke: "#d97706",
    accent: "#b45309",
    text: "#451a03",
    subtext: "#92400e",
    tagBg: "#fef3c7",
    tagText: "#92400e",
    groupFill: "rgba(254, 243, 199, 0.50)",
    groupStroke: "#f59e0b",
    stickyFill: "#fef3c7",
    stickyFold: "#fcd34d",
  },
  rose: {
    fill: "#fff1f2",
    stroke: "#e11d48",
    accent: "#be123c",
    text: "#4c0519",
    subtext: "#9f1239",
    tagBg: "#ffe4e6",
    tagText: "#9f1239",
    groupFill: "rgba(255, 228, 230, 0.45)",
    groupStroke: "#f43f5e",
    stickyFill: "#ffe4e6",
    stickyFold: "#fda4af",
  },
  violet: {
    fill: "#f5f3ff",
    stroke: "#7c3aed",
    accent: "#6d28d9",
    text: "#2e1065",
    subtext: "#5b21b6",
    tagBg: "#ede9fe",
    tagText: "#5b21b6",
    groupFill: "rgba(237, 233, 254, 0.45)",
    groupStroke: "#8b5cf6",
    stickyFill: "#ede9fe",
    stickyFold: "#c4b5fd",
  },
  cyan: {
    fill: "#ecfeff",
    stroke: "#0891b2",
    accent: "#0e7490",
    text: "#083344",
    subtext: "#155e75",
    tagBg: "#cffafe",
    tagText: "#155e75",
    groupFill: "rgba(207, 250, 254, 0.45)",
    groupStroke: "#06b6d4",
    stickyFill: "#cffafe",
    stickyFold: "#67e8f9",
  },
};

function getColorTokens(color: SemanticColor | undefined, theme: CanvasTheme): ColorTokens {
  const palette = theme === "dark" ? DARK_COLORS : LIGHT_COLORS;
  const key = color && color in palette ? color : "slate";
  const base = palette[key] ?? palette.slate;
  if (color && !(color in palette) && (color.startsWith("#") || color.startsWith("rgb"))) {
    return {
      ...base,
      stroke: color,
      accent: color,
      groupStroke: color,
    };
  }
  return base;
}

const SWATCH_HEX: Record<string, string> = {
  slate: "#64748b",
  blue: "#3b82f6",
  indigo: "#6366f1",
  emerald: "#10b981",
  amber: "#f59e0b",
  rose: "#f43f5e",
  violet: "#8b5cf6",
  cyan: "#06b6d4",
};

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;
const SNAP_THRESHOLD = 6;
const HISTORY_LIMIT = 60;

// ============================================================================
// Geometry, Smart Partial Auto-Placement, & Layered Auto-Layout
// ============================================================================

function defaultNodeSize(type: NodeType): { w: number; h: number } {
  switch (type) {
    case "rect":
      return { w: 184, h: 72 };
    case "rounded":
      return { w: 176, h: 64 };
    case "diamond":
      return { w: 140, h: 96 };
    case "database":
      return { w: 164, h: 88 };
    case "group":
      return { w: 360, h: 240 };
    case "sticky":
      return { w: 220, h: 126 };
    case "text":
      return { w: 180, h: 42 };
  }
}

function hasExplicitPos(node: DiagramNode): boolean {
  return (
    typeof node.x === "number" &&
    Number.isFinite(node.x) &&
    typeof node.y === "number" &&
    Number.isFinite(node.y)
  );
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: Box, b: Box, pad = 16): boolean {
  return (
    a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y
  );
}

function nudgeCollisionFree(
  candidate: Box,
  obstacles: Box[],
  stepX: number,
  stepY: number,
  pad = 16,
  maxSteps = 40,
): { x: number; y: number } {
  let x = candidate.x;
  let y = candidate.y;
  for (let i = 0; i < maxSteps; i += 1) {
    const test: Box = { x, y, w: candidate.w, h: candidate.h };
    const hit = obstacles.some((o) => boxesOverlap(test, o, pad));
    if (!hit) {
      return { x, y };
    }
    x += stepX;
    y += stepY;
  }
  return { x, y };
}

function resolveInitialLayout(doc: DiagramDocument): DiagramDocument {
  const dir: DiagramDirection = doc.direction ?? "LR";
  const placedMap = new Map<string, ResolvedNode>();
  const unplaced: DiagramNode[] = [];

  for (const raw of doc.nodes) {
    const def = defaultNodeSize(raw.type);
    const w = typeof raw.w === "number" && Number.isFinite(raw.w) ? raw.w : def.w;
    const h = typeof raw.h === "number" && Number.isFinite(raw.h) ? raw.h : def.h;
    if (hasExplicitPos(raw)) {
      placedMap.set(raw.id, {
        ...raw,
        x: raw.x as number,
        y: raw.y as number,
        w,
        h,
      });
    } else {
      unplaced.push({ ...raw, w, h });
    }
  }

  if (unplaced.length === 0) {
    return {
      ...doc,
      nodes: doc.nodes.map((n) => placedMap.get(n.id) ?? (n as ResolvedNode)),
    };
  }

  const getSolidObstacles = (excludeId?: string): Box[] => {
    const list: Box[] = [];
    for (const n of placedMap.values()) {
      if (n.id === excludeId || n.type === "group") continue;
      list.push({ x: n.x, y: n.y, w: n.w, h: n.h });
    }
    return list;
  };

  // Pass 1: place unplaced groups first if they have no parent, or leave for later
  // Place unplaced nodes with parentId whose parent is already placed
  const remaining: DiagramNode[] = [];
  for (const node of unplaced) {
    if (node.parentId && node.type !== "sticky") {
      const parent = placedMap.get(node.parentId);
      if (parent) {
        const w = node.w ?? defaultNodeSize(node.type).w;
        const h = node.h ?? defaultNodeSize(node.type).h;
        const siblings = Array.from(placedMap.values()).filter(
          (n) => n.parentId === parent.id && n.type !== "group",
        );
        const padX = 24;
        const padTop = 44;
        const gapX = 24;
        const gapY = 24;
        let cx = parent.x + padX;
        let cy = parent.y + padTop;
        let placed = false;

        for (let row = 0; row < 12 && !placed; row += 1) {
          for (let col = 0; col < 3 && !placed; col += 1) {
            const tx = parent.x + padX + col * (w + gapX);
            const ty = parent.y + padTop + row * (h + gapY);
            const candidate: Box = { x: tx, y: ty, w, h };
            if (!siblings.some((s) => boxesOverlap(candidate, s, 12))) {
              cx = tx;
              cy = ty;
              placed = true;
            }
          }
        }

        placedMap.set(node.id, { ...node, x: cx, y: cy, w, h });
        // Auto-expand parent group bounds if needed
        const neededW = cx + w + padX - parent.x;
        const neededH = cy + h + 24 - parent.y;
        if (neededW > parent.w || neededH > parent.h) {
          placedMap.set(parent.id, {
            ...parent,
            w: Math.max(parent.w, neededW),
            h: Math.max(parent.h, neededH),
          });
        }
        continue;
      }
    }
    remaining.push(node);
  }

  // Pass 2: iteratively place connected non-sticky nodes downstream of placed neighbors
  let pending = remaining;
  let progress = true;
  while (progress && pending.length > 0) {
    progress = false;
    const nextPending: DiagramNode[] = [];
    for (const node of pending) {
      if (node.type === "sticky" || node.type === "group") {
        nextPending.push(node);
        continue;
      }
      const w = node.w ?? defaultNodeSize(node.type).w;
      const h = node.h ?? defaultNodeSize(node.type).h;

      // Prefer incoming edge from an already-placed source
      const incoming = doc.edges.find((e) => e.to === node.id && placedMap.has(e.from));
      const outgoing = !incoming
        ? doc.edges.find((e) => e.from === node.id && placedMap.has(e.to))
        : undefined;

      if (incoming) {
        const src = placedMap.get(incoming.from) as ResolvedNode;
        const baseX = dir === "TD" ? src.x : src.x + Math.max(src.w + 66, 250);
        const baseY = dir === "TD" ? src.y + Math.max(src.h + 58, 130) : src.y;
        const pos = nudgeCollisionFree(
          { x: baseX, y: baseY, w, h },
          getSolidObstacles(node.id),
          dir === "TD" ? w + 36 : 0,
          dir === "TD" ? 0 : h + 32,
        );
        placedMap.set(node.id, { ...node, x: pos.x, y: pos.y, w, h });
        progress = true;
      } else if (outgoing) {
        const tgt = placedMap.get(outgoing.to) as ResolvedNode;
        const baseX = dir === "TD" ? tgt.x : tgt.x - Math.max(w + 66, 250);
        const baseY = dir === "TD" ? tgt.y - Math.max(h + 58, 130) : tgt.y;
        const pos = nudgeCollisionFree(
          { x: baseX, y: baseY, w, h },
          getSolidObstacles(node.id),
          dir === "TD" ? w + 36 : 0,
          dir === "TD" ? 0 : h + 32,
        );
        placedMap.set(node.id, { ...node, x: pos.x, y: pos.y, w, h });
        progress = true;
      } else {
        nextPending.push(node);
      }
    }
    pending = nextPending;
  }

  // Pass 3: place stickies with anchorId to the right of their anchor
  const stillPending: DiagramNode[] = [];
  for (const node of pending) {
    if (node.type === "sticky" && node.anchorId) {
      const anchor = placedMap.get(node.anchorId);
      if (anchor) {
        const w = node.w ?? defaultNodeSize("sticky").w;
        const h = node.h ?? defaultNodeSize("sticky").h;
        const pos = nudgeCollisionFree(
          { x: anchor.x + anchor.w + 24, y: anchor.y, w, h },
          getSolidObstacles(node.id),
          0,
          h + 18,
          12,
        );
        placedMap.set(node.id, { ...node, x: pos.x, y: pos.y, w, h });
        continue;
      }
    }
    stillPending.push(node);
  }

  // Pass 4: isolated unplaced nodes placed cleanly in a row below existing bounds
  if (stillPending.length > 0) {
    let minX = 80;
    let maxY = 80;
    if (placedMap.size > 0) {
      minX = Number.POSITIVE_INFINITY;
      maxY = Number.NEGATIVE_INFINITY;
      for (const n of placedMap.values()) {
        minX = Math.min(minX, n.x);
        maxY = Math.max(maxY, n.y + n.h);
      }
      maxY += 72;
    }

    let cursorX = minX;
    let cursorY = maxY;
    let rowHeight = 0;
    let colCount = 0;

    for (const node of stillPending) {
      const def = defaultNodeSize(node.type);
      const w = node.w ?? def.w;
      const h = node.h ?? def.h;
      if (colCount >= 4) {
        cursorX = minX;
        cursorY += rowHeight + 36;
        rowHeight = 0;
        colCount = 0;
      }
      const pos = nudgeCollisionFree(
        { x: cursorX, y: cursorY, w, h },
        getSolidObstacles(node.id),
        0,
        h + 24,
        14,
      );
      placedMap.set(node.id, { ...node, x: pos.x, y: pos.y, w, h });
      cursorX = pos.x + w + 32;
      rowHeight = Math.max(rowHeight, h);
      colCount += 1;
    }
  }

  return {
    ...doc,
    nodes: doc.nodes.map((n) => placedMap.get(n.id) ?? (n as ResolvedNode)),
  };
}

function runAutoLayout(doc: DiagramDocument, direction: "LR" | "TD"): DiagramDocument {
  const nodes = doc.nodes.map((n) => {
    const def = defaultNodeSize(n.type);
    return {
      ...n,
      x: typeof n.x === "number" ? n.x : 80,
      y: typeof n.y === "number" ? n.y : 80,
      w: typeof n.w === "number" ? n.w : def.w,
      h: typeof n.h === "number" ? n.h : def.h,
    };
  });

  const lockedObstacles: Box[] = nodes
    .filter((n) => n.locked && n.type !== "group")
    .map((n) => ({ x: n.x, y: n.y, w: n.w, h: n.h }));

  const movable = nodes.filter((n) => !n.locked && n.type !== "sticky" && n.type !== "group");
  const movableIds = new Set(movable.map((n) => n.id));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // Build adjacency for movable nodes
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const n of movable) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }

  for (const e of doc.edges) {
    if (movableIds.has(e.from) && movableIds.has(e.to) && e.from !== e.to) {
      outgoing.get(e.from)?.push(e.to);
      incoming.get(e.to)?.push(e.from);
      inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
    }
  }

  // Kahn's topological layering with cycle fallback
  const rank = new Map<string, number>();
  const queue: string[] = [];
  for (const n of movable) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
      rank.set(n.id, 0);
    }
  }

  const visited = new Set<string>();
  while (visited.size < movable.length) {
    if (queue.length === 0) {
      // Break cycle deterministically
      const next = movable.find((n) => !visited.has(n.id));
      if (!next) break;
      queue.push(next.id);
      if (!rank.has(next.id)) rank.set(next.id, 0);
    }
    const id = queue.shift() as string;
    if (visited.has(id)) continue;
    visited.add(id);
    const currentRank = rank.get(id) ?? 0;
    for (const tgt of outgoing.get(id) ?? []) {
      rank.set(tgt, Math.max(rank.get(tgt) ?? 0, currentRank + 1));
      const deg = (inDegree.get(tgt) ?? 1) - 1;
      inDegree.set(tgt, deg);
      if (deg <= 0 && !visited.has(tgt)) {
        queue.push(tgt);
      }
    }
  }

  // Group by layer
  const layers = new Map<number, ResolvedNode[]>();
  for (const n of movable) {
    const r = rank.get(n.id) ?? 0;
    const list = layers.get(r) ?? [];
    list.push(n);
    layers.set(r, list);
  }

  const sortedRanks = Array.from(layers.keys()).sort((a, b) => a - b);
  const orderIndex = new Map<string, number>();

  // Barycenter ordering to reduce crossings
  for (const r of sortedRanks) {
    const list = layers.get(r) ?? [];
    if (r > 0) {
      list.sort((a, b) => {
        const predsA = incoming.get(a.id) ?? [];
        const predsB = incoming.get(b.id) ?? [];
        const avgA =
          predsA.length > 0
            ? predsA.reduce((acc, p) => acc + (orderIndex.get(p) ?? 0), 0) / predsA.length
            : Number.POSITIVE_INFINITY;
        const avgB =
          predsB.length > 0
            ? predsB.reduce((acc, p) => acc + (orderIndex.get(p) ?? 0), 0) / predsB.length
            : Number.POSITIVE_INFINITY;
        return avgA - avgB;
      });
    }
    list.forEach((n, idx) => {
      orderIndex.set(n.id, idx);
    });
  }

  const startX = 100;
  const startY = 100;
  const layerGap = direction === "LR" ? 90 : 76;
  const itemGap = direction === "LR" ? 36 : 44;

  let primaryOffset = direction === "LR" ? startX : startY;
  const placedBoxes: Box[] = [...lockedObstacles];

  for (const r of sortedRanks) {
    const list = layers.get(r) ?? [];
    const maxPrimary = list.reduce(
      (m, n) => Math.max(m, direction === "LR" ? n.w : n.h),
      direction === "LR" ? 184 : 72,
    );
    const totalSecondary = list.reduce(
      (sum, n, idx) => sum + (direction === "LR" ? n.h : n.w) + (idx > 0 ? itemGap : 0),
      0,
    );
    let secondaryOffset = (direction === "LR" ? startY : startX) - totalSecondary / 2 + 160;

    for (const n of list) {
      const rawX = direction === "LR" ? primaryOffset : secondaryOffset;
      const rawY = direction === "LR" ? secondaryOffset : primaryOffset;
      const pos = nudgeCollisionFree(
        { x: Math.round(rawX), y: Math.round(rawY), w: n.w, h: n.h },
        placedBoxes,
        direction === "LR" ? 0 : n.w + 28,
        direction === "LR" ? n.h + 24 : 0,
        14,
      );
      n.x = pos.x;
      n.y = pos.y;
      placedBoxes.push({ x: n.x, y: n.y, w: n.w, h: n.h });
      secondaryOffset += (direction === "LR" ? n.h : n.w) + itemGap;
    }

    primaryOffset += maxPrimary + layerGap;
  }

  // Fit unlocked groups around their children
  for (const n of nodes) {
    if (n.type !== "group" || n.locked) continue;
    const children = nodes.filter((c) => c.parentId === n.id);
    if (children.length === 0) continue;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const c of children) {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x + c.w);
      maxY = Math.max(maxY, c.y + c.h);
    }
    n.x = Math.round(minX - 28);
    n.y = Math.round(minY - 46);
    n.w = Math.round(maxX - minX + 56);
    n.h = Math.round(maxY - minY + 72);
  }

  // Re-anchor unlocked anchored stickies neatly beside their anchor
  for (const n of nodes) {
    if (n.type !== "sticky" || n.locked || !n.anchorId) continue;
    const anchor = nodeById.get(n.anchorId);
    if (!anchor) continue;
    const pos = nudgeCollisionFree(
      { x: anchor.x + anchor.w + 24, y: anchor.y, w: n.w, h: n.h },
      placedBoxes,
      0,
      n.h + 18,
      12,
    );
    n.x = pos.x;
    n.y = pos.y;
    placedBoxes.push({ x: n.x, y: n.y, w: n.w, h: n.h });
  }

  return {
    ...doc,
    direction,
    nodes,
  };
}

// ============================================================================
// Edge Routing & Geometry Helpers
// ============================================================================

interface Point {
  x: number;
  y: number;
}

function getPortPoint(node: ResolvedNode, side: PortSide): Point {
  switch (side) {
    case "N":
      return { x: node.x + node.w / 2, y: node.y };
    case "S":
      return { x: node.x + node.w / 2, y: node.y + node.h };
    case "E":
      return { x: node.x + node.w, y: node.y + node.h / 2 };
    case "W":
      return { x: node.x, y: node.y + node.h / 2 };
  }
}

function choosePorts(
  src: ResolvedNode,
  tgt: ResolvedNode,
): { fromSide: PortSide; toSide: PortSide } {
  const scx = src.x + src.w / 2;
  const scy = src.y + src.h / 2;
  const tcx = tgt.x + tgt.w / 2;
  const tcy = tgt.y + tgt.h / 2;
  const dx = tcx - scx;
  const dy = tcy - scy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { fromSide: "E", toSide: "W" } : { fromSide: "W", toSide: "E" };
  }
  return dy >= 0 ? { fromSide: "S", toSide: "N" } : { fromSide: "N", toSide: "S" };
}

function computeEdgePath(
  src: ResolvedNode,
  tgt: ResolvedNode,
  routing: "bezier" | "orthogonal" | "straight" = "bezier",
): { path: string; mid: Point } {
  const { fromSide, toSide } = choosePorts(src, tgt);
  const p1 = getPortPoint(src, fromSide);
  const p2 = getPortPoint(tgt, toSide);

  if (routing === "straight") {
    return {
      path: `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`,
      mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
    };
  }

  if (routing === "orthogonal") {
    const horizontal = fromSide === "E" || fromSide === "W";
    if (horizontal) {
      const mx = (p1.x + p2.x) / 2;
      return {
        path: `M ${p1.x} ${p1.y} L ${mx} ${p1.y} L ${mx} ${p2.y} L ${p2.x} ${p2.y}`,
        mid: { x: mx, y: (p1.y + p2.y) / 2 },
      };
    }
    const my = (p1.y + p2.y) / 2;
    return {
      path: `M ${p1.x} ${p1.y} L ${p1.x} ${my} L ${p2.x} ${my} L ${p2.x} ${p2.y}`,
      mid: { x: (p1.x + p2.x) / 2, y: my },
    };
  }

  // Smooth cubic bezier
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const offset = Math.min(Math.max(dist * 0.4, 36), 140);
  const c1: Point = {
    x: p1.x + (fromSide === "E" ? offset : fromSide === "W" ? -offset : 0),
    y: p1.y + (fromSide === "S" ? offset : fromSide === "N" ? -offset : 0),
  };
  const c2: Point = {
    x: p2.x + (toSide === "E" ? offset : toSide === "W" ? -offset : 0),
    y: p2.y + (toSide === "S" ? offset : toSide === "N" ? -offset : 0),
  };

  // Evaluate cubic bezier at t = 0.5
  const mid: Point = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  };

  return {
    path: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
    mid,
  };
}

function getStrokeDasharray(style: DiagramEdge["style"]): string | undefined {
  if (style === "dashed") return "7 5";
  if (style === "dotted") return "2.5 4.5";
  return undefined;
}

// ============================================================================
// Exporters (Standalone SVG, 2x PNG, JSON, Mermaid)
// ============================================================================

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapTextLines(text: string, maxChars: number, maxLines = 4): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
      }
      if (lines.length >= maxLines) break;
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length >= maxLines) break;
  }
  return lines.slice(0, maxLines);
}

function computeDocBounds(nodes: ResolvedNode[]): Box {
  if (nodes.length === 0) {
    return { x: 0, y: 0, w: 800, h: 500 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  return { x: minX, y: minY, w: Math.max(maxX - minX, 200), h: Math.max(maxY - minY, 160) };
}

function buildStandaloneSvg(doc: DiagramDocument, theme: CanvasTheme): string {
  const nodes = doc.nodes.map((n) => {
    const def = defaultNodeSize(n.type);
    return {
      ...n,
      x: n.x ?? 0,
      y: n.y ?? 0,
      w: n.w ?? def.w,
      h: n.h ?? def.h,
    };
  });
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const bounds = computeDocBounds(nodes);
  const pad = 48;
  const vx = Math.floor(bounds.x - pad);
  const vy = Math.floor(bounds.y - pad);
  const vw = Math.ceil(bounds.w + pad * 2);
  const vh = Math.ceil(bounds.h + pad * 2);

  const bg = theme === "dark" ? "#050507" : "#f8fafc";
  const edgeLabelBg = theme === "dark" ? "#111318" : "#ffffff";
  const edgeLabelText = theme === "dark" ? "#e2e8f0" : "#1e293b";

  const markerDefs = SEMANTIC_COLOR_KEYS.map((key) => {
    const c = getColorTokens(key, theme).accent;
    return [
      `<marker id="exp-arrow-end-${key}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="${c}"/></marker>`,
      `<marker id="exp-arrow-start-${key}" viewBox="0 0 10 10" refX="1.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto"><path d="M 9 1.5 L 1.5 5 L 9 8.5 z" fill="${c}"/></marker>`,
    ].join("");
  }).join("\n");

  const groupsSvg = nodes
    .filter((n) => n.type === "group")
    .map((n) => {
      const c = getColorTokens(n.color, theme);
      return `<g>
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="14" fill="${c.groupFill}" stroke="${c.groupStroke}" stroke-width="1.5" stroke-dasharray="6 4"/>
        <rect x="${n.x + 12}" y="${n.y + 10}" width="${Math.min(n.w - 24, Math.max(88, n.label.length * 7.5 + 22))}" height="24" rx="6" fill="${c.fill}" stroke="${c.groupStroke}" stroke-width="1"/>
        <text x="${n.x + 22}" y="${n.y + 26}" fill="${c.text}" font-size="11.5" font-weight="600">${escapeXml(n.label)}</text>
      </g>`;
    })
    .join("\n");

  const edgesSvg = doc.edges
    .map((e) => {
      const src = nodeMap.get(e.from);
      const tgt = nodeMap.get(e.to);
      if (!src || !tgt) return "";
      const colorKey =
        e.color && SEMANTIC_COLOR_KEYS.includes(e.color as (typeof SEMANTIC_COLOR_KEYS)[number])
          ? e.color
          : "slate";
      const c = getColorTokens(e.color, theme);
      const { path, mid } = computeEdgePath(src, tgt, e.routing ?? "bezier");
      const dash = getStrokeDasharray(e.style);
      const arrow = e.arrow ?? "end";
      const mEnd =
        arrow === "end" || arrow === "both" ? ` marker-end="url(#exp-arrow-end-${colorKey})"` : "";
      const mStart = arrow === "both" ? ` marker-start="url(#exp-arrow-start-${colorKey})"` : "";
      const labelSvg = e.label
        ? `<rect x="${mid.x - (e.label.length * 6.5 + 16) / 2}" y="${mid.y - 11}" width="${e.label.length * 6.5 + 16}" height="22" rx="6" fill="${edgeLabelBg}" stroke="${c.stroke}" stroke-width="1"/><text x="${mid.x}" y="${mid.y + 4}" text-anchor="middle" fill="${edgeLabelText}" font-size="11" font-weight="500">${escapeXml(e.label)}</text>`
        : "";
      return `<g><path d="${path}" fill="none" stroke="${c.accent}" stroke-width="1.75"${dash ? ` stroke-dasharray="${dash}"` : ""}${mEnd}${mStart}/>${labelSvg}</g>`;
    })
    .join("\n");

  const nonGroupsSvg = nodes
    .filter((n) => n.type !== "group")
    .map((n) => {
      const c = getColorTokens(n.color ?? (n.type === "sticky" ? "amber" : "slate"), theme);
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;

      if (n.type === "text") {
        const lines = wrapTextLines(n.label, Math.max(12, Math.floor(n.w / 8)), 4);
        const tspans = lines
          .map(
            (line, i) =>
              `<tspan x="${n.x + 8}" dy="${i === 0 ? 0 : 18}">${escapeXml(line)}</tspan>`,
          )
          .join("");
        return `<text x="${n.x + 8}" y="${n.y + 22}" fill="${c.text}" font-size="14" font-weight="600">${tspans}</text>`;
      }

      if (n.type === "diamond") {
        const pts = `${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`;
        return `<g>
          <polygon points="${pts}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.75"/>
          <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${c.text}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>
        </g>`;
      }

      if (n.type === "database") {
        const rx = n.w / 2;
        const ry = 13;
        const bodyPath = `M ${n.x} ${n.y + ry} L ${n.x} ${n.y + n.h - ry} A ${rx} ${ry} 0 0 0 ${n.x + n.w} ${n.y + n.h - ry} L ${n.x + n.w} ${n.y + ry} Z`;
        return `<g>
          <path d="${bodyPath}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.75"/>
          <ellipse cx="${cx}" cy="${n.y + ry}" rx="${rx}" ry="${ry}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.75"/>
          <text x="${cx}" y="${cy + 5}" text-anchor="middle" fill="${c.text}" font-size="12.5" font-weight="600">${escapeXml(n.label)}</text>
          ${n.sublabel ? `<text x="${cx}" y="${cy + 21}" text-anchor="middle" fill="${c.subtext}" font-size="10.5">${escapeXml(n.sublabel)}</text>` : ""}
        </g>`;
      }

      if (n.type === "sticky") {
        const fold = 18;
        const body = `M ${n.x} ${n.y} L ${n.x + n.w - fold} ${n.y} L ${n.x + n.w} ${n.y + fold} L ${n.x + n.w} ${n.y + n.h} L ${n.x} ${n.y + n.h} Z`;
        const lines = wrapTextLines(n.label, Math.max(16, Math.floor((n.w - 24) / 7)), 5);
        const tspans = lines
          .map(
            (line, i) =>
              `<tspan x="${n.x + 12}" dy="${i === 0 ? 0 : 16}">${escapeXml(line)}</tspan>`,
          )
          .join("");
        return `<g opacity="${n.resolved ? "0.62" : "1"}">
          <path d="${body}" fill="${c.stickyFill}" stroke="${c.stroke}" stroke-width="1.5"/>
          <path d="M ${n.x + n.w - fold} ${n.y} L ${n.x + n.w - fold} ${n.y + fold} L ${n.x + n.w} ${n.y + fold} Z" fill="${c.stickyFold}"/>
          <text x="${n.x + 12}" y="${n.y + 20}" fill="${c.accent}" font-size="10" font-weight="700">${escapeXml(n.author === "agent" ? "AGENT" : "@AGENT NOTE")}</text>
          <text x="${n.x + 12}" y="${n.y + 39}" fill="${c.text}" font-size="12">${tspans}</text>
        </g>`;
      }

      const rx = n.type === "rounded" ? Math.min(28, n.h / 2) : 10;
      return `<g>
        <rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${rx}" fill="${c.fill}" stroke="${c.stroke}" stroke-width="1.75"/>
        <text x="${cx}" y="${n.sublabel ? cy - 2 : cy + 4}" text-anchor="middle" fill="${c.text}" font-size="13" font-weight="600">${escapeXml(n.label)}</text>
        ${n.sublabel ? `<text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="${c.subtext}" font-size="11">${escapeXml(n.sublabel)}</text>` : ""}
      </g>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">
  <style>text { font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }</style>
  <defs>${markerDefs}</defs>
  <rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${bg}"/>
  ${groupsSvg}
  ${edgesSvg}
  ${nonGroupsSvg}
</svg>`;
}

async function exportPngDataUrl(doc: DiagramDocument, theme: CanvasTheme): Promise<string> {
  const svgStr = buildStandaloneSvg(doc, theme);
  const blob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to rasterize SVG to PNG"));
      el.src = url;
    });
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sanitizeMermaidId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[a-zA-Z]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function escapeMermaidLabel(label: string): string {
  return label.replace(/"/g, "'").replace(/\n/g, "<br/>");
}

function buildMermaid(doc: DiagramDocument): string {
  const dir = doc.direction === "TD" ? "TD" : "LR";
  const lines: string[] = [`flowchart ${dir}`];
  const groups = doc.nodes.filter((n) => n.type === "group");
  const stickies = doc.nodes.filter((n) => n.type === "sticky");
  const regular = doc.nodes.filter((n) => n.type !== "group" && n.type !== "sticky");
  const groupedIds = new Set<string>();

  const formatNode = (n: DiagramNode): string => {
    const mid = sanitizeMermaidId(n.id);
    const text = escapeMermaidLabel(n.sublabel ? `${n.label}\n${n.sublabel}` : n.label);
    switch (n.type) {
      case "rounded":
        return `${mid}(["${text}"])`;
      case "diamond":
        return `${mid}{"${text}"}`;
      case "database":
        return `${mid}[("${text}")]`;
      default:
        return `${mid}["${text}"]`;
    }
  };

  for (const g of groups) {
    const children = regular.filter((n) => n.parentId === g.id);
    lines.push(`  subgraph ${sanitizeMermaidId(g.id)}["${escapeMermaidLabel(g.label)}"]`);
    for (const c of children) {
      groupedIds.add(c.id);
      lines.push(`    ${formatNode(c)}`);
    }
    lines.push("  end");
  }

  for (const n of regular) {
    if (groupedIds.has(n.id)) continue;
    lines.push(`  ${formatNode(n)}`);
  }

  for (const e of doc.edges) {
    const from = sanitizeMermaidId(e.from);
    const to = sanitizeMermaidId(e.to);
    const arrow = e.arrow ?? "end";
    let connector = "-->";
    if (e.style === "dashed" || e.style === "dotted") {
      connector = arrow === "both" ? "<-.->" : arrow === "none" ? "-.-" : "-.->";
    } else if (arrow === "both") {
      connector = "<-->";
    } else if (arrow === "none") {
      connector = "---";
    }
    const labelPart = e.label ? `|"${escapeMermaidLabel(e.label)}"|` : "";
    lines.push(`  ${from} ${connector}${labelPart} ${to}`);
  }

  if (stickies.length > 0) {
    lines.push("");
    for (const s of stickies) {
      const status = s.resolved ? "resolved" : "open";
      const anchor = s.anchorId ? ` @${s.anchorId}` : "";
      lines.push(`  %% [${status}${anchor}] ${s.label.replace(/\n/g, " ")}`);
    }
  }

  return lines.join("\n");
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "diagram"
  );
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// DiagramCanvas Component
// ============================================================================

const EMPTY_DIAGRAM_FALLBACK: DiagramDocument = {
  schemaVersion: 1,
  title: "Untitled Diagram",
  kind: "freeform",
  direction: "LR",
  theme: "dark",
  nodes: [],
  edges: [],
};

export function DiagramCanvas({
  document: documentProp,
  initialDiagram,
  onChange,
}: DiagramCanvasProps) {
  const initialDoc = documentProp ?? initialDiagram ?? EMPTY_DIAGRAM_FALLBACK;
  const bridge = typeof window !== "undefined" ? window.__artiBridge : undefined;
  const [hostCaps, setHostCaps] = useState<ArtiHostCapabilities | null>(
    () => bridge?.getCapabilities?.() ?? null,
  );
  useEffect(() => {
    if (!bridge?.onCapabilities) {
      return;
    }
    return bridge.onCapabilities((caps) => {
      setHostCaps(caps);
      if (typeof caps.versionNumber === "number") {
        setSavedVersion(caps.versionNumber);
      }
    });
  }, [bridge]);
  const canSave = Boolean(
    (hostCaps?.canSave ?? bridge?.canSave) && typeof bridge?.saveFile === "function",
  );
  const canFork = Boolean(
    (hostCaps?.canFork ?? bridge?.canFork) &&
      (typeof bridge?.requestFork === "function" || typeof bridge?.fork === "function"),
  );
  const storageKey = useMemo(
    () => `arti:diagram:${bridge?.artifactId ?? slugifyFilename(initialDoc.title)}`,
    [bridge?.artifactId, initialDoc.title],
  );

  const [doc, setDoc] = useState<DiagramDocument>(() => {
    const resolved = resolveInitialLayout(initialDoc);
    if (!canSave && typeof window !== "undefined") {
      try {
        const cached = window.localStorage.getItem(storageKey);
        if (cached) {
          const parsed = JSON.parse(cached) as DiagramDocument;
          if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.nodes)) {
            return resolveInitialLayout(parsed);
          }
        }
      } catch {
        // Ignore malformed local scratchpad data
      }
    }
    return resolved;
  });

  const [theme, setTheme] = useState<CanvasTheme>(initialDoc.theme ?? "dark");
  const [viewport, setViewport] = useState<DiagramViewport>(
    () => initialDoc.viewport ?? { x: 40, y: 40, zoom: 1 },
  );
  const [tool, setTool] = useState<ToolMode>("select");
  const [spacePressed, setSpacePressed] = useState(false);

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const [inspectorTab, setInspectorTab] = useState<"inspector" | "notes">("inspector");
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesFilter, setNotesFilter] = useState<"open" | "resolved" | "all">("open");
  const [replyDraft, setReplyDraft] = useState("");

  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(
    null,
  );
  const [connectDraft, setConnectDraft] = useState<{
    fromId: string;
    fromPoint: Point;
    cursor: Point;
    targetId: string | null;
  } | null>(null);
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);

  const [saveState, setSaveState] = useState<SaveState>(canSave ? "saved" : "local");
  const [autoSave, setAutoSave] = useState<boolean>(true);
  const [savedVersion, setSavedVersion] = useState<number>(bridge?.versionNumber ?? 1);
  const [toast, setToast] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [cursorMenuOpen, setCursorMenuOpen] = useState(false);
  const [cursorName, setCursorName] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem("arti:diagram:cursor-name") ?? "";
    } catch {
      return "";
    }
  });
  const [cursorColor, setCursorColor] = useState<string>(() => {
    if (typeof window === "undefined") return "#38bdf8";
    try {
      return window.localStorage.getItem("arti:diagram:cursor-color") ?? "#38bdf8";
    } catch {
      return "#38bdf8";
    }
  });
  const [mermaidModal, setMermaidModal] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Undo / Redo stacks
  const [past, setPast] = useState<DiagramDocument[]>([]);
  const [future, setFuture] = useState<DiagramDocument[]>([]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cursorBadgeRef = useRef<HTMLDivElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (cursorName.trim()) {
        window.localStorage.setItem("arti:diagram:cursor-name", cursorName.trim());
      } else {
        window.localStorage.removeItem("arti:diagram:cursor-name");
      }
      window.localStorage.setItem("arti:diagram:cursor-color", cursorColor);
    } catch {
      // Ignore sandboxed storage restrictions
    }
  }, [cursorName, cursorColor]);

  // Pointer interaction ref
  const interactionRef = useRef<
    | {
        kind: "pan";
        startClientX: number;
        startClientY: number;
        origVx: number;
        origVy: number;
      }
    | {
        kind: "drag";
        startWorldX: number;
        startWorldY: number;
        movedIds: string[];
        initialPositions: Map<string, { x: number; y: number }>;
        snapshotDoc: DiagramDocument;
        didMove: boolean;
      }
    | {
        kind: "resize";
        nodeId: string;
        handle: ResizeHandle;
        startWorldX: number;
        startWorldY: number;
        origBox: Box;
        snapshotDoc: DiagramDocument;
      }
    | {
        kind: "marquee";
        startWorldX: number;
        startWorldY: number;
      }
    | {
        kind: "connect";
        fromId: string;
        fromPoint: Point;
      }
    | null
  >(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Notify parent onChange
  const emitChange = useCallback(
    (next: DiagramDocument) => {
      onChange?.(next);
    },
    [onChange],
  );

  // Commit a document mutation onto the undo stack
  const commitDoc = useCallback(
    (updater: (prev: DiagramDocument) => DiagramDocument) => {
      setDoc((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setPast((h) => [...h.slice(-(HISTORY_LIMIT - 1)), prev]);
        setFuture([]);
        setSaveState("unsaved");
        emitChange(next);
        return next;
      });
    },
    [emitChange],
  );

  // Resolved nodes map for rendering & geometry
  const resolvedNodes = useMemo<ResolvedNode[]>(() => {
    return doc.nodes.map((n) => {
      const def = defaultNodeSize(n.type);
      return {
        ...n,
        x: n.x ?? 0,
        y: n.y ?? 0,
        w: n.w ?? def.w,
        h: n.h ?? def.h,
      };
    });
  }, [doc.nodes]);

  const nodeById = useMemo(() => new Map(resolvedNodes.map((n) => [n.id, n])), [resolvedNodes]);

  const groups = useMemo(() => resolvedNodes.filter((n) => n.type === "group"), [resolvedNodes]);
  const regularNodes = useMemo(
    () =>
      resolvedNodes.filter((n) => n.type !== "group" && n.type !== "sticky" && n.type !== "text"),
    [resolvedNodes],
  );
  const topNodes = useMemo(
    () => resolvedNodes.filter((n) => n.type === "sticky" || n.type === "text"),
    [resolvedNodes],
  );

  const stickies = useMemo(() => resolvedNodes.filter((n) => n.type === "sticky"), [resolvedNodes]);
  const openHumanStickies = useMemo(
    () => stickies.filter((s) => !s.resolved && s.author !== "agent"),
    [stickies],
  );

  // Fit viewport to diagram bounds
  const fitToView = useCallback(
    (targetNodes?: ResolvedNode[]) => {
      const el = containerRef.current;
      const list = targetNodes ?? resolvedNodes;
      if (!el || list.length === 0) {
        setViewport({ x: 40, y: 40, zoom: 1 });
        return;
      }
      const rect = el.getBoundingClientRect();
      const bounds = computeDocBounds(list);
      const pad = 72;
      const availW = Math.max(200, rect.width - pad * 2);
      const availH = Math.max(200, rect.height - pad * 2);
      const zoom = Math.min(
        Math.max(Math.min(availW / bounds.w, availH / bounds.h), MIN_ZOOM),
        1.35,
      );
      const x = (rect.width - bounds.w * zoom) / 2 - bounds.x * zoom;
      const y = (rect.height - bounds.h * zoom) / 2 - bounds.y * zoom;
      setViewport({ x: Math.round(x), y: Math.round(y), zoom: Number(zoom.toFixed(3)) });
    },
    [resolvedNodes],
  );

  // Auto-fit once on initial mount if no explicit viewport was saved
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (didInitialFitRef.current || initialDoc.viewport) return;
    didInitialFitRef.current = true;
    const raf = window.requestAnimationFrame(() => fitToView());
    return () => window.cancelAnimationFrame(raf);
  }, [fitToView, initialDoc.viewport]);

  // Register exporter with window.__artiBridge
  useEffect(() => {
    const b = window.__artiBridge;
    if (!b || typeof b.setExporter !== "function") return;
    b.setExporter((format: string) => {
      const currentDoc: DiagramDocument = {
        ...docRef.current,
        theme: themeRef.current,
        viewport: viewportRef.current,
      };
      if (format === "svg") {
        return buildStandaloneSvg(currentDoc, themeRef.current);
      }
      if (format === "json") {
        return JSON.stringify(currentDoc, null, 2);
      }
      if (format === "png") {
        return exportPngDataUrl(currentDoc, themeRef.current);
      }
      return null;
    });
    return () => {
      b.setExporter?.(null);
    };
  }, []);

  // Coordinate conversions
  const screenToWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const vp = viewportRef.current;
    return {
      x: (clientX - rect.left - vp.x) / vp.zoom,
      y: (clientY - rect.top - vp.y) / vp.zoom,
    };
  }, []);

  // Save handler (Bridge saveFile -> Fork -> localStorage fallback)
  const handleSave = useCallback(async () => {
    const payloadDoc: DiagramDocument = {
      ...docRef.current,
      theme: themeRef.current,
      viewport: viewportRef.current,
    };
    const serialized = JSON.stringify(payloadDoc, null, 2);

    if (canSave && bridge?.saveFile) {
      setSaveState("saving");
      try {
        const res = await bridge.saveFile("diagram.json", serialized, {
          changeSummary: `Updated ${payloadDoc.title}`,
        });
        if (res && res.ok === false) {
          setSaveState("error");
          showToast(res.error ?? "Failed to save diagram.json");
          return;
        }
        setSavedVersion((v) =>
          typeof res?.versionNumber === "number" ? res.versionNumber : v + 1,
        );
        setSaveState("saved");
        showToast("Saved diagram.json");
      } catch (err) {
        setSaveState("error");
        showToast(err instanceof Error ? err.message : "Save failed");
      }
      return;
    }

    if (canFork && (bridge?.requestFork || bridge?.fork)) {
      setSaveState("saving");
      try {
        if (bridge.requestFork) {
          bridge.requestFork();
          setSaveState("saved");
          showToast("Requested artifact fork");
        } else if (bridge.fork) {
          await bridge.fork({
            files: { "diagram.json": serialized },
            changeSummary: `Forked ${payloadDoc.title}`,
          });
          setSaveState("saved");
          showToast("Forked artifact with diagram edits");
        }
      } catch (err) {
        setSaveState("error");
        showToast(err instanceof Error ? err.message : "Fork failed");
      }
      return;
    }

    try {
      window.localStorage.setItem(storageKey, serialized);
      setSaveState("local");
      showToast("Saved to local scratchpad");
    } catch {
      showToast("Unable to write to localStorage");
    }
  }, [bridge, canFork, canSave, showToast, storageKey]);

  // Undo / Redo
  const handleUndo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setFuture((f) => [docRef.current, ...f.slice(0, HISTORY_LIMIT - 1)]);
      setDoc(previous);
      setSaveState("unsaved");
      emitChange(previous);
      return prevPast.slice(0, -1);
    });
  }, [emitChange]);

  const handleRedo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPast((p) => [...p.slice(-(HISTORY_LIMIT - 1)), docRef.current]);
      setDoc(next);
      setSaveState("unsaved");
      emitChange(next);
      return prevFuture.slice(1);
    });
  }, [emitChange]);

  // Delete selected nodes or edge
  const handleDeleteSelection = useCallback(() => {
    if (selectedNodeIds.length > 0) {
      const toDelete = new Set(selectedNodeIds);
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.filter((n) => !toDelete.has(n.id)),
        edges: prev.edges.filter((e) => !toDelete.has(e.from) && !toDelete.has(e.to)),
      }));
      setSelectedNodeIds([]);
      return;
    }
    if (selectedEdgeId) {
      const edgeId = selectedEdgeId;
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.filter((e) => e.id !== edgeId),
      }));
      setSelectedEdgeId(null);
    }
  }, [commitDoc, selectedEdgeId, selectedNodeIds]);

  // Duplicate selected nodes
  const handleDuplicateSelection = useCallback(() => {
    if (selectedNodeIds.length === 0) return;
    const idMap = new Map<string, string>();
    const clones: DiagramNode[] = [];
    for (const id of selectedNodeIds) {
      const orig = nodeById.get(id);
      if (!orig) continue;
      const newId = `${orig.type}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      idMap.set(id, newId);
      clones.push({
        ...orig,
        id: newId,
        x: orig.x + 28,
        y: orig.y + 28,
        locked: false,
      });
    }
    if (clones.length === 0) return;
    commitDoc((prev) => ({
      ...prev,
      nodes: [...prev.nodes, ...clones],
    }));
    setSelectedNodeIds(clones.map((c) => c.id));
    setSelectedEdgeId(null);
  }, [commitDoc, nodeById, selectedNodeIds]);

  // Auto-Layout action
  const handleAutoLayout = useCallback(
    (dir: "LR" | "TD") => {
      setLayoutMenuOpen(false);
      let laidOutNodes: ResolvedNode[] = [];
      commitDoc((prev) => {
        const next = runAutoLayout(prev, dir);
        laidOutNodes = next.nodes.map((n) => {
          const def = defaultNodeSize(n.type);
          return { ...n, x: n.x ?? 0, y: n.y ?? 0, w: n.w ?? def.w, h: n.h ?? def.h };
        });
        return next;
      });
      window.requestAnimationFrame(() => fitToView(laidOutNodes));
      showToast(`Applied ${dir} auto-layout`);
    },
    [commitDoc, fitToView, showToast],
  );

  // Copy Agent Prompt for open @agent stickies
  const handleCopyAgentPrompt = useCallback(async () => {
    const open = docRef.current.nodes.filter(
      (n) => n.type === "sticky" && !n.resolved && n.author !== "agent",
    );
    const lines: string[] = [
      `Please review and update \`diagram.json\` for "${docRef.current.title}" based on the open @agent sticky notes:`,
      "",
    ];
    if (open.length === 0) {
      lines.push(
        "(No open human sticky notes — review the current diagram structure and suggest improvements.)",
      );
    } else {
      open.forEach((s, idx) => {
        const anchor = s.anchorId ? docRef.current.nodes.find((n) => n.id === s.anchorId) : null;
        const anchorPart = anchor ? ` [anchored to "${anchor.label}" (${anchor.id})]` : "";
        lines.push(`${idx + 1}. (${s.id})${anchorPart}: ${s.label}`);
        if (s.replies && s.replies.length > 0) {
          for (const r of s.replies) {
            lines.push(`   - ${r.author}: ${r.text}`);
          }
        }
      });
    }
    lines.push(
      "",
      "Preserve existing x/y coordinates on nodes I positioned, add any new nodes without x/y (or placed cleanly), and reply on or resolve each addressed sticky.",
    );
    const ok = await copyTextToClipboard(lines.join("\n"));
    if (ok) {
      setCopiedPrompt(true);
      showToast("Copied @agent prompt to clipboard");
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    }
  }, [showToast]);

  // Focus & pan to a specific node (used by Notes drawer)
  const focusNode = useCallback(
    (nodeId: string) => {
      const node = nodeById.get(nodeId);
      const el = containerRef.current;
      if (!node || !el) return;
      const rect = el.getBoundingClientRect();
      const zoom = Math.max(viewportRef.current.zoom, 0.95);
      const cx = node.x + node.w / 2;
      const cy = node.y + node.h / 2;
      setViewport({
        x: Math.round(rect.width / 2 - cx * zoom),
        y: Math.round(rect.height / 2 - cy * zoom),
        zoom,
      });
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(null);
    },
    [nodeById],
  );

  // Add a quick @agent sticky near current viewport center or selected node
  const addAgentSticky = useCallback(() => {
    const anchor = selectedNodeIds.length === 1 ? nodeById.get(selectedNodeIds[0]) : undefined;
    const el = containerRef.current;
    const rect = el?.getBoundingClientRect();
    const vp = viewportRef.current;
    const def = defaultNodeSize("sticky");
    const x = anchor
      ? anchor.x + anchor.w + 24
      : rect
        ? Math.round((rect.width / 2 - vp.x) / vp.zoom - def.w / 2)
        : 160;
    const y = anchor
      ? anchor.y
      : rect
        ? Math.round((rect.height / 2 - vp.y) / vp.zoom - def.h / 2)
        : 160;

    const id = `sticky_${Date.now().toString(36)}`;
    const newSticky: DiagramNode = {
      id,
      type: "sticky",
      label: "@agent: ",
      color: "amber",
      author: "human",
      resolved: false,
      anchorId: anchor?.id,
      x,
      y,
      w: def.w,
      h: def.h,
      replies: [],
    };
    commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newSticky] }));
    setSelectedNodeIds([id]);
    setSelectedEdgeId(null);
    setInlineEdit({ targetType: "node", id, value: "@agent: ", multiline: true });
  }, [commitDoc, nodeById, selectedNodeIds]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const isInputFocused = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
        return;
      }

      if (isInputFocused(e.target)) return;

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        handleDuplicateSelection();
        return;
      }
      if (e.shiftKey && e.key === "!") {
        e.preventDefault();
        fitToView();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleDeleteSelection();
        return;
      }
      if (e.key === "Escape") {
        setTool("select");
        setSelectedNodeIds([]);
        setSelectedEdgeId(null);
        setConnectDraft(null);
        setExportMenuOpen(false);
        setLayoutMenuOpen(false);
        setMermaidModal(null);
        return;
      }

      if (!mod && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case "v":
            setTool("select");
            break;
          case "h":
            setTool("hand");
            break;
          case "r":
            setTool("rect");
            break;
          case "o":
            setTool("rounded");
            break;
          case "d":
            setTool("diamond");
            break;
          case "b":
            setTool("database");
            break;
          case "g":
            setTool("group");
            break;
          case "c":
            setTool("connector");
            break;
          case "s":
            setTool("sticky");
            break;
          case "t":
            setTool("text");
            break;
          default:
            break;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePressed(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    fitToView,
    handleDeleteSelection,
    handleDuplicateSelection,
    handleRedo,
    handleSave,
    handleUndo,
  ]);

  // Debounced auto-save when enabled and host supports saving
  useEffect(() => {
    if (!autoSave || !canSave || saveState !== "unsaved" || inlineEdit !== null) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (interactionRef.current !== null) return;
      void handleSave();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [autoSave, canSave, saveState, inlineEdit, doc, handleSave]);

  // Wheel Zoom-to-Cursor (smooth clamped exponential scaling for trackpad & mouse wheel)
  const handleWheel = useCallback((e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pointerX = e.clientX - rect.left;
    const pointerY = e.clientY - rect.top;

    const rawDelta =
      e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
    if (rawDelta === 0) return;
    const clampedDelta = Math.max(-60, Math.min(60, rawDelta));
    const sensitivity = e.ctrlKey || e.metaKey ? 0.0045 : 0.0018;
    const factor = Math.exp(-clampedDelta * sensitivity);

    setViewport((prev) => {
      const nextZoom = Math.min(Math.max(prev.zoom * factor, MIN_ZOOM), MAX_ZOOM);
      const scaleRatio = nextZoom / prev.zoom;
      return {
        x: pointerX - (pointerX - prev.x) * scaleRatio,
        y: pointerY - (pointerY - prev.y) * scaleRatio,
        zoom: Number(nextZoom.toFixed(4)),
      };
    });
  }, []);

  // Place a new shape on canvas click
  const placeNewNode = useCallback(
    (type: NodeType, worldPt: Point) => {
      const def = defaultNodeSize(type);
      const id = `${type}_${Date.now().toString(36)}`;
      const defaultLabels: Record<NodeType, string> = {
        rect: "Service",
        rounded: "Process",
        diamond: "Decision?",
        database: "Database",
        group: "Group",
        sticky: "@agent: ",
        text: "Annotation",
      };
      const newNode: DiagramNode = {
        id,
        type,
        label: defaultLabels[type],
        color: type === "sticky" ? "amber" : type === "database" ? "emerald" : "blue",
        author: type === "sticky" ? "human" : undefined,
        resolved: type === "sticky" ? false : undefined,
        replies: type === "sticky" ? [] : undefined,
        x: Math.round(worldPt.x - def.w / 2),
        y: Math.round(worldPt.y - def.h / 2),
        w: def.w,
        h: def.h,
      };
      commitDoc((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
      setSelectedNodeIds([id]);
      setSelectedEdgeId(null);
      setTool("select");
      setInlineEdit({
        targetType: "node",
        id,
        value: newNode.label,
        multiline: type === "sticky" || type === "text",
      });
    },
    [commitDoc],
  );

  // Canvas Background Pointer Down
  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    setExportMenuOpen(false);
    setLayoutMenuOpen(false);
    if (inlineEdit) return;

    const isMiddle = e.button === 1;
    if (isMiddle || spacePressed || tool === "hand") {
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origVx: viewport.x,
        origVy: viewport.y,
      };
      return;
    }

    if (e.button !== 0) return;
    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (
      tool === "rect" ||
      tool === "rounded" ||
      tool === "diamond" ||
      tool === "database" ||
      tool === "group" ||
      tool === "sticky" ||
      tool === "text"
    ) {
      placeNewNode(tool, worldPt);
      return;
    }

    // Start marquee selection on empty canvas
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "marquee",
      startWorldX: worldPt.x,
      startWorldY: worldPt.y,
    };
    setMarquee({ x1: worldPt.x, y1: worldPt.y, x2: worldPt.x, y2: worldPt.y });
  };

  // Node Pointer Down
  const handleNodePointerDown = (e: React.PointerEvent, node: ResolvedNode) => {
    e.stopPropagation();
    setExportMenuOpen(false);
    setLayoutMenuOpen(false);

    if (e.button === 1 || spacePressed || tool === "hand") {
      svgRef.current?.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origVx: viewport.x,
        origVy: viewport.y,
      };
      return;
    }

    if (e.button !== 0) return;

    // Connector tool starts a live wire from this node
    if (tool === "connector") {
      const worldPt = screenToWorld(e.clientX, e.clientY);
      const center = { x: node.x + node.w / 2, y: node.y + node.h / 2 };
      svgRef.current?.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: "connect",
        fromId: node.id,
        fromPoint: center,
      };
      setConnectDraft({
        fromId: node.id,
        fromPoint: center,
        cursor: worldPt,
        targetId: null,
      });
      return;
    }

    let nextSelected: string[];
    if (e.shiftKey) {
      nextSelected = selectedNodeIds.includes(node.id)
        ? selectedNodeIds.filter((id) => id !== node.id)
        : [...selectedNodeIds, node.id];
    } else if (selectedNodeIds.includes(node.id)) {
      nextSelected = selectedNodeIds;
    } else {
      nextSelected = [node.id];
    }
    setSelectedNodeIds(nextSelected);
    setSelectedEdgeId(null);
    setInspectorTab("inspector");

    if (node.locked) return;

    // Collect moved IDs (include children of any selected group)
    const movedSet = new Set<string>();
    for (const id of nextSelected) {
      const n = nodeById.get(id);
      if (!n || n.locked) continue;
      movedSet.add(id);
      if (n.type === "group") {
        for (const child of resolvedNodes) {
          if (child.parentId === n.id && !child.locked) {
            movedSet.add(child.id);
          }
        }
      }
    }

    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const id of movedSet) {
      const n = nodeById.get(id);
      if (n) initialPositions.set(id, { x: n.x, y: n.y });
    }

    const worldPt = screenToWorld(e.clientX, e.clientY);
    svgRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "drag",
      startWorldX: worldPt.x,
      startWorldY: worldPt.y,
      movedIds: Array.from(movedSet),
      initialPositions,
      snapshotDoc: docRef.current,
      didMove: false,
    };
  };

  // Port Pointer Down (Start Connector)
  const handlePortPointerDown = (e: React.PointerEvent, node: ResolvedNode, side: PortSide) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const pt = getPortPoint(node, side);
    svgRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "connect",
      fromId: node.id,
      fromPoint: pt,
    };
    setConnectDraft({
      fromId: node.id,
      fromPoint: pt,
      cursor: pt,
      targetId: null,
    });
  };

  // Resize Handle Pointer Down
  const handleResizePointerDown = (
    e: React.PointerEvent,
    node: ResolvedNode,
    handle: ResizeHandle,
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || node.locked) return;
    const worldPt = screenToWorld(e.clientX, e.clientY);
    svgRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "resize",
      nodeId: node.id,
      handle,
      startWorldX: worldPt.x,
      startWorldY: worldPt.y,
      origBox: { x: node.x, y: node.y, w: node.w, h: node.h },
      snapshotDoc: docRef.current,
    };
  };

  // Unified Pointer Move on SVG
  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const inter = interactionRef.current;
    if (!inter) return;

    if (inter.kind === "pan") {
      const dx = e.clientX - inter.startClientX;
      const dy = e.clientY - inter.startClientY;
      setViewport((prev) => ({
        ...prev,
        x: inter.origVx + dx,
        y: inter.origVy + dy,
      }));
      return;
    }

    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (inter.kind === "marquee") {
      setMarquee({
        x1: inter.startWorldX,
        y1: inter.startWorldY,
        x2: worldPt.x,
        y2: worldPt.y,
      });
      return;
    }

    if (inter.kind === "connect") {
      // Hit-test target node under cursor
      let targetId: string | null = null;
      for (let i = resolvedNodes.length - 1; i >= 0; i -= 1) {
        const n = resolvedNodes[i];
        if (n.id === inter.fromId || n.type === "group") continue;
        if (
          worldPt.x >= n.x - 8 &&
          worldPt.x <= n.x + n.w + 8 &&
          worldPt.y >= n.y - 8 &&
          worldPt.y <= n.y + n.h + 8
        ) {
          targetId = n.id;
          break;
        }
      }
      setConnectDraft({
        fromId: inter.fromId,
        fromPoint: inter.fromPoint,
        cursor: worldPt,
        targetId,
      });
      return;
    }

    if (inter.kind === "drag") {
      let dx = worldPt.x - inter.startWorldX;
      let dy = worldPt.y - inter.startWorldY;
      if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) {
        inter.didMove = true;
      }

      const guides: SnapGuide[] = [];
      const movedSet = new Set(inter.movedIds);

      // Magnetic alignment snap when dragging a single primary node
      if (inter.movedIds.length === 1) {
        const id = inter.movedIds[0];
        const orig = inter.initialPositions.get(id);
        const dragged = nodeById.get(id);
        if (orig && dragged) {
          const candX = orig.x + dx;
          const candY = orig.y + dy;
          const candXs = [candX, candX + dragged.w / 2, candX + dragged.w];
          const candYs = [candY, candY + dragged.h / 2, candY + dragged.h];

          let bestDxSnap: { delta: number; guide: SnapGuide } | null = null;
          let bestDySnap: { delta: number; guide: SnapGuide } | null = null;

          for (const other of resolvedNodes) {
            if (movedSet.has(other.id)) continue;
            const otherXs = [other.x, other.x + other.w / 2, other.x + other.w];
            const otherYs = [other.y, other.y + other.h / 2, other.y + other.h];

            for (const cx of candXs) {
              for (const ox of otherXs) {
                const diff = ox - cx;
                if (
                  Math.abs(diff) <= SNAP_THRESHOLD &&
                  (!bestDxSnap || Math.abs(diff) < Math.abs(bestDxSnap.delta))
                ) {
                  bestDxSnap = {
                    delta: diff,
                    guide: {
                      orientation: "vertical",
                      pos: ox,
                      start: Math.min(candY, other.y) - 24,
                      end: Math.max(candY + dragged.h, other.y + other.h) + 24,
                    },
                  };
                }
              }
            }

            for (const cy of candYs) {
              for (const oy of otherYs) {
                const diff = oy - cy;
                if (
                  Math.abs(diff) <= SNAP_THRESHOLD &&
                  (!bestDySnap || Math.abs(diff) < Math.abs(bestDySnap.delta))
                ) {
                  bestDySnap = {
                    delta: diff,
                    guide: {
                      orientation: "horizontal",
                      pos: oy,
                      start: Math.min(candX, other.x) - 24,
                      end: Math.max(candX + dragged.w, other.x + other.w) + 24,
                    },
                  };
                }
              }
            }
          }

          if (bestDxSnap) {
            dx += bestDxSnap.delta;
            guides.push(bestDxSnap.guide);
          }
          if (bestDySnap) {
            dy += bestDySnap.delta;
            guides.push(bestDySnap.guide);
          }
        }
      }

      setSnapGuides(guides);
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          const init = inter.initialPositions.get(n.id);
          if (!init) return n;
          return {
            ...n,
            x: Math.round(init.x + dx),
            y: Math.round(init.y + dy),
          };
        }),
      }));
      return;
    }

    if (inter.kind === "resize") {
      const dx = worldPt.x - inter.startWorldX;
      const dy = worldPt.y - inter.startWorldY;
      const { x, y, w, h } = inter.origBox;
      const minW = 72;
      const minH = 38;
      let nx = x;
      let ny = y;
      let nw = w;
      let nh = h;

      if (inter.handle === "se" || inter.handle === "ne") {
        nw = Math.max(minW, Math.round(w + dx));
      }
      if (inter.handle === "sw" || inter.handle === "nw") {
        const nextW = Math.max(minW, Math.round(w - dx));
        nx = Math.round(x + (w - nextW));
        nw = nextW;
      }
      if (inter.handle === "se" || inter.handle === "sw") {
        nh = Math.max(minH, Math.round(h + dy));
      }
      if (inter.handle === "ne" || inter.handle === "nw") {
        const nextH = Math.max(minH, Math.round(h - dy));
        ny = Math.round(y + (h - nextH));
        nh = nextH;
      }

      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === inter.nodeId ? { ...n, x: nx, y: ny, w: nw, h: nh } : n,
        ),
      }));
    }
  };

  // Unified Pointer Up on SVG
  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const inter = interactionRef.current;
    if (!inter) return;
    interactionRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (inter.kind === "drag") {
      setSnapGuides([]);
      if (inter.didMove) {
        setPast((p) => [...p.slice(-(HISTORY_LIMIT - 1)), inter.snapshotDoc]);
        setFuture([]);
        setSaveState("unsaved");
        emitChange(docRef.current);
      }
      return;
    }

    if (inter.kind === "resize") {
      setPast((p) => [...p.slice(-(HISTORY_LIMIT - 1)), inter.snapshotDoc]);
      setFuture([]);
      setSaveState("unsaved");
      emitChange(docRef.current);
      return;
    }

    if (inter.kind === "marquee" && marquee) {
      const minX = Math.min(marquee.x1, marquee.x2);
      const maxX = Math.max(marquee.x1, marquee.x2);
      const minY = Math.min(marquee.y1, marquee.y2);
      const maxY = Math.max(marquee.y1, marquee.y2);
      if (maxX - minX > 4 && maxY - minY > 4) {
        const box: Box = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
        const hit = resolvedNodes
          .filter((n) => n.type !== "group" && boxesOverlap(box, n, 0))
          .map((n) => n.id);
        setSelectedNodeIds(hit);
      }
      setMarquee(null);
      return;
    }

    if (inter.kind === "connect") {
      if (connectDraft?.targetId && connectDraft.targetId !== inter.fromId) {
        const edgeId = `e_${Date.now().toString(36)}`;
        const newEdge: DiagramEdge = {
          id: edgeId,
          from: inter.fromId,
          to: connectDraft.targetId,
          style: "solid",
          arrow: "end",
          routing: "bezier",
          color: "slate",
        };
        commitDoc((prev) => ({ ...prev, edges: [...prev.edges, newEdge] }));
        setSelectedEdgeId(edgeId);
        setSelectedNodeIds([]);
        setTool("select");
      }
      setConnectDraft(null);
    }
  };

  // Commit inline editing
  const commitInlineEdit = useCallback(() => {
    if (!inlineEdit) return;
    const trimmed = inlineEdit.value.trim();
    if (inlineEdit.targetType === "node") {
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === inlineEdit.id ? { ...n, label: trimmed || n.label } : n,
        ),
      }));
    } else {
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.map((ed) =>
          ed.id === inlineEdit.id ? { ...ed, label: trimmed || undefined } : ed,
        ),
      }));
    }
    setInlineEdit(null);
  }, [commitDoc, inlineEdit]);

  // Compute screen-space rect for inline editor overlay
  const inlineEditStyle = useMemo<React.CSSProperties | null>(() => {
    if (!inlineEdit) return null;
    if (inlineEdit.targetType === "node") {
      const n = nodeById.get(inlineEdit.id);
      if (!n) return null;
      return {
        left: n.x * viewport.zoom + viewport.x,
        top: n.y * viewport.zoom + viewport.y,
        width: Math.max(120, n.w * viewport.zoom),
        height: Math.max(36, n.h * viewport.zoom),
      };
    }
    const edge = doc.edges.find((e) => e.id === inlineEdit.id);
    if (!edge) return null;
    const src = nodeById.get(edge.from);
    const tgt = nodeById.get(edge.to);
    if (!src || !tgt) return null;
    const { mid } = computeEdgePath(src, tgt, edge.routing ?? "bezier");
    return {
      left: mid.x * viewport.zoom + viewport.x - 80,
      top: mid.y * viewport.zoom + viewport.y - 16,
      width: 160,
      height: 32,
    };
  }, [doc.edges, inlineEdit, nodeById, viewport.x, viewport.y, viewport.zoom]);

  // Selected single items for Inspector
  const selectedNode =
    selectedNodeIds.length === 1 ? (nodeById.get(selectedNodeIds[0]) ?? null) : null;
  const selectedEdge = selectedEdgeId
    ? (doc.edges.find((e) => e.id === selectedEdgeId) ?? null)
    : null;
  const showRightPanel = notesOpen || Boolean(selectedNode) || Boolean(selectedEdge);

  // Update helpers for Inspector
  const updateSelectedNode = useCallback(
    (patch: Partial<DiagramNode>) => {
      if (!selectedNode) return;
      const targetId = selectedNode.id;
      commitDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => (n.id === targetId ? { ...n, ...patch } : n)),
      }));
    },
    [commitDoc, selectedNode],
  );

  const updateSelectedEdge = useCallback(
    (patch: Partial<DiagramEdge>) => {
      if (!selectedEdge) return;
      const targetId = selectedEdge.id;
      commitDoc((prev) => ({
        ...prev,
        edges: prev.edges.map((e) => (e.id === targetId ? { ...e, ...patch } : e)),
      }));
    },
    [commitDoc, selectedEdge],
  );

  useEffect(() => {
    if (!inlineEdit) return;
    if (inlineEdit.multiline) {
      inlineTextareaRef.current?.focus();
    } else {
      inlineInputRef.current?.focus();
      inlineInputRef.current?.select();
    }
  }, [inlineEdit?.id, inlineEdit?.multiline, inlineEdit?.targetType]);

  const handleAddStickyReply = useCallback(() => {
    if (selectedNode?.type !== "sticky") return;
    const text = replyDraft.trim();
    if (!text) return;
    const reply: StickyReply = {
      author: "human",
      text,
      at: new Date().toISOString().slice(0, 16).replace("T", " "),
    };
    updateSelectedNode({
      replies: [...(selectedNode.replies ?? []), reply],
    });
    setReplyDraft("");
  }, [replyDraft, selectedNode, updateSelectedNode]);

  // Export Handlers
  const handleExportSvg = () => {
    setExportMenuOpen(false);
    const svg = buildStandaloneSvg(doc, theme);
    downloadBlob(
      new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
      `${slugifyFilename(doc.title)}.svg`,
    );
    showToast("Downloaded SVG");
  };

  const handleExportPng = async () => {
    setExportMenuOpen(false);
    try {
      const dataUrl = await exportPngDataUrl(doc, theme);
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${slugifyFilename(doc.title)}@2x.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast("Downloaded 2× PNG");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "PNG export failed");
    }
  };

  const handleExportJson = () => {
    setExportMenuOpen(false);
    const payload: DiagramDocument = { ...doc, theme, viewport };
    const json = JSON.stringify(payload, null, 2);
    downloadBlob(
      new Blob([json], { type: "application/json;charset=utf-8" }),
      `${slugifyFilename(doc.title)}.diagram.json`,
    );
    showToast("Downloaded diagram.json");
  };

  const handleExportMermaid = () => {
    setExportMenuOpen(false);
    setMermaidModal(buildMermaid(doc));
  };

  // Canvas background & dot grid colors
  const canvasBg = theme === "dark" ? "#050507" : "#f8fafc";
  const gridDotColor = theme === "dark" ? "#27272a" : "#cbd5e1";

  const cursorClass =
    spacePressed || tool === "hand"
      ? "cursor-grab active:cursor-grabbing"
      : tool === "select"
        ? "cursor-default"
        : "cursor-crosshair";

  // Tool palette items
  const toolItems: Array<{
    id: ToolMode;
    label: string;
    shortcut: string;
    icon: React.ReactNode;
    dividerAfter?: boolean;
  }> = [
    { id: "select", label: "Select", shortcut: "V", icon: <MousePointer2 className="h-4 w-4" /> },
    {
      id: "hand",
      label: "Hand / Pan",
      shortcut: "H",
      icon: <Hand className="h-4 w-4" />,
      dividerAfter: true,
    },
    { id: "rect", label: "Rectangle", shortcut: "R", icon: <Square className="h-4 w-4" /> },
    { id: "rounded", label: "Rounded", shortcut: "O", icon: <Circle className="h-4 w-4" /> },
    { id: "diamond", label: "Decision", shortcut: "D", icon: <Diamond className="h-4 w-4" /> },
    { id: "database", label: "Database", shortcut: "B", icon: <Database className="h-4 w-4" /> },
    { id: "group", label: "Group", shortcut: "G", icon: <Group className="h-4 w-4" /> },
    {
      id: "connector",
      label: "Connector",
      shortcut: "C",
      icon: <ArrowRight className="h-4 w-4" />,
      dividerAfter: true,
    },
    {
      id: "sticky",
      label: "@agent Sticky",
      shortcut: "S",
      icon: <StickyNote className="h-4 w-4" />,
    },
    { id: "text", label: "Text", shortcut: "T", icon: <Type className="h-4 w-4" /> },
  ];

  // Helper to render a single SVG node
  const renderNode = (node: ResolvedNode) => {
    const isSelected = selectedNodeIds.includes(node.id);
    const isHovered = hoveredNodeId === node.id;
    const isConnectTarget = connectDraft?.targetId === node.id;
    const colors = getColorTokens(
      node.color ?? (node.type === "sticky" ? "amber" : "slate"),
      theme,
    );
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    const strokeColor = isConnectTarget ? "#22d3ee" : isSelected ? "#38bdf8" : colors.stroke;
    const strokeWidth = isConnectTarget ? 2.5 : isSelected ? 2.25 : 1.5;

    const showPorts =
      node.type !== "group" && (isHovered || isSelected || tool === "connector") && !inlineEdit;

    const showResize = isSelected && selectedNodeIds.length === 1 && !node.locked && !inlineEdit;

    return (
      <g
        key={node.id}
        role="option"
        aria-selected={isSelected}
        tabIndex={-1}
        aria-label={node.label}
        onPointerDown={(e) => handleNodePointerDown(e, node)}
        onPointerEnter={() => setHoveredNodeId(node.id)}
        onPointerLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
        onDoubleClick={(e) => {
          e.stopPropagation();
          setInlineEdit({
            targetType: "node",
            id: node.id,
            value: node.label,
            multiline: node.type === "sticky" || node.type === "text",
          });
        }}
        className="select-none"
        style={{
          cursor: node.locked ? "not-allowed" : tool === "connector" ? "crosshair" : "move",
        }}
      >
        {/* Group Container */}
        {node.type === "group" && (
          <>
            <rect
              x={node.x}
              y={node.y}
              width={node.w}
              height={node.h}
              rx={14}
              fill={colors.groupFill}
              stroke={isSelected ? "#38bdf8" : colors.groupStroke}
              strokeWidth={isSelected ? 2 : 1.5}
              strokeDasharray="6 4"
            />
            <rect
              x={node.x + 12}
              y={node.y + 10}
              width={Math.min(node.w - 24, Math.max(88, node.label.length * 7.5 + 26))}
              height={24}
              rx={6}
              fill={colors.fill}
              stroke={colors.groupStroke}
              strokeWidth={1}
            />
            <text
              x={node.x + 22}
              y={node.y + 26}
              fill={colors.text}
              fontSize={11.5}
              fontWeight={600}
              className="pointer-events-none"
            >
              {node.label}
            </text>
          </>
        )}

        {/* Rectangle & Rounded */}
        {(node.type === "rect" || node.type === "rounded") && (
          <>
            <rect
              x={node.x}
              y={node.y}
              width={node.w}
              height={node.h}
              rx={node.type === "rounded" ? Math.min(28, node.h / 2) : 10}
              fill={colors.fill}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            {node.type === "rect" && (
              <rect
                x={node.x + 1}
                y={node.y + 10}
                width={3.5}
                height={Math.max(12, node.h - 20)}
                rx={2}
                fill={colors.accent}
              />
            )}
            <text
              x={cx}
              y={node.sublabel ? cy - 3 : cy + 4}
              textAnchor="middle"
              fill={colors.text}
              fontSize={13}
              fontWeight={600}
              className="pointer-events-none"
            >
              {node.label}
            </text>
            {node.sublabel && (
              <text
                x={cx}
                y={cy + 15}
                textAnchor="middle"
                fill={colors.subtext}
                fontSize={10.5}
                className="pointer-events-none"
              >
                {node.sublabel}
              </text>
            )}
            {node.tags && node.tags.length > 0 && (
              <g className="pointer-events-none">
                {node.tags.slice(0, 3).map((tag, idx) => {
                  const tw = Math.min(72, tag.length * 6.2 + 12);
                  const tx = node.x + 12 + idx * (tw + 6);
                  if (tx + tw > node.x + node.w - 6) return null;
                  return (
                    <g key={`${node.id}-tag-${tag}`}>
                      <rect
                        x={tx}
                        y={node.y + node.h - 20}
                        width={tw}
                        height={14}
                        rx={4}
                        fill={colors.tagBg}
                      />
                      <text
                        x={tx + tw / 2}
                        y={node.y + node.h - 10}
                        textAnchor="middle"
                        fill={colors.tagText}
                        fontSize={9}
                        fontWeight={500}
                      >
                        {tag}
                      </text>
                    </g>
                  );
                })}
              </g>
            )}
          </>
        )}

        {/* Diamond */}
        {node.type === "diamond" && (
          <>
            <polygon
              points={`${cx},${node.y} ${node.x + node.w},${cy} ${cx},${node.y + node.h} ${node.x},${cy}`}
              fill={colors.fill}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            <text
              x={cx}
              y={node.sublabel ? cy - 2 : cy + 4}
              textAnchor="middle"
              fill={colors.text}
              fontSize={12}
              fontWeight={600}
              className="pointer-events-none"
            >
              {node.label}
            </text>
            {node.sublabel && (
              <text
                x={cx}
                y={cy + 14}
                textAnchor="middle"
                fill={colors.subtext}
                fontSize={10}
                className="pointer-events-none"
              >
                {node.sublabel}
              </text>
            )}
          </>
        )}

        {/* Database Cylinder */}
        {node.type === "database" && (
          <>
            <path
              d={`M ${node.x} ${node.y + 13} L ${node.x} ${node.y + node.h - 13} A ${node.w / 2} 13 0 0 0 ${node.x + node.w} ${node.y + node.h - 13} L ${node.x + node.w} ${node.y + 13} Z`}
              fill={colors.fill}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            <ellipse
              cx={cx}
              cy={node.y + 13}
              rx={node.w / 2}
              ry={13}
              fill={colors.fill}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            <text
              x={cx}
              y={node.sublabel ? cy + 2 : cy + 7}
              textAnchor="middle"
              fill={colors.text}
              fontSize={12.5}
              fontWeight={600}
              className="pointer-events-none"
            >
              {node.label}
            </text>
            {node.sublabel && (
              <text
                x={cx}
                y={cy + 18}
                textAnchor="middle"
                fill={colors.subtext}
                fontSize={10.5}
                className="pointer-events-none"
              >
                {node.sublabel}
              </text>
            )}
          </>
        )}

        {/* @agent Sticky Note */}
        {node.type === "sticky" && (
          <g opacity={node.resolved ? 0.58 : 1}>
            <path
              d={`M ${node.x} ${node.y} L ${node.x + node.w - 18} ${node.y} L ${node.x + node.w} ${node.y + 18} L ${node.x + node.w} ${node.y + node.h} L ${node.x} ${node.y + node.h} Z`}
              fill={colors.stickyFill}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            <path
              d={`M ${node.x + node.w - 18} ${node.y} L ${node.x + node.w - 18} ${node.y + 18} L ${node.x + node.w} ${node.y + 18} Z`}
              fill={colors.stickyFold}
            />
            {node.status === "working" && !node.resolved ? (
              <g className="pointer-events-none">
                <circle
                  cx={node.x + 17}
                  cy={node.y + 15.5}
                  r={4.5}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={1.6}
                  strokeDasharray="18 10"
                  strokeLinecap="round"
                >
                  <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from={`0 ${node.x + 17} ${node.y + 15.5}`}
                    to={`360 ${node.x + 17} ${node.y + 15.5}`}
                    dur="0.85s"
                    repeatCount="indefinite"
                  />
                </circle>
                <text
                  x={node.x + 27}
                  y={node.y + 19}
                  fill="#38bdf8"
                  fontSize={9.5}
                  fontWeight={700}
                  letterSpacing="0.04em"
                >
                  AGENT WORKING…
                </text>
              </g>
            ) : (
              <text
                x={node.x + 12}
                y={node.y + 19}
                fill={colors.accent}
                fontSize={9.5}
                fontWeight={700}
                letterSpacing="0.04em"
                className="pointer-events-none"
              >
                {node.author === "agent" ? "AGENT REPLY" : "@AGENT NOTE"}
                {node.resolved || node.status === "resolved" ? " · RESOLVED" : ""}
              </text>
            )}
            <text
              x={node.x + 12}
              y={node.y + 38}
              fill={colors.text}
              fontSize={11.5}
              className="pointer-events-none"
            >
              {wrapTextLines(node.label, Math.max(16, Math.floor((node.w - 24) / 6.8)), 4).map(
                (line, idx) => (
                  <tspan key={`${node.id}-l-${idx}`} x={node.x + 12} dy={idx === 0 ? 0 : 15}>
                    {line}
                  </tspan>
                ),
              )}
            </text>
            {node.replies && node.replies.length > 0 && (
              <g className="pointer-events-none">
                <rect
                  x={node.x + 12}
                  y={node.y + node.h - 24}
                  width={68}
                  height={16}
                  rx={8}
                  fill={colors.tagBg}
                />
                <text
                  x={node.x + 46}
                  y={node.y + node.h - 13}
                  textAnchor="middle"
                  fill={colors.tagText}
                  fontSize={9.5}
                  fontWeight={600}
                >
                  {node.replies.length} {node.replies.length === 1 ? "reply" : "replies"}
                </text>
              </g>
            )}
          </g>
        )}

        {/* Text Annotation */}
        {node.type === "text" && (
          <>
            <rect
              x={node.x}
              y={node.y}
              width={node.w}
              height={node.h}
              rx={6}
              fill="transparent"
              stroke={isSelected ? "#38bdf8" : isHovered ? colors.stroke : "transparent"}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <text
              x={node.x + 8}
              y={node.y + 22}
              fill={colors.text}
              fontSize={14}
              fontWeight={600}
              className="pointer-events-none"
            >
              {wrapTextLines(node.label, Math.max(12, Math.floor(node.w / 8)), 4).map(
                (line, idx) => (
                  <tspan key={`${node.id}-t-${idx}`} x={node.x + 8} dy={idx === 0 ? 0 : 18}>
                    {line}
                  </tspan>
                ),
              )}
            </text>
          </>
        )}

        {/* Lock Indicator */}
        {node.locked && (
          <g className="pointer-events-none">
            <circle
              cx={node.x + node.w - 10}
              cy={node.y + 10}
              r={8}
              fill="#18181b"
              stroke="#3f3f46"
            />
            <text
              x={node.x + node.w - 10}
              y={node.y + 13}
              textAnchor="middle"
              fill="#a1a1aa"
              fontSize={9}
              fontWeight={700}
            >
              L
            </text>
          </g>
        )}

        {/* Connection Ports (N/S/E/W) */}
        {showPorts &&
          (["N", "S", "E", "W"] as const).map((side) => {
            const pt = getPortPoint(node, side);
            return (
              <circle
                key={`${node.id}-port-${side}`}
                cx={pt.x}
                cy={pt.y}
                r={5}
                fill="#0ea5e9"
                stroke="#09090b"
                strokeWidth={1.5}
                className="cursor-crosshair"
                onPointerDown={(e) => handlePortPointerDown(e, node, side)}
              />
            );
          })}

        {/* 4-Corner Resize Handles */}
        {showResize &&
          [
            { h: "nw" as const, x: node.x, y: node.y, cursor: "nwse-resize" },
            { h: "ne" as const, x: node.x + node.w, y: node.y, cursor: "nesw-resize" },
            { h: "sw" as const, x: node.x, y: node.y + node.h, cursor: "nesw-resize" },
            { h: "se" as const, x: node.x + node.w, y: node.y + node.h, cursor: "nwse-resize" },
          ].map((corner) => (
            <rect
              key={`${node.id}-resize-${corner.h}`}
              x={corner.x - 4.5}
              y={corner.y - 4.5}
              width={9}
              height={9}
              rx={2}
              fill="#ffffff"
              stroke="#0ea5e9"
              strokeWidth={1.5}
              style={{ cursor: corner.cursor }}
              onPointerDown={(e) => handleResizePointerDown(e, node, corner.h)}
            />
          ))}
      </g>
    );
  };

  // Filtered stickies for Notes drawer
  const filteredStickies = useMemo(() => {
    if (notesFilter === "open") return stickies.filter((s) => !s.resolved);
    if (notesFilter === "resolved") return stickies.filter((s) => Boolean(s.resolved));
    return stickies;
  }, [notesFilter, stickies]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#000000] text-zinc-100 select-none font-sans">
      {/* ================================================================
          Top Bar (h-11)
         ================================================================ */}
      <header className="z-30 flex h-11 shrink-0 items-center justify-between border-b border-[#262626] bg-[#0A0A0A] px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-2 truncate">
            <Layers className="h-4 w-4 shrink-0 text-sky-400" />
            <span className="truncate text-sm font-semibold tracking-tight text-zinc-100">
              {doc.title}
            </span>
          </div>
          <span className="shrink-0 rounded-md border border-[#262626] bg-[#141414] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            {doc.kind}
          </span>
          {/* Save Status Indicator */}
          <span className="hidden items-center gap-1.5 text-[11px] text-zinc-400 sm:flex">
            {saveState === "saved" && (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span>Saved v{savedVersion}</span>
              </>
            )}
            {saveState === "unsaved" && (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span className="text-amber-300">Unsaved</span>
              </>
            )}
            {saveState === "saving" && (
              <>
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
                <span>Saving…</span>
              </>
            )}
            {saveState === "local" && (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                <span>Local scratchpad</span>
              </>
            )}
            {saveState === "error" && (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span className="text-rose-400">Save error</span>
              </>
            )}
          </span>
          {canSave && (
            <button
              type="button"
              onClick={() => setAutoSave((v) => !v)}
              className={`hidden items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition md:flex ${
                autoSave
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-[#262626] bg-[#141414] text-zinc-500 hover:text-zinc-300"
              }`}
              title="Toggle automatic saving of diagram edits"
            >
              <span>Auto-save {autoSave ? "on" : "off"}</span>
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          {/* @agent Notes Counter + Prompt */}
          <button
            type="button"
            onClick={() => {
              setNotesOpen((o) => !o);
              setInspectorTab("notes");
            }}
            className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition ${
              notesOpen
                ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                : "border-[#262626] bg-[#111111] text-zinc-300 hover:bg-[#1a1a1a]"
            }`}
            title="Toggle @agent Notes drawer"
          >
            <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden md:inline">@agent Notes</span>
            <span className="rounded bg-amber-500/20 px-1 text-[10px] font-semibold text-amber-300">
              {openHumanStickies.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAgentPrompt()}
            className="hidden h-7 items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 text-xs font-medium text-zinc-300 transition hover:bg-[#1a1a1a] lg:flex"
            title="Copy prompt referencing open @agent stickies"
          >
            {copiedPrompt ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            )}
            <span>{copiedPrompt ? "Copied" : "Agent Prompt"}</span>
          </button>

          {/* Cursor Name Tag Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setCursorMenuOpen((v) => !v);
                setLayoutMenuOpen(false);
                setExportMenuOpen(false);
              }}
              className="flex h-7 items-center gap-1.5 rounded-md border border-[#262626] bg-[#111111] px-2 text-xs font-medium text-zinc-300 transition hover:bg-[#1a1a1a]"
              title="Set your cursor name tag"
            >
              {cursorName.trim() ? (
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cursorColor }} />
              ) : (
                <User className="h-3.5 w-3.5 text-zinc-400" />
              )}
              <span className="max-w-[96px] truncate">{cursorName.trim() || "Your name"}</span>
            </button>
            {cursorMenuOpen && (
              <div className="absolute right-0 top-8 z-50 w-56 rounded-lg border border-[#262626] bg-[#111111] p-2.5 shadow-xl">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-zinc-300">Cursor name tag</span>
                  {cursorName.trim() && (
                    <button
                      type="button"
                      onClick={() => setCursorName("")}
                      className="text-[10px] text-zinc-500 hover:text-zinc-200"
                    >
                      Hide
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={cursorName}
                  onChange={(e) => setCursorName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") {
                      setCursorMenuOpen(false);
                    }
                  }}
                  placeholder="e.g. Edison"
                  maxLength={24}
                  className="w-full rounded-md border border-[#262626] bg-[#0a0a0a] px-2 py-1 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-500/60"
                />
                <div className="mt-2 flex items-center gap-1.5">
                  {["#38bdf8", "#34d399", "#a78bfa", "#fbbf24", "#fb7185", "#f97316"].map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setCursorColor(hex)}
                      className={`h-4 w-4 rounded-full transition ${
                        cursorColor === hex
                          ? "ring-2 ring-white ring-offset-1 ring-offset-[#111111]"
                          : "opacity-75 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: hex }}
                      title={`Cursor color ${hex}`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Auto-Layout Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setLayoutMenuOpen((v) => !v);
                setExportMenuOpen(false);
                setCursorMenuOpen(false);
              }}
              className="flex h-7 items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 text-xs font-medium text-zinc-300 transition hover:bg-[#1a1a1a]"
            >
              <span>Layout</span>
              <ChevronDown className="h-3 w-3 text-zinc-500" />
            </button>
            {layoutMenuOpen && (
              <div className="absolute right-0 top-8 z-50 w-44 rounded-lg border border-[#262626] bg-[#111111] p-1 shadow-xl">
                <button
                  type="button"
                  onClick={() => handleAutoLayout("LR")}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <span>Auto-Layout (LR)</span>
                  <span className="text-[10px] text-zinc-500">→</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAutoLayout("TD")}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <span>Auto-Layout (TD)</span>
                  <span className="text-[10px] text-zinc-500">↓</span>
                </button>
              </div>
            )}
          </div>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setLayoutMenuOpen(false);
              }}
              className="flex h-7 items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 text-xs font-medium text-zinc-300 transition hover:bg-[#1a1a1a]"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Export</span>
              <ChevronDown className="h-3 w-3 text-zinc-500" />
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 top-8 z-50 w-44 rounded-lg border border-[#262626] bg-[#111111] p-1 shadow-xl">
                <button
                  type="button"
                  onClick={handleExportSvg}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" />
                  <span>Export SVG</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPng()}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Export 2× PNG</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <FileJson className="h-3.5 w-3.5 text-amber-400" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportMermaid}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-[#1f1f23]"
                >
                  <Code2 className="h-3.5 w-3.5 text-violet-400" />
                  <span>Export Mermaid</span>
                </button>
              </div>
            )}
          </div>

          {/* Dark/Light Canvas Toggle */}
          <button
            type="button"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-[#262626] bg-[#111111] text-zinc-300 transition hover:bg-[#1a1a1a]"
            title={`Switch canvas to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {/* Primary Save / Fork Button */}
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saveState === "saving"}
            className="flex h-7 items-center gap-1.5 rounded-md bg-sky-500 px-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-60"
            title="Save diagram.json (Cmd+S)"
          >
            {!canSave && canFork ? (
              <>
                <GitFork className="h-3.5 w-3.5" />
                <span>Fork to Save</span>
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" />
                <span>Save</span>
                <kbd className="hidden rounded bg-sky-600/40 px-1 text-[10px] font-medium text-zinc-950 sm:inline">
                  ⌘S
                </kbd>
              </>
            )}
          </button>
        </div>
      </header>

      {/* ================================================================
          Main Workspace (Canvas + Floating Palettes + Right Inspector)
         ================================================================ */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Interactive SVG Canvas */}
        <div
          ref={containerRef}
          className="relative flex-1 overflow-hidden"
          style={{ backgroundColor: canvasBg }}
          onPointerMove={(e) => {
            const badge = cursorBadgeRef.current;
            const box = containerRef.current;
            if (!badge || !box || !cursorName.trim()) return;
            const rect = box.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            badge.style.transform = `translate3d(${Math.round(x + 14)}px, ${Math.round(y + 18)}px, 0)`;
            badge.style.opacity = "1";
          }}
          onPointerLeave={() => {
            if (cursorBadgeRef.current) {
              cursorBadgeRef.current.style.opacity = "0";
            }
          }}
        >
          {cursorName.trim() ? (
            <div
              ref={cursorBadgeRef}
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 z-40 select-none whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold text-zinc-950 shadow-md transition-opacity duration-100"
              style={{
                backgroundColor: cursorColor,
                opacity: 0,
                willChange: "transform",
              }}
            >
              {cursorName.trim()}
            </div>
          ) : null}
          <svg
            ref={svgRef}
            className={`h-full w-full touch-none ${cursorClass}`}
            onWheel={handleWheel}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
          >
            <title>{doc.title}</title>
            <defs>
              {/* Synchronized Dot Grid */}
              <pattern
                id="diagram-dot-grid"
                width={24 * viewport.zoom}
                height={24 * viewport.zoom}
                patternUnits="userSpaceOnUse"
                x={viewport.x % (24 * viewport.zoom)}
                y={viewport.y % (24 * viewport.zoom)}
              >
                <circle
                  cx={1.5}
                  cy={1.5}
                  r={Math.max(0.8, Math.min(1.4, viewport.zoom))}
                  fill={gridDotColor}
                />
              </pattern>

              {/* Arrowhead Markers per Semantic Color */}
              {SEMANTIC_COLOR_KEYS.map((key) => {
                const c = getColorTokens(key, theme).accent;
                return (
                  <g key={`markers-${key}`}>
                    <marker
                      id={`arrow-end-${key}`}
                      viewBox="0 0 10 10"
                      refX="8.5"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill={c} />
                    </marker>
                    <marker
                      id={`arrow-start-${key}`}
                      viewBox="0 0 10 10"
                      refX="1.5"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto"
                    >
                      <path d="M 9 1.5 L 1.5 5 L 9 8.5 z" fill={c} />
                    </marker>
                  </g>
                );
              })}
            </defs>

            {/* Infinite Dot Grid Backdrop */}
            <rect width="100%" height="100%" fill="url(#diagram-dot-grid)" />

            {/* Camera Layer */}
            <g transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.zoom})`}>
              {/* 1. Group Containers */}
              {groups.map(renderNode)}

              {/* 2. Anchor Tethers for Stickies */}
              {stickies.map((s) => {
                if (!s.anchorId) return null;
                const anchor = nodeById.get(s.anchorId);
                if (!anchor) return null;
                return (
                  <line
                    key={`tether-${s.id}`}
                    x1={anchor.x + anchor.w}
                    y1={anchor.y + anchor.h / 2}
                    x2={s.x}
                    y2={s.y + 24}
                    stroke="#f59e0b"
                    strokeOpacity={0.45}
                    strokeWidth={1.25}
                    strokeDasharray="4 4"
                    className="pointer-events-none"
                  />
                );
              })}

              {/* 3. Edges */}
              {doc.edges.map((edge) => {
                const src = nodeById.get(edge.from);
                const tgt = nodeById.get(edge.to);
                if (!src || !tgt) return null;
                const isSelected = selectedEdgeId === edge.id;
                const colorKey =
                  edge.color &&
                  SEMANTIC_COLOR_KEYS.includes(edge.color as (typeof SEMANTIC_COLOR_KEYS)[number])
                    ? edge.color
                    : "slate";
                const colors = getColorTokens(edge.color, theme);
                const { path, mid } = computeEdgePath(src, tgt, edge.routing ?? "bezier");
                const dash = getStrokeDasharray(edge.style);
                const arrow = edge.arrow ?? "end";

                return (
                  <g
                    key={edge.id}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    aria-label={edge.label ?? `${edge.from} to ${edge.to}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedEdgeId(edge.id);
                      setSelectedNodeIds([]);
                      setInspectorTab("inspector");
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setInlineEdit({
                        targetType: "edge",
                        id: edge.id,
                        value: edge.label ?? "",
                        multiline: false,
                      });
                    }}
                    className="cursor-pointer"
                  >
                    {/* Wide invisible hit target */}
                    <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
                    <path
                      d={path}
                      fill="none"
                      stroke={isSelected ? "#38bdf8" : colors.accent}
                      strokeWidth={isSelected ? 2.5 : 1.75}
                      strokeDasharray={dash}
                      markerEnd={
                        arrow === "end" || arrow === "both"
                          ? `url(#arrow-end-${colorKey})`
                          : undefined
                      }
                      markerStart={arrow === "both" ? `url(#arrow-start-${colorKey})` : undefined}
                    />
                    {edge.label && (
                      <g>
                        <rect
                          x={mid.x - (edge.label.length * 6.4 + 16) / 2}
                          y={mid.y - 11}
                          width={edge.label.length * 6.4 + 16}
                          height={22}
                          rx={6}
                          fill={theme === "dark" ? "#111318" : "#ffffff"}
                          stroke={isSelected ? "#38bdf8" : colors.stroke}
                          strokeWidth={1}
                        />
                        <text
                          x={mid.x}
                          y={mid.y + 4}
                          textAnchor="middle"
                          fill={theme === "dark" ? "#e2e8f0" : "#1e293b"}
                          fontSize={11}
                          fontWeight={500}
                          className="pointer-events-none select-none"
                        >
                          {edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* 4. Regular Nodes */}
              {regularNodes.map(renderNode)}

              {/* 5. Stickies & Text Annotations */}
              {topNodes.map(renderNode)}

              {/* 6. Live Rubber-Band Connector */}
              {connectDraft && (
                <line
                  x1={connectDraft.fromPoint.x}
                  y1={connectDraft.fromPoint.y}
                  x2={connectDraft.cursor.x}
                  y2={connectDraft.cursor.y}
                  stroke="#22d3ee"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  className="pointer-events-none"
                />
              )}

              {/* 7. Magnetic Alignment Snap Guides */}
              {snapGuides.map((g, i) =>
                g.orientation === "vertical" ? (
                  <line
                    key={`guide-v-${i}`}
                    x1={g.pos}
                    y1={g.start}
                    x2={g.pos}
                    y2={g.end}
                    stroke="#22d3ee"
                    strokeWidth={1 / viewport.zoom}
                    strokeDasharray={`${4 / viewport.zoom} ${3 / viewport.zoom}`}
                    className="pointer-events-none"
                  />
                ) : (
                  <line
                    key={`guide-h-${i}`}
                    x1={g.start}
                    y1={g.pos}
                    x2={g.end}
                    y2={g.pos}
                    stroke="#22d3ee"
                    strokeWidth={1 / viewport.zoom}
                    strokeDasharray={`${4 / viewport.zoom} ${3 / viewport.zoom}`}
                    className="pointer-events-none"
                  />
                ),
              )}

              {/* 8. Marquee Selection Box */}
              {marquee && (
                <rect
                  x={Math.min(marquee.x1, marquee.x2)}
                  y={Math.min(marquee.y1, marquee.y2)}
                  width={Math.abs(marquee.x2 - marquee.x1)}
                  height={Math.abs(marquee.y2 - marquee.y1)}
                  fill="rgba(56, 189, 248, 0.12)"
                  stroke="#38bdf8"
                  strokeWidth={1.25 / viewport.zoom}
                  className="pointer-events-none"
                />
              )}
            </g>
          </svg>

          {/* Inline Text Editor Overlay */}
          {inlineEdit && inlineEditStyle && (
            <div
              className="absolute z-40"
              style={inlineEditStyle}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {inlineEdit.multiline ? (
                <textarea
                  ref={inlineTextareaRef}
                  value={inlineEdit.value}
                  onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
                  onBlur={commitInlineEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setInlineEdit(null);
                    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      commitInlineEdit();
                    }
                  }}
                  className="h-full w-full resize-none rounded-lg border-2 border-sky-400 bg-[#111111]/95 p-2 text-xs text-zinc-100 shadow-lg outline-none"
                />
              ) : (
                <input
                  ref={inlineInputRef}
                  type="text"
                  value={inlineEdit.value}
                  onChange={(e) => setInlineEdit({ ...inlineEdit, value: e.target.value })}
                  onBlur={commitInlineEdit}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setInlineEdit(null);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      commitInlineEdit();
                    }
                  }}
                  className="h-full w-full rounded-lg border-2 border-sky-400 bg-[#111111]/95 px-2.5 text-center text-xs font-semibold text-zinc-100 shadow-lg outline-none"
                />
              )}
            </div>
          )}

          {/* Floating Left Tool Palette */}
          <aside className="absolute left-3 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1 rounded-xl border border-[#262626] bg-[#111111]/95 p-1.5 shadow-2xl backdrop-blur">
            {toolItems.map((item) => (
              <div key={item.id}>
                <button
                  type="button"
                  onClick={() => setTool(item.id)}
                  title={`${item.label} (${item.shortcut})`}
                  className={`group relative flex h-8 w-8 items-center justify-center rounded-lg transition ${
                    tool === item.id
                      ? "bg-sky-500 text-zinc-950"
                      : "text-zinc-400 hover:bg-[#1f1f23] hover:text-zinc-100"
                  }`}
                >
                  {item.icon}
                  <span
                    className={`absolute bottom-0.5 right-0.5 text-[8px] font-bold ${
                      tool === item.id ? "text-zinc-900" : "text-zinc-500"
                    }`}
                  >
                    {item.shortcut}
                  </span>
                </button>
                {item.dividerAfter && <div className="my-1 h-px w-full bg-[#262626]" />}
              </div>
            ))}
          </aside>

          {/* Bottom-Left Zoom & History Controls */}
          <div className="absolute bottom-3 left-3 z-20 flex items-center gap-1 rounded-xl border border-[#262626] bg-[#111111]/95 p-1 shadow-xl backdrop-blur">
            <button
              type="button"
              onClick={handleUndo}
              disabled={past.length === 0}
              title="Undo (Cmd+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-[#1f1f23] disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Redo (Cmd+Shift+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-[#1f1f23] disabled:opacity-30"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-4 w-px bg-[#262626]" />
            <button
              type="button"
              onClick={() =>
                setViewport((v) => ({
                  ...v,
                  zoom: Math.max(MIN_ZOOM, Number((v.zoom / 1.15).toFixed(2))),
                }))
              }
              title="Zoom out"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-[#1f1f23]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewport((v) => ({ ...v, zoom: 1 }))}
              title="Reset zoom to 100%"
              className="min-w-[44px] rounded-lg px-1.5 py-1 text-center text-[11px] font-medium text-zinc-300 hover:bg-[#1f1f23]"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() =>
                setViewport((v) => ({
                  ...v,
                  zoom: Math.min(MAX_ZOOM, Number((v.zoom * 1.15).toFixed(2))),
                }))
              }
              title="Zoom in"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 transition hover:bg-[#1f1f23]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitToView()}
              title="Fit to view (Shift+1)"
              className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-zinc-300 transition hover:bg-[#1f1f23]"
            >
              <Maximize2 className="h-3 w-3" />
              <span>Fit</span>
            </button>
          </div>

          {/* Toast Notification */}
          {toast && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-lg border border-[#262626] bg-[#111111]/95 px-3 py-1.5 text-xs font-medium text-zinc-100 shadow-xl">
              {toast}
            </div>
          )}
        </div>

        {/* ================================================================
            Right Contextual Inspector & @agent Notes Drawer (w-64)
           ================================================================ */}
        {showRightPanel && (
          <aside className="z-20 flex w-64 shrink-0 flex-col border-l border-[#262626] bg-[#0A0A0A]">
            {/* Panel Header Tabs */}
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#262626] px-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setInspectorTab("inspector")}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition ${
                    inspectorTab === "inspector"
                      ? "bg-[#1f1f23] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  Inspector
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("notes")}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                    inspectorTab === "notes"
                      ? "bg-[#1f1f23] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <span>Notes</span>
                  <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                    {openHumanStickies.length}
                  </span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNotesOpen(false);
                  setSelectedNodeIds([]);
                  setSelectedEdgeId(null);
                }}
                className="flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-[#1a1a1a] hover:text-zinc-200"
                title="Close panel"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 text-xs">
              {/* NOTES DRAWER TAB */}
              {inspectorTab === "notes" && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-1">
                    {(["open", "resolved", "all"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setNotesFilter(f)}
                        className={`flex-1 rounded-md py-1 text-[11px] font-medium capitalize transition ${
                          notesFilter === f
                            ? "bg-[#1f1f23] text-zinc-100"
                            : "text-zinc-500 hover:text-zinc-300"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={addAgentSticky}
                      className="flex flex-1 items-center justify-center gap-1 rounded-md border border-[#262626] bg-[#141414] py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-[#1f1f23]"
                    >
                      <Plus className="h-3 w-3 text-amber-400" />
                      <span>Add Note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyAgentPrompt()}
                      className="flex flex-1 items-center justify-center gap-1 rounded-md bg-amber-500/20 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Copy Prompt</span>
                    </button>
                  </div>

                  {filteredStickies.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[#262626] p-4 text-center text-[11px] text-zinc-500">
                      No {notesFilter === "all" ? "" : notesFilter} sticky notes. Press{" "}
                      <kbd className="rounded bg-[#1a1a1a] px-1 text-zinc-300">S</kbd> to drop an
                      @agent note on the canvas.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {filteredStickies.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            focusNode(s.id);
                            setInspectorTab("inspector");
                          }}
                          className="rounded-lg border border-[#262626] bg-[#111111] p-2.5 text-left transition hover:border-amber-500/50 hover:bg-[#161619]"
                        >
                          <div className="mb-1 flex items-center justify-between">
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                              {s.author === "agent" ? "agent" : "human"}
                            </span>
                            {s.status === "working" && !s.resolved ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-sky-400">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                <span>Working…</span>
                              </span>
                            ) : (
                              <span
                                className={`text-[10px] ${
                                  s.resolved || s.status === "resolved"
                                    ? "text-emerald-400"
                                    : "text-zinc-500"
                                }`}
                              >
                                {s.resolved || s.status === "resolved" ? "Resolved" : "Open"}
                              </span>
                            )}
                          </div>
                          <p className="line-clamp-3 text-[11px] leading-relaxed text-zinc-200">
                            {s.label}
                          </p>
                          {s.replies && s.replies.length > 0 && (
                            <div className="mt-1.5 text-[10px] text-zinc-500">
                              {s.replies.length} {s.replies.length === 1 ? "reply" : "replies"}
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* INSPECTOR TAB — NODE */}
              {inspectorTab === "inspector" && selectedNode && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      {selectedNode.type === "sticky" ? "@agent Sticky" : "Node"}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">{selectedNode.id}</span>
                  </div>

                  {/* Sticky Author & Resolved Toggle */}
                  {selectedNode.type === "sticky" && (
                    <div className="flex items-center justify-between rounded-lg border border-[#262626] bg-[#111111] p-2">
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                        {selectedNode.author ?? "human"}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateSelectedNode({ resolved: !selectedNode.resolved })}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                          selectedNode.resolved
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-[#1f1f23] text-zinc-300 hover:bg-[#2a2a30]"
                        }`}
                      >
                        {selectedNode.resolved ? "Resolved" : "Mark Resolved"}
                      </button>
                    </div>
                  )}

                  {/* Label */}
                  <div className="flex flex-col gap-1">
                    <label htmlFor="inspector-node-label" className="text-[11px] text-zinc-400">
                      {selectedNode.type === "sticky" ? "Note" : "Label"}
                    </label>
                    {selectedNode.type === "sticky" || selectedNode.type === "text" ? (
                      <textarea
                        id="inspector-node-label"
                        rows={3}
                        value={selectedNode.label}
                        onChange={(e) => updateSelectedNode({ label: e.target.value })}
                        className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                      />
                    ) : (
                      <input
                        id="inspector-node-label"
                        type="text"
                        value={selectedNode.label}
                        onChange={(e) => updateSelectedNode({ label: e.target.value })}
                        className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                      />
                    )}
                  </div>

                  {/* Sublabel */}
                  {selectedNode.type !== "sticky" && selectedNode.type !== "text" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-zinc-400">Sublabel</span>
                      <input
                        type="text"
                        value={selectedNode.sublabel ?? ""}
                        placeholder="Optional subtitle or metadata"
                        onChange={(e) =>
                          updateSelectedNode({ sublabel: e.target.value || undefined })
                        }
                        className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                      />
                    </label>
                  )}

                  {/* Node Type */}
                  {selectedNode.type !== "sticky" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-zinc-400">Shape</span>
                      <select
                        value={selectedNode.type}
                        onChange={(e) => updateSelectedNode({ type: e.target.value as NodeType })}
                        className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                      >
                        <option value="rect">Rectangle</option>
                        <option value="rounded">Rounded</option>
                        <option value="diamond">Diamond</option>
                        <option value="database">Database</option>
                        <option value="group">Group</option>
                        <option value="text">Text</option>
                      </select>
                    </label>
                  )}

                  {/* Semantic Color Swatches */}
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] text-zinc-400">Color</span>
                    <div className="grid grid-cols-8 gap-1.5">
                      {SEMANTIC_COLOR_KEYS.map((key) => (
                        <button
                          key={key}
                          type="button"
                          title={key}
                          onClick={() => updateSelectedNode({ color: key })}
                          className={`h-5 w-5 rounded-full transition ${
                            (selectedNode.color ?? "slate") === key
                              ? "ring-2 ring-white ring-offset-2 ring-offset-[#0A0A0A]"
                              : "opacity-80 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: SWATCH_HEX[key] }}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Sticky Replies Thread */}
                  {selectedNode.type === "sticky" && (
                    <div className="flex flex-col gap-2 border-t border-[#262626] pt-3">
                      <span className="text-[11px] font-medium text-zinc-400">
                        Thread ({selectedNode.replies?.length ?? 0})
                      </span>
                      <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                        {(selectedNode.replies ?? []).map((r, idx) => (
                          <div
                            key={`${selectedNode.id}-rep-${idx}`}
                            className="rounded-md border border-[#262626] bg-[#111111] p-2"
                          >
                            <div className="mb-0.5 flex items-center justify-between text-[10px]">
                              <span
                                className={
                                  r.author === "agent"
                                    ? "font-semibold text-sky-400"
                                    : "font-semibold text-amber-300"
                                }
                              >
                                {r.author}
                              </span>
                              {r.at && <span className="text-zinc-500">{r.at}</span>}
                            </div>
                            <p className="text-[11px] text-zinc-200">{r.text}</p>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddStickyReply();
                            }
                          }}
                          placeholder="Add reply…"
                          className="min-w-0 flex-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          onClick={handleAddStickyReply}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500 text-zinc-950 hover:bg-sky-400"
                          title="Send reply"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Lock / Duplicate / Delete Actions */}
                  <div className="flex flex-col gap-1.5 border-t border-[#262626] pt-3">
                    <button
                      type="button"
                      onClick={() => updateSelectedNode({ locked: !selectedNode.locked })}
                      className="flex items-center justify-between rounded-md border border-[#262626] bg-[#111111] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
                    >
                      <span className="flex items-center gap-1.5">
                        {selectedNode.locked ? (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5 text-zinc-400" />
                        )}
                        <span>{selectedNode.locked ? "Position Locked" : "Lock Position"}</span>
                      </span>
                    </button>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={handleDuplicateSelection}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md border border-[#262626] bg-[#111111] py-1.5 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelection}
                        className="flex flex-1 items-center justify-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* INSPECTOR TAB — EDGE */}
              {inspectorTab === "inspector" && !selectedNode && selectedEdge && (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      Connector
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">{selectedEdge.id}</span>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">Label</span>
                    <input
                      type="text"
                      value={selectedEdge.label ?? ""}
                      placeholder="e.g., HTTPS, gRPC, async"
                      onChange={(e) => updateSelectedEdge({ label: e.target.value || undefined })}
                      className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">Line Style</span>
                    <select
                      value={selectedEdge.style ?? "solid"}
                      onChange={(e) =>
                        updateSelectedEdge({
                          style: e.target.value as DiagramEdge["style"],
                        })
                      }
                      className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                    >
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">Routing</span>
                    <select
                      value={selectedEdge.routing ?? "bezier"}
                      onChange={(e) =>
                        updateSelectedEdge({
                          routing: e.target.value as DiagramEdge["routing"],
                        })
                      }
                      className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                    >
                      <option value="bezier">Bezier Curve</option>
                      <option value="orthogonal">Orthogonal Elbow</option>
                      <option value="straight">Straight</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">Arrowhead</span>
                    <select
                      value={selectedEdge.arrow ?? "end"}
                      onChange={(e) =>
                        updateSelectedEdge({
                          arrow: e.target.value as DiagramEdge["arrow"],
                        })
                      }
                      className="rounded-md border border-[#262626] bg-[#111111] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500"
                    >
                      <option value="end">End Arrow</option>
                      <option value="both">Bidirectional</option>
                      <option value="none">No Arrow</option>
                    </select>
                  </label>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] text-zinc-400">Color</span>
                    <div className="grid grid-cols-8 gap-1.5">
                      {SEMANTIC_COLOR_KEYS.map((key) => (
                        <button
                          key={key}
                          type="button"
                          title={key}
                          onClick={() => updateSelectedEdge({ color: key })}
                          className={`h-5 w-5 rounded-full transition ${
                            (selectedEdge.color ?? "slate") === key
                              ? "ring-2 ring-white ring-offset-2 ring-offset-[#0A0A0A]"
                              : "opacity-80 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: SWATCH_HEX[key] }}
                        />
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleDeleteSelection}
                    className="mt-2 flex items-center justify-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Connector</span>
                  </button>
                </div>
              )}

              {/* INSPECTOR TAB — EMPTY */}
              {inspectorTab === "inspector" && !selectedNode && !selectedEdge && (
                <div className="rounded-lg border border-dashed border-[#262626] p-4 text-center text-[11px] text-zinc-500">
                  Select a node or connector on the canvas to inspect its properties.
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ================================================================
          Mermaid Export Modal
         ================================================================ */}
      {mermaidModal !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mermaid Export"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="Close Mermaid export modal"
            onClick={() => setMermaidModal(null)}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div className="relative z-10 flex w-full max-w-lg flex-col rounded-xl border border-[#262626] bg-[#0A0A0A] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#262626] px-4 py-3">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-violet-400" />
                <span className="text-sm font-semibold text-zinc-100">Mermaid Export</span>
              </div>
              <button
                type="button"
                onClick={() => setMermaidModal(null)}
                className="rounded p-1 text-zinc-400 hover:bg-[#1a1a1a] hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="max-h-80 overflow-auto bg-[#050507] p-4 font-mono text-xs leading-relaxed text-zinc-200 select-text">
              {mermaidModal}
            </pre>
            <div className="flex items-center justify-end gap-2 border-t border-[#262626] px-4 py-3">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(mermaidModal);
                  if (ok) showToast("Copied Mermaid syntax");
                }}
                className="flex items-center gap-1.5 rounded-md border border-[#262626] bg-[#141414] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#1f1f23]"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadBlob(
                    new Blob([mermaidModal], { type: "text/plain;charset=utf-8" }),
                    `${slugifyFilename(doc.title)}.mmd`,
                  );
                  showToast("Downloaded .mmd file");
                }}
                className="flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-sky-400"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download .mmd</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default DiagramCanvas;
