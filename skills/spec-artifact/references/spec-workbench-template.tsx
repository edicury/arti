import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  FileText,
  Flame,
  FolderKanban,
  GitFork,
  GitPullRequest,
  Hash,
  HelpCircle,
  Info,
  Layers,
  Lightbulb,
  Loader2,
  Lock,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  PenLine,
  Plus,
  Printer,
  Save,
  Scale,
  Send,
  Sparkles,
  Sun,
  Table,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

// ============================================================================
// Exported Types
// ============================================================================

export type SpecKind = "PRD" | "RFC" | "Tech Spec" | "ADR";
export type SpecStatus = "Draft" | "In Review" | "Approved" | "Shipped";
export type ViewMode = "read" | "edit" | "split";
export type CommentStatus = "open" | "working" | "resolved";
export type PhaseStatus = "not-started" | "in-progress" | "in-review" | "done" | "blocked";

export interface SpecPhaseLink {
  label: string;
  href: string;
  kind?: "pr" | "ticket" | "review" | "diagram" | "mockup" | "doc";
}

export interface SpecPhase {
  id: string;
  title: string;
  status: PhaseStatus;
  owner?: string;
  ticket?: string;
  prUrl?: string;
  summary?: string;
  completedAt?: string;
  links?: SpecPhaseLink[];
}

export interface SpecDocEntry {
  id: string;
  title: string;
  filePath: string;
}

export interface SpecDecision {
  id: string;
  date: string;
  decision: string;
  rationale: string;
  status: "Proposed" | "Accepted" | "Superseded";
  owner?: string;
  locked?: boolean;
}

export interface SpecOpenQuestion {
  id: string;
  question: string;
  owner?: string;
  blocking?: boolean;
  status: "open" | "resolved";
  resolution?: string;
  anchorSlug?: string;
}

export interface CommentReply {
  author: "human" | "agent";
  text: string;
  at: string;
}

export interface SectionComment {
  id: string;
  docPath: string;
  anchorSlug: string;
  headingText: string;
  author: "human" | "agent";
  body: string;
  status: CommentStatus;
  resolved?: boolean;
  createdAt: string;
  replies?: CommentReply[];
}

export interface SpecMeta {
  schemaVersion: 1;
  title: string;
  kind: SpecKind;
  status: SpecStatus;
  version: string;
  owner: string;
  targetRelease?: string;
  reviewers?: Array<{ name: string; approved?: boolean }>;
  linkedArtifacts?: Array<{
    label: string;
    href: string;
    kind?: "diagram" | "mockup" | "pr" | "folder";
  }>;
  docs: SpecDocEntry[];
  decisions: SpecDecision[];
  openQuestions: SpecOpenQuestion[];
  comments: SectionComment[];
  phases?: SpecPhase[];
}

export interface SpecWorkbenchProps {
  initialMeta: SpecMeta;
  initialDocs: Record<string, string>;
}

// ============================================================================
// Arti Bridge Types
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

// ============================================================================
// Zero-Dependency Safe Markdown Engine
// ============================================================================

type CalloutKind = "NOTE" | "WARNING" | "IMPORTANT" | "TIP" | "CAUTION";
type TableAlign = "left" | "center" | "right";

interface TocHeading {
  slug: string;
  level: 1 | 2 | 3 | 4;
  text: string;
}

interface TaskStats {
  done: number;
  total: number;
}

interface MdListItem {
  text: string;
  lineIndex: number;
  task?: { checked: boolean };
}

type MdBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string; slug: string; lineIndex: number }
  | { type: "paragraph"; text: string; lineIndex: number }
  | { type: "code"; lang: string; code: string; lineIndex: number }
  | { type: "callout"; kind: CalloutKind; lines: string[]; lineIndex: number }
  | { type: "blockquote"; lines: string[]; lineIndex: number }
  | {
      type: "table";
      headers: string[];
      alignments: TableAlign[];
      rows: string[][];
      lineIndex: number;
    }
  | { type: "list"; ordered: boolean; items: MdListItem[]; lineIndex: number }
  | { type: "hr"; lineIndex: number };

interface ParsedMarkdown {
  blocks: MdBlock[];
  headings: TocHeading[];
  tasks: TaskStats;
}

function slugify(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return cleaned || "section";
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let escaped = false;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escaped) {
      current += ch;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableDelimiter(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) {
      alignments.push("center");
    } else if (cell.endsWith(":")) {
      alignments.push("right");
    } else {
      alignments.push("left");
    }
  }
  return alignments;
}

function isHorizontalRule(line: string): boolean {
  return /^(?:\s*[-*_]\s*){3,}$/.test(line);
}

function isHeadingLine(line: string): boolean {
  return /^(#{1,4})\s+(.+)$/.test(line);
}

function isFenceLine(line: string): boolean {
  return /^\s*```/.test(line);
}

function isBlockquoteLine(line: string): boolean {
  return /^\s*>/.test(line);
}

function isUnorderedListLine(line: string): boolean {
  return /^\s*[-*+]\s+/.test(line);
}

function isOrderedListLine(line: string): boolean {
  return /^\s*\d+\.\s+/.test(line);
}

function parseMarkdown(md: string): ParsedMarkdown {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  const headings: TocHeading[] = [];
  const slugCounts = new Map<string, number>();
  let doneTasks = 0;
  let totalTasks = 0;

  const nextSlug = (raw: string): string => {
    const base = slugify(raw);
    const count = slugCounts.get(base) ?? 0;
    slugCounts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^\s*```(\S*)\s*$/);
    if (fenceMatch) {
      const startLine = i;
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      blocks.push({
        type: "code",
        lang,
        code: codeLines.join("\n"),
        lineIndex: startLine,
      });
      continue;
    }

    // Heading (# to ####)
    const headingMatch = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const text = headingMatch[2].trim();
      const slug = nextSlug(text);
      headings.push({ slug, level, text });
      blocks.push({ type: "heading", level, text, slug, lineIndex: i });
      i++;
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(line)) {
      blocks.push({ type: "hr", lineIndex: i });
      i++;
      continue;
    }

    // Blockquote / GitHub Callout
    if (isBlockquoteLine(line)) {
      const startLine = i;
      const quoteLines: string[] = [];
      while (i < lines.length && isBlockquoteLine(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const calloutMatch = quoteLines[0]?.match(/^\[!(NOTE|WARNING|IMPORTANT|TIP|CAUTION)\]\s*$/i);
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase() as CalloutKind;
        blocks.push({
          type: "callout",
          kind,
          lines: quoteLines.slice(1),
          lineIndex: startLine,
        });
      } else {
        blocks.push({
          type: "blockquote",
          lines: quoteLines,
          lineIndex: startLine,
        });
      }
      continue;
    }

    // GFM Pipe Table
    if (line.includes("|") && i + 1 < lines.length) {
      const alignments = parseTableDelimiter(lines[i + 1]);
      if (alignments) {
        const startLine = i;
        const headers = splitTableRow(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({
          type: "table",
          headers,
          alignments,
          rows,
          lineIndex: startLine,
        });
        continue;
      }
    }

    // Lists (unordered / task list / ordered)
    if (isUnorderedListLine(line) || isOrderedListLine(line)) {
      const startLine = i;
      const ordered = isOrderedListLine(line);
      const items: MdListItem[] = [];
      while (
        i < lines.length &&
        (ordered ? isOrderedListLine(lines[i]) : isUnorderedListLine(lines[i]))
      ) {
        const rawLine = lines[i];
        if (!ordered) {
          const taskMatch = rawLine.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/);
          if (taskMatch) {
            const checked = taskMatch[1].toLowerCase() === "x";
            totalTasks++;
            if (checked) doneTasks++;
            items.push({
              text: taskMatch[2],
              lineIndex: i,
              task: { checked },
            });
            i++;
            continue;
          }
          items.push({
            text: rawLine.replace(/^\s*[-*+]\s+/, ""),
            lineIndex: i,
          });
        } else {
          items.push({
            text: rawLine.replace(/^\s*\d+\.\s+/, ""),
            lineIndex: i,
          });
        }
        i++;
      }
      blocks.push({ type: "list", ordered, items, lineIndex: startLine });
      continue;
    }

    // Paragraph
    const startLine = i;
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !isFenceLine(lines[i]) &&
      !isHeadingLine(lines[i]) &&
      !isHorizontalRule(lines[i]) &&
      !isBlockquoteLine(lines[i]) &&
      !isUnorderedListLine(lines[i]) &&
      !isOrderedListLine(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && parseTableDelimiter(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: "paragraph",
      text: paraLines.join(" "),
      lineIndex: startLine,
    });
  }

  return {
    blocks,
    headings,
    tasks: { done: doneTasks, total: totalTasks },
  };
}

function isSafeHref(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith("#") || (trimmed.startsWith("/") && !trimmed.startsWith("//")))
    return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string, isDark: boolean, keyPrefix = "in"): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)]+\))|((?:^|[\s(])@[a-zA-Z0-9_-]+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);
  let idx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const full = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (match[1]) {
      // Inline code
      nodes.push(
        <code
          key={key}
          className={
            isDark
              ? "rounded bg-[#171717] border border-[#262626] px-1.5 py-0.5 font-mono text-[0.85em] text-[#E5E5E5]"
              : "rounded bg-[#F4F4F5] border border-[#E4E4E7] px-1.5 py-0.5 font-mono text-[0.85em] text-[#18181B]"
          }
        >
          {full.slice(1, -1)}
        </code>,
      );
    } else if (match[2]) {
      // Bold
      nodes.push(
        <strong
          key={key}
          className={isDark ? "font-semibold text-white" : "font-semibold text-black"}
        >
          {renderInline(full.slice(2, -2), isDark, `${key}-b`)}
        </strong>,
      );
    } else if (match[3]) {
      // Strikethrough
      nodes.push(
        <del key={key} className="line-through opacity-60">
          {renderInline(full.slice(2, -2), isDark, `${key}-s`)}
        </del>,
      );
    } else if (match[4]) {
      // Italic
      nodes.push(
        <em key={key} className="italic">
          {renderInline(full.slice(1, -1), isDark, `${key}-i`)}
        </em>,
      );
    } else if (match[5]) {
      // Link [label](href)
      const linkMatch = full.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        const href = linkMatch[2].trim();
        const external = href.startsWith("http://") || href.startsWith("https://");
        nodes.push(
          <a
            key={key}
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            className={
              isDark
                ? "underline decoration-[#525252] underline-offset-4 hover:decoration-white text-white transition-colors"
                : "underline decoration-[#A1A1AA] underline-offset-4 hover:decoration-black text-black transition-colors"
            }
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(full);
      }
    } else if (match[6]) {
      // @mention
      const leading = full.startsWith("@") ? "" : full[0];
      const mention = full.startsWith("@") ? full : full.slice(1);
      if (leading) nodes.push(leading);
      const isAgent = mention.toLowerCase() === "@agent";
      nodes.push(
        <span
          key={key}
          className={
            isAgent
              ? isDark
                ? "inline-flex items-center rounded px-1 py-0.5 font-mono text-[0.82em] bg-amber-500/15 text-amber-300 border border-amber-500/30"
                : "inline-flex items-center rounded px-1 py-0.5 font-mono text-[0.82em] bg-amber-100 text-amber-900 border border-amber-300"
              : isDark
                ? "font-mono text-[0.85em] text-[#D4D4D4] bg-[#1A1A1A] px-1 rounded"
                : "font-mono text-[0.85em] text-[#27272A] bg-[#F4F4F5] px-1 rounded"
          }
        >
          {mention}
        </span>,
      );
    }

    lastIndex = match.index + full.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function toggleTaskLine(md: string, lineIndex: number): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const target = lines[lineIndex];
  if (typeof target !== "string") return md;
  if (/^(\s*[-*+]\s+\[)([ ])(\].*)$/.test(target)) {
    lines[lineIndex] = target.replace(/^(\s*[-*+]\s+\[)([ ])(\].*)$/, "$1x$3");
  } else if (/^(\s*[-*+]\s+\[)([xX])(\].*)$/.test(target)) {
    lines[lineIndex] = target.replace(/^(\s*[-*+]\s+\[)([xX])(\].*)$/, "$1 $3");
  }
  return lines.join("\n");
}

// ============================================================================
// Utilities
// ============================================================================

const STATUS_CYCLE: SpecStatus[] = ["Draft", "In Review", "Approved", "Shipped"];
const PHASE_STATUS_CYCLE: PhaseStatus[] = [
  "not-started",
  "in-progress",
  "in-review",
  "done",
  "blocked",
];
const PHASE_STATUS_LABELS: Record<PhaseStatus, string> = {
  "not-started": "Not Started",
  "in-progress": "In Progress",
  "in-review": "In Review",
  done: "Done",
  blocked: "Blocked",
};

function normalizeCommentStatus(comment: SectionComment): CommentStatus {
  if (comment.status) return comment.status;
  return comment.resolved ? "resolved" : "open";
}

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return iso;
  }
}

function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildCombinedMarkdown(meta: SpecMeta, docs: Record<string, string>): string {
  const header = [
    `# ${meta.title}`,
    "",
    `- **Kind:** ${meta.kind}`,
    `- **Status:** ${meta.status}`,
    `- **Version:** ${meta.version}`,
    `- **Owner:** ${meta.owner}`,
    meta.targetRelease ? `- **Target Release:** ${meta.targetRelease}` : null,
    "",
  ]
    .filter((v): v is string => v !== null)
    .join("\n");

  const docSections = meta.docs
    .map((d) => `<!-- ${d.filePath} -->\n\n${docs[d.filePath] ?? ""}`)
    .join("\n\n---\n\n");

  const phasesSection =
    meta.phases && meta.phases.length > 0
      ? `\n\n---\n\n## Phases & Completion\n\n| Phase | Status | Ticket | PR | Summary |\n| --- | --- | --- | --- | --- |\n${meta.phases
          .map((p) => {
            const esc = (v: string) => v.replace(/\|/g, "\\|").replace(/\n/g, " ");
            const phaseLabel = `${esc(p.id)}: ${esc(p.title)}`;
            const statusLabel = `${PHASE_STATUS_LABELS[p.status]}${p.completedAt ? ` (${esc(p.completedAt)})` : ""}`;
            const ticketCell = p.ticket ? esc(p.ticket) : "—";
            const prCell = p.prUrl && isSafeHref(p.prUrl) ? `[PR](${p.prUrl.trim()})` : "—";
            const summaryCell = p.summary ? esc(p.summary) : "—";
            return `| ${phaseLabel} | ${statusLabel} | ${ticketCell} | ${prCell} | ${summaryCell} |`;
          })
          .join("\n")}`
      : "";

  const decisionsSection =
    meta.decisions.length > 0
      ? `\n\n---\n\n## Decision Log\n\n| ID | Date | Decision | Rationale | Status |\n| --- | --- | --- | --- | --- |\n${meta.decisions
          .map(
            (dec) =>
              `| ${dec.id} | ${dec.date} | ${dec.decision.replace(/\|/g, "\\|")} | ${dec.rationale.replace(/\|/g, "\\|")} | ${dec.status} |`,
          )
          .join("\n")}`
      : "";

  const questionsSection =
    meta.openQuestions.length > 0
      ? `\n\n---\n\n## Open Questions\n\n${meta.openQuestions
          .map(
            (q) =>
              `- [${q.status === "resolved" ? "x" : " "}] **${q.id}**${q.blocking ? " *(Blocking)*" : ""}: ${q.question}${q.resolution ? ` — *Resolution:* ${q.resolution}` : ""}`,
          )
          .join("\n")}`
      : "";

  return `${header}\n---\n\n${docSections}${phasesSection}${decisionsSection}${questionsSection}\n`;
}

function buildAgentPrompt(meta: SpecMeta): string {
  const activeComments = meta.comments.filter((c) => {
    const st = normalizeCommentStatus(c);
    return st === "open" || st === "working";
  });
  const openQuestions = meta.openQuestions.filter((q) => q.status === "open");

  const lines: string[] = [
    `Please iterate on the "${meta.title}" (${meta.kind} ${meta.version.startsWith("v") ? meta.version : `v${meta.version}`}) Living Spec artifact.`,
    "",
  ];

  if (activeComments.length > 0) {
    lines.push("### Open @agent Section Comments to Address:");
    for (const c of activeComments) {
      lines.push(`- [${c.id}] \`${c.docPath}#${c.anchorSlug}\` (${c.headingText}) — ${c.body}`);
      if (c.replies && c.replies.length > 0) {
        const last = c.replies[c.replies.length - 1];
        lines.push(`  - Latest reply (${last.author}): ${last.text}`);
      }
    }
    lines.push("");
  } else {
    lines.push(
      "No open @agent comments currently. Please review the spec for gaps or ambiguities.",
    );
    lines.push("");
  }

  if (openQuestions.length > 0) {
    lines.push("### Open Questions:");
    for (const q of openQuestions) {
      lines.push(
        `- [${q.id}]${q.blocking ? " [BLOCKING]" : ""} ${q.question}${q.owner ? ` (Owner: ${q.owner})` : ""}`,
      );
    }
    lines.push("");
  }

  lines.push(
    "After updating the affected Markdown files in `spec/`, mark addressed comments as `resolved` (with an agent reply summarizing the change) in `spec.json`.",
  );
  return lines.join("\n");
}

function getStorageKey(meta: SpecMeta, artifactId?: string): string {
  if (artifactId) return `arti-spec-workbench:${artifactId}`;
  return `arti-spec-workbench:${slugify(meta.title)}`;
}

// ============================================================================
// Subcomponents
// ============================================================================

function CodeBlockView({ lang, code, isDark }: { lang: string; code: string; isDark: boolean }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div
      className={
        isDark
          ? "my-4 overflow-hidden rounded-lg border border-[#262626] bg-[#0A0A0A]"
          : "my-4 overflow-hidden rounded-lg border border-[#E5E5E5] bg-[#FAFAFA]"
      }
    >
      <div
        className={
          isDark
            ? "flex items-center justify-between border-b border-[#262626] bg-[#111111] px-3 py-1.5"
            : "flex items-center justify-between border-b border-[#E5E5E5] bg-[#F4F4F5] px-3 py-1.5"
        }
      >
        <span className="font-mono text-[11px] uppercase tracking-wider opacity-60">
          {lang || "text"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className={
            isDark
              ? "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#A3A3A3] hover:bg-[#262626] hover:text-white transition-colors"
              : "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[#52525B] hover:bg-[#E4E4E7] hover:text-black transition-colors"
          }
        >
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function CalloutView({
  kind,
  lines,
  isDark,
}: {
  kind: CalloutKind;
  lines: string[];
  isDark: boolean;
}) {
  const config: Record<
    CalloutKind,
    { label: string; border: string; bg: string; title: string; icon: ReactNode }
  > = {
    NOTE: {
      label: "Note",
      border: isDark ? "border-sky-500/40" : "border-sky-400",
      bg: isDark ? "bg-sky-500/8" : "bg-sky-50",
      title: isDark ? "text-sky-300" : "text-sky-800",
      icon: <Info className="h-3.5 w-3.5" />,
    },
    TIP: {
      label: "Tip",
      border: isDark ? "border-emerald-500/40" : "border-emerald-400",
      bg: isDark ? "bg-emerald-500/8" : "bg-emerald-50",
      title: isDark ? "text-emerald-300" : "text-emerald-800",
      icon: <Lightbulb className="h-3.5 w-3.5" />,
    },
    IMPORTANT: {
      label: "Important",
      border: isDark ? "border-violet-500/40" : "border-violet-400",
      bg: isDark ? "bg-violet-500/8" : "bg-violet-50",
      title: isDark ? "text-violet-300" : "text-violet-800",
      icon: <AlertCircle className="h-3.5 w-3.5" />,
    },
    WARNING: {
      label: "Warning",
      border: isDark ? "border-amber-500/40" : "border-amber-400",
      bg: isDark ? "bg-amber-500/8" : "bg-amber-50",
      title: isDark ? "text-amber-300" : "text-amber-800",
      icon: <AlertTriangle className="h-3.5 w-3.5" />,
    },
    CAUTION: {
      label: "Caution",
      border: isDark ? "border-rose-500/40" : "border-rose-400",
      bg: isDark ? "bg-rose-500/8" : "bg-rose-50",
      title: isDark ? "text-rose-300" : "text-rose-800",
      icon: <Flame className="h-3.5 w-3.5" />,
    },
  };

  const c = config[kind];

  return (
    <div className={`my-4 rounded-lg border-l-2 border ${c.border} ${c.bg} px-4 py-3`}>
      <div
        className={`mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${c.title}`}
      >
        {c.icon}
        <span>{c.label}</span>
      </div>
      <div className="space-y-1 text-sm leading-relaxed">
        {lines.map((line, idx) => (
          <p key={`cl-${idx}-${line.slice(0, 12)}`}>{renderInline(line, isDark, `cl-${idx}`)}</p>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// Main SpecWorkbench Component
// ============================================================================

export function SpecWorkbench({ initialMeta, initialDocs }: SpecWorkbenchProps) {
  const bridge = typeof window !== "undefined" ? window.__artiBridge : undefined;

  const [hostCaps, setHostCaps] = useState<ArtiHostCapabilities | null>(
    () => bridge?.getCapabilities?.() ?? null,
  );
  const [savedVersion, setSavedVersion] = useState<number | undefined>(
    () => hostCaps?.versionNumber ?? bridge?.versionNumber,
  );

  useEffect(() => {
    if (!bridge?.onCapabilities) return;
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

  // Restore local scratchpad if standalone (!canSave)
  const storageKey = useMemo(
    () => getStorageKey(initialMeta, bridge?.artifactId),
    [initialMeta, bridge?.artifactId],
  );

  const [meta, setMeta] = useState<SpecMeta>(() => {
    if (canSave || typeof window === "undefined") return initialMeta;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { meta?: SpecMeta };
        if (parsed.meta && parsed.meta.schemaVersion === 1) return parsed.meta;
      }
    } catch {
      // ignore storage errors
    }
    return initialMeta;
  });

  const [docs, setDocs] = useState<Record<string, string>>(() => {
    if (canSave || typeof window === "undefined") return initialDocs;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { docs?: Record<string, string> };
        if (parsed.docs && typeof parsed.docs === "object") {
          return { ...initialDocs, ...parsed.docs };
        }
      }
    } catch {
      // ignore storage errors
    }
    return initialDocs;
  });

  const [activeDocPath, setActiveDocPath] = useState<string>(
    () => initialMeta.docs[0]?.filePath ?? Object.keys(initialDocs)[0] ?? "",
  );
  const [viewMode, setViewMode] = useState<ViewMode>("read");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [leftRailOpen, setLeftRailOpen] = useState(false);
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false);
  const [commentFilter, setCommentFilter] = useState<"open" | "working" | "resolved" | "all">(
    "open",
  );
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Dirty tracking
  const [dirtyDocs, setDirtyDocs] = useState<Set<string>>(() => new Set());
  const [dirtyMeta, setDirtyMeta] = useState(false);
  const [autoSave, setAutoSave] = useState<boolean>(canSave);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [toast, setToast] = useState<string | null>(null);

  // Sync default autoSave when bridge capabilities arrive asynchronously
  const autoSaveInitializedRef = useRef(false);
  useEffect(() => {
    if (canSave && !autoSaveInitializedRef.current) {
      autoSaveInitializedRef.current = true;
      setAutoSave(true);
    }
  }, [canSave]);

  // Active heading for IntersectionObserver scroll-spy
  const [activeSlug, setActiveSlug] = useState<string>("");

  // Section inline comment composer
  const [composingSlug, setComposingSlug] = useState<string | null>(null);
  const [composingHeading, setComposingHeading] = useState<string>("");
  const [newCommentBody, setNewCommentBody] = useState("");
  const [expandedInlineThreads, setExpandedInlineThreads] = useState<Set<string>>(() => new Set());
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Collapsible sections
  const [phasesExpanded, setPhasesExpanded] = useState(true);
  const [decisionsExpanded, setDecisionsExpanded] = useState(true);
  const [questionsExpanded, setQuestionsExpanded] = useState(true);

  // Add / edit phase forms
  const [addingPhase, setAddingPhase] = useState(false);
  const [newPhaseTitle, setNewPhaseTitle] = useState("");
  const [newPhaseTicket, setNewPhaseTicket] = useState("");
  const [newPhaseOwner, setNewPhaseOwner] = useState("");
  const [editingPhaseId, setEditingPhaseId] = useState<string | null>(null);
  const [editPhasePrUrl, setEditPhasePrUrl] = useState("");
  const [editPhaseTicket, setEditPhaseTicket] = useState("");
  const [editPhaseSummary, setEditPhaseSummary] = useState("");

  // Add decision form
  const [addingDecision, setAddingDecision] = useState(false);
  const [newDecTitle, setNewDecTitle] = useState("");
  const [newDecRationale, setNewDecRationale] = useState("");
  const [newDecOwner, setNewDecOwner] = useState("");

  // Add question form
  const [addingQuestion, setAddingQuestion] = useState(false);
  const [newQText, setNewQText] = useState("");
  const [newQOwner, setNewQOwner] = useState("");
  const [newQBlocking, setNewQBlocking] = useState(false);
  const [resolvingQId, setResolvingQId] = useState<string | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState("");

  // Refs for latest state in async handlers/exporters
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const dirtyDocsRef = useRef(dirtyDocs);
  dirtyDocsRef.current = dirtyDocs;
  const dirtyMetaRef = useRef(dirtyMeta);
  dirtyMetaRef.current = dirtyMeta;
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const readScrollRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const isDark = theme === "dark";

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [exportMenuOpen]);

  // Active markdown & deferred markdown for smooth Split mode
  const activeMarkdown = docs[activeDocPath] ?? "";
  const deferredMarkdown = useDeferredValue(activeMarkdown);
  const previewMarkdown = viewMode === "split" ? deferredMarkdown : activeMarkdown;

  const parsedActive = useMemo(() => parseMarkdown(previewMarkdown), [previewMarkdown]);

  // Aggregate task criteria across all docs
  const allTaskStats = useMemo(() => {
    let done = 0;
    let total = 0;
    for (const entry of meta.docs) {
      const content = docs[entry.filePath] ?? "";
      const parsed = parseMarkdown(content);
      done += parsed.tasks.done;
      total += parsed.tasks.total;
    }
    return { done, total };
  }, [meta.docs, docs]);

  // Comment counts
  const openCommentCount = useMemo(
    () => meta.comments.filter((c) => normalizeCommentStatus(c) === "open").length,
    [meta.comments],
  );
  const workingCommentCount = useMemo(
    () => meta.comments.filter((c) => normalizeCommentStatus(c) === "working").length,
    [meta.comments],
  );
  const activeAgentComments = openCommentCount + workingCommentCount;
  const openQuestionCount = useMemo(
    () => meta.openQuestions.filter((q) => q.status === "open").length,
    [meta.openQuestions],
  );
  const phaseStats = useMemo(() => {
    const list = meta.phases ?? [];
    const done = list.filter((p) => p.status === "done").length;
    return { done, total: list.length };
  }, [meta.phases]);

  // Comments indexed by docPath & anchorSlug
  const commentsByDocAndSlug = useMemo(() => {
    const map = new Map<string, SectionComment[]>();
    for (const c of meta.comments) {
      const key = `${c.docPath}::${c.anchorSlug}`;
      const list = map.get(key) ?? [];
      list.push(c);
      map.set(key, list);
    }
    return map;
  }, [meta.comments]);

  const openCommentsByDoc = useMemo(() => {
    const counts = new Map<string, { open: number; working: number }>();
    for (const c of meta.comments) {
      const st = normalizeCommentStatus(c);
      if (st === "resolved") continue;
      const cur = counts.get(c.docPath) ?? { open: 0, working: 0 };
      if (st === "working") cur.working++;
      else cur.open++;
      counts.set(c.docPath, cur);
    }
    return counts;
  }, [meta.comments]);

  // Scroll-spy IntersectionObserver for active doc headings
  useEffect(() => {
    if (viewMode === "edit") return;
    const container = readScrollRef.current;
    if (!container) return;

    const headingEls = Array.from(container.querySelectorAll<HTMLElement>("[data-spec-heading]"));
    if (headingEls.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const slug = visible[0].target.getAttribute("data-spec-heading");
          if (slug) setActiveSlug(slug);
        }
      },
      {
        root: container,
        rootMargin: "-10% 0px -70% 0px",
        threshold: 0,
      },
    );

    for (const el of headingEls) observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode, activeDocPath, parsedActive.headings]);

  // Register bridge exporter for "markdown" and "json"
  useEffect(() => {
    const b = window.__artiBridge;
    if (!b || typeof b.setExporter !== "function") return;
    b.setExporter((format: string) => {
      if (format === "markdown" || format === "md") {
        return buildCombinedMarkdown(metaRef.current, docsRef.current);
      }
      if (format === "json") {
        return JSON.stringify({ meta: metaRef.current, docs: docsRef.current }, null, 2);
      }
      return null;
    });
    return () => {
      b.setExporter?.(null);
    };
  }, []);

  // Mutation helpers
  const updateMeta = useCallback((updater: (prev: SpecMeta) => SpecMeta) => {
    setMeta((prev) => updater(prev));
    setDirtyMeta(true);
    setSaveState("idle");
  }, []);

  const updateDoc = useCallback((filePath: string, content: string) => {
    setDocs((prev) => ({ ...prev, [filePath]: content }));
    setDirtyDocs((prev) => {
      const next = new Set(prev);
      next.add(filePath);
      return next;
    });
    setSaveState("idle");
  }, []);

  const isDirty = dirtyMeta || dirtyDocs.size > 0;

  // Save handler: flushes ONLY changed files via bridge.saveFile, or localStorage fallback
  const flushSave = useCallback(async () => {
    const changedDocs = Array.from(dirtyDocsRef.current);
    const metaChanged = dirtyMetaRef.current;
    if (changedDocs.length === 0 && !metaChanged) return;

    if (canSave && bridge?.saveFile) {
      setSaveState("saving");
      try {
        let latestVersion = savedVersion;
        for (const docPath of changedDocs) {
          const content = docsRef.current[docPath] ?? "";
          const res = await bridge.saveFile(docPath, content, {
            changeSummary: `Updated ${docPath}`,
          });
          if (res && res.ok === false) {
            setSaveState("error");
            showToast(res.error ?? `Failed to save ${docPath}`);
            return;
          }
          if (typeof res?.versionNumber === "number") {
            latestVersion = res.versionNumber;
          }
        }
        if (metaChanged) {
          const serializedMeta = JSON.stringify(metaRef.current, null, 2);
          const res = await bridge.saveFile("spec.json", serializedMeta, {
            changeSummary: `Updated spec metadata (${metaRef.current.title})`,
          });
          if (res && res.ok === false) {
            setSaveState("error");
            showToast(res.error ?? "Failed to save spec.json");
            return;
          }
          if (typeof res?.versionNumber === "number") {
            latestVersion = res.versionNumber;
          }
        }
        if (typeof latestVersion === "number") {
          setSavedVersion(latestVersion);
        }
        setDirtyDocs(new Set());
        setDirtyMeta(false);
        setSaveState("saved");
      } catch (err) {
        setSaveState("error");
        showToast(err instanceof Error ? err.message : "Save failed");
      }
      return;
    }

    // Standalone localStorage fallback
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ meta: metaRef.current, docs: docsRef.current }),
      );
      setDirtyDocs(new Set());
      setDirtyMeta(false);
      setSaveState("saved");
    } catch {
      setSaveState("error");
      showToast("Could not write to localStorage");
    }
  }, [bridge, canSave, savedVersion, showToast, storageKey]);

  // Debounced 1200ms auto-save (or immediate local scratchpad persistence)
  useEffect(() => {
    if (!isDirty) return;
    if (canSave && !autoSave) return;
    const timer = window.setTimeout(() => {
      void flushSave();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isDirty, canSave, autoSave, flushSave]);

  // Cmd/Ctrl+S keyboard shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void flushSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flushSave]);

  // Fork handler
  const handleFork = useCallback(async () => {
    if (!canFork || !bridge) return;
    if (typeof bridge.fork === "function") {
      const files: Record<string, string> = {
        "spec.json": JSON.stringify(metaRef.current, null, 2),
        ...docsRef.current,
      };
      const res = await bridge.fork({
        files,
        changeSummary: `Forked ${metaRef.current.title}`,
      });
      if (res && res.ok === false) {
        showToast(res.error ?? "Fork failed");
      } else {
        showToast("Forked spec artifact");
      }
    } else if (typeof bridge.requestFork === "function") {
      bridge.requestFork();
    }
  }, [bridge, canFork, showToast]);

  // Jump to heading or panel
  const scrollToElement = useCallback((id: string) => {
    window.requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  }, []);

  const jumpToComment = useCallback(
    (comment: SectionComment) => {
      if (comment.docPath !== activeDocPath) {
        setActiveDocPath(comment.docPath);
      }
      if (viewMode === "edit") {
        setViewMode("read");
      }
      setExpandedInlineThreads((prev) => {
        const next = new Set(prev);
        next.add(comment.anchorSlug);
        return next;
      });
      window.setTimeout(() => {
        scrollToElement(`heading-${comment.anchorSlug}`);
      }, 60);
    },
    [activeDocPath, viewMode, scrollToElement],
  );

  // Comment CRUD
  const handleCreateComment = useCallback(
    (anchorSlug: string, headingText: string) => {
      const body = newCommentBody.trim();
      if (!body) return;
      const nextComment: SectionComment = {
        id: `c-${Date.now().toString(36)}`,
        docPath: activeDocPath,
        anchorSlug,
        headingText,
        author: "human",
        body,
        status: "open",
        resolved: false,
        createdAt: new Date().toISOString(),
        replies: [],
      };
      updateMeta((prev) => ({
        ...prev,
        comments: [...prev.comments, nextComment],
      }));
      setNewCommentBody("");
      setComposingSlug(null);
      setExpandedInlineThreads((prev) => {
        const next = new Set(prev);
        next.add(anchorSlug);
        return next;
      });
      showToast("Added comment");
    },
    [activeDocPath, newCommentBody, showToast, updateMeta],
  );

  const handleSetCommentStatus = useCallback(
    (commentId: string, status: CommentStatus) => {
      updateMeta((prev) => ({
        ...prev,
        comments: prev.comments.map((c) =>
          c.id === commentId ? { ...c, status, resolved: status === "resolved" } : c,
        ),
      }));
    },
    [updateMeta],
  );

  const handleAddReply = useCallback(
    (commentId: string) => {
      const text = (replyDrafts[commentId] ?? "").trim();
      if (!text) return;
      updateMeta((prev) => ({
        ...prev,
        comments: prev.comments.map((c) =>
          c.id === commentId
            ? {
                ...c,
                replies: [
                  ...(c.replies ?? []),
                  { author: "human", text, at: new Date().toISOString() },
                ],
              }
            : c,
        ),
      }));
      setReplyDrafts((prev) => ({ ...prev, [commentId]: "" }));
    },
    [replyDrafts, updateMeta],
  );

  // Decision CRUD
  const handleAddDecision = useCallback(() => {
    const decision = newDecTitle.trim();
    const rationale = newDecRationale.trim();
    if (!decision) return;
    const nextNum = meta.decisions.length + 1;
    const entry: SpecDecision = {
      id: `ADR-${String(nextNum).padStart(3, "0")}`,
      date: new Date().toISOString().slice(0, 10),
      decision,
      rationale: rationale || "Recorded in Living Spec.",
      status: "Proposed",
      owner: newDecOwner.trim() || meta.owner,
    };
    updateMeta((prev) => ({
      ...prev,
      decisions: [...prev.decisions, entry],
    }));
    setNewDecTitle("");
    setNewDecRationale("");
    setNewDecOwner("");
    setAddingDecision(false);
    showToast(`Added ${entry.id}`);
  }, [
    meta.decisions.length,
    meta.owner,
    newDecOwner,
    newDecRationale,
    newDecTitle,
    showToast,
    updateMeta,
  ]);

  const handleCycleDecisionStatus = useCallback(
    (id: string) => {
      const order: Array<SpecDecision["status"]> = ["Proposed", "Accepted", "Superseded"];
      updateMeta((prev) => ({
        ...prev,
        decisions: prev.decisions.map((d) => {
          if (d.id !== id || d.locked) return d;
          const next = order[(order.indexOf(d.status) + 1) % order.length];
          return { ...d, status: next };
        }),
      }));
    },
    [updateMeta],
  );

  // Open Questions CRUD
  const handleAddQuestion = useCallback(() => {
    const question = newQText.trim();
    if (!question) return;
    const entry: SpecOpenQuestion = {
      id: `Q-${meta.openQuestions.length + 1}`,
      question,
      owner: newQOwner.trim() || undefined,
      blocking: newQBlocking,
      status: "open",
    };
    updateMeta((prev) => ({
      ...prev,
      openQuestions: [...prev.openQuestions, entry],
    }));
    setNewQText("");
    setNewQOwner("");
    setNewQBlocking(false);
    setAddingQuestion(false);
    showToast(`Added ${entry.id}`);
  }, [meta.openQuestions.length, newQBlocking, newQOwner, newQText, showToast, updateMeta]);

  const handleResolveQuestion = useCallback(
    (id: string) => {
      const resolution = resolutionDraft.trim();
      updateMeta((prev) => ({
        ...prev,
        openQuestions: prev.openQuestions.map((q) =>
          q.id === id
            ? {
                ...q,
                status: "resolved",
                resolution: resolution || "Resolved",
              }
            : q,
        ),
      }));
      setResolvingQId(null);
      setResolutionDraft("");
    },
    [resolutionDraft, updateMeta],
  );

  const handleReopenQuestion = useCallback(
    (id: string) => {
      updateMeta((prev) => ({
        ...prev,
        openQuestions: prev.openQuestions.map((q) => (q.id === id ? { ...q, status: "open" } : q)),
      }));
    },
    [updateMeta],
  );

  // Phases CRUD
  const handleAddPhase = useCallback(() => {
    const title = newPhaseTitle.trim();
    if (!title) return;
    const existing = meta.phases ?? [];
    const entry: SpecPhase = {
      id: `P${existing.length + 1}`,
      title,
      status: "not-started",
      ticket: newPhaseTicket.trim() || undefined,
      owner: newPhaseOwner.trim() || undefined,
    };
    updateMeta((prev) => ({
      ...prev,
      phases: [...(prev.phases ?? []), entry],
    }));
    setNewPhaseTitle("");
    setNewPhaseTicket("");
    setNewPhaseOwner("");
    setAddingPhase(false);
    showToast(`Added phase ${entry.id}`);
  }, [meta.phases, newPhaseOwner, newPhaseTicket, newPhaseTitle, showToast, updateMeta]);

  const handleCyclePhaseStatus = useCallback(
    (id: string) => {
      const today = new Date().toISOString().slice(0, 10);
      updateMeta((prev) => ({
        ...prev,
        phases: (prev.phases ?? []).map((p) => {
          if (p.id !== id) return p;
          const nextStatus =
            PHASE_STATUS_CYCLE[
              (PHASE_STATUS_CYCLE.indexOf(p.status) + 1) % PHASE_STATUS_CYCLE.length
            ];
          const nextCompletedAt = nextStatus === "done" ? p.completedAt || today : undefined;
          return {
            ...p,
            status: nextStatus,
            completedAt: nextCompletedAt,
          };
        }),
      }));
    },
    [updateMeta],
  );

  const handleStartEditPhase = useCallback((phase: SpecPhase) => {
    setEditingPhaseId((prev) => (prev === phase.id ? null : phase.id));
    setEditPhasePrUrl(phase.prUrl ?? "");
    setEditPhaseTicket(phase.ticket ?? "");
    setEditPhaseSummary(phase.summary ?? "");
  }, []);

  const handleSaveEditPhase = useCallback(
    (id: string) => {
      const prUrl = editPhasePrUrl.trim() || undefined;
      const ticket = editPhaseTicket.trim() || undefined;
      const summary = editPhaseSummary.trim() || undefined;
      updateMeta((prev) => ({
        ...prev,
        phases: (prev.phases ?? []).map((p) =>
          p.id === id ? { ...p, prUrl, ticket, summary } : p,
        ),
      }));
      setEditingPhaseId(null);
      showToast(`Updated phase ${id}`);
    },
    [editPhasePrUrl, editPhaseSummary, editPhaseTicket, showToast, updateMeta],
  );

  // Editor toolbar formatting helper
  const insertFormatting = useCallback(
    (snippet: string, wrapSelected?: [string, string]) => {
      const el = editorRef.current;
      if (!el) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const val = activeMarkdown;
      let nextVal: string;
      let nextCursor: number;

      if (wrapSelected) {
        const selected = val.slice(start, end) || "text";
        nextVal = `${val.slice(0, start)}${wrapSelected[0]}${selected}${wrapSelected[1]}${val.slice(end)}`;
        nextCursor = start + wrapSelected[0].length + selected.length + wrapSelected[1].length;
      } else {
        const prefix = start > 0 && val[start - 1] !== "\n" ? "\n" : "";
        nextVal = `${val.slice(0, start)}${prefix}${snippet}${val.slice(end)}`;
        nextCursor = start + prefix.length + snippet.length;
      }

      updateDoc(activeDocPath, nextVal);
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
    },
    [activeDocPath, activeMarkdown, updateDoc],
  );

  // Copy Agent Prompt
  const handleCopyAgentPrompt = useCallback(() => {
    const prompt = buildAgentPrompt(metaRef.current);
    navigator.clipboard?.writeText(prompt).catch(() => {});
    showToast("Copied @agent prompt to clipboard");
  }, [showToast]);

  // Filtered comments for right drawer
  const filteredComments = useMemo(() => {
    return meta.comments.filter((c) => {
      if (commentFilter === "all") return true;
      return normalizeCommentStatus(c) === commentFilter;
    });
  }, [meta.comments, commentFilter]);

  // Save status display
  const saveStatusLabel = useMemo(() => {
    if (saveState === "saving") return "Saving…";
    if (saveState === "error") return "Save error";
    if (!canSave) return isDirty ? "Local draft" : "Local scratchpad";
    if (isDirty) return "Unsaved";
    if (typeof savedVersion === "number") return `Saved v${savedVersion}`;
    return "Saved";
  }, [canSave, isDirty, saveState, savedVersion]);

  const statusBadgeClass = (status: SpecStatus): string => {
    switch (status) {
      case "Approved":
        return isDark
          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
          : "bg-emerald-50 text-emerald-800 border-emerald-200";
      case "In Review":
        return isDark
          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
          : "bg-amber-50 text-amber-800 border-amber-200";
      case "Shipped":
        return isDark
          ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
          : "bg-sky-50 text-sky-800 border-sky-200";
      default:
        return isDark
          ? "bg-[#171717] text-[#A3A3A3] border-[#262626]"
          : "bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]";
    }
  };

  const phaseStatusBadgeClass = (status: PhaseStatus): string => {
    switch (status) {
      case "in-progress":
        return isDark
          ? "border-sky-500/30 bg-sky-500/15 text-sky-300"
          : "border-sky-200 bg-sky-50 text-sky-800";
      case "in-review":
        return isDark
          ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
          : "border-amber-200 bg-amber-50 text-amber-800";
      case "done":
        return isDark
          ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
          : "border-emerald-200 bg-emerald-50 text-emerald-800";
      case "blocked":
        return isDark
          ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
          : "border-rose-200 bg-rose-50 text-rose-800";
      default:
        return isDark
          ? "border-zinc-500/30 bg-zinc-500/15 text-zinc-300"
          : "border-zinc-200 bg-zinc-100 text-zinc-700";
    }
  };

  // Surface tokens
  const surfaceBg = isDark ? "bg-[#000000] text-[#E5E5E5]" : "bg-[#FFFFFF] text-[#18181B]";
  const chromeBg = isDark ? "bg-[#0A0A0A] border-[#262626]" : "bg-[#FAFAFA] border-[#E5E5E5]";
  const cardBg = isDark ? "bg-[#111111] border-[#262626]" : "bg-[#FAFAFA] border-[#E5E5E5]";
  const mutedText = isDark ? "text-[#A3A3A3]" : "text-[#71717A]";
  const subtleBtn = isDark
    ? "text-[#A3A3A3] hover:text-white hover:bg-[#171717]"
    : "text-[#52525B] hover:text-black hover:bg-[#F4F4F5]";

  // ============================================================================
  // Render Markdown Blocks
  // ============================================================================

  const renderPreview = () => {
    return (
      <div className="mx-auto w-full max-w-[780px] px-6 py-8 sm:px-10">
        {/* Metadata Strip */}
        <div className={`mb-8 rounded-xl border p-4 ${cardBg}`}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-1.5">
              <span className={mutedText}>Owner</span>
              <span className={isDark ? "font-medium text-white" : "font-medium text-black"}>
                {meta.owner}
              </span>
            </div>
            {meta.targetRelease && (
              <div className="flex items-center gap-1.5">
                <span className={mutedText}>Target</span>
                <span className="font-mono text-[11px]">{meta.targetRelease}</span>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <span className={mutedText}>File</span>
              <span className="font-mono text-[11px]">{activeDocPath}</span>
            </div>
          </div>

          {/* Reviewers with interactive approval toggle */}
          {meta.reviewers && meta.reviewers.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-current/10 pt-3">
              <span className={`mr-1 text-[11px] ${mutedText}`}>Reviewers:</span>
              {meta.reviewers.map((rev) => (
                <button
                  key={rev.name}
                  type="button"
                  onClick={() =>
                    updateMeta((prev) => ({
                      ...prev,
                      reviewers: (prev.reviewers ?? []).map((r) =>
                        r.name === rev.name ? { ...r, approved: !r.approved } : r,
                      ),
                    }))
                  }
                  title="Click to toggle approval"
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                    rev.approved
                      ? isDark
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-emerald-300 bg-emerald-50 text-emerald-800"
                      : isDark
                        ? "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3] hover:text-white"
                        : "border-[#E5E5E5] bg-white text-[#52525B] hover:text-black"
                  }`}
                >
                  {rev.approved ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-40" />
                  )}
                  {rev.name}
                </button>
              ))}
            </div>
          )}

          {/* Linked artifacts / folders */}
          {meta.linkedArtifacts && meta.linkedArtifacts.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-current/10 pt-2.5">
              <span className={`mr-1 text-[11px] ${mutedText}`}>Linked:</span>
              {meta.linkedArtifacts.map((link) => {
                const safe = isSafeHref(link.href);
                const icon =
                  link.kind === "diagram" ? (
                    <Layers className="h-3 w-3" />
                  ) : link.kind === "pr" ? (
                    <GitPullRequest className="h-3 w-3" />
                  ) : link.kind === "folder" ? (
                    <FolderKanban className="h-3 w-3" />
                  ) : (
                    <ExternalLink className="h-3 w-3" />
                  );
                return safe ? (
                  <a
                    key={`${link.label}-${link.href}`}
                    href={link.href}
                    target={link.href.startsWith("#") ? undefined : "_blank"}
                    rel={link.href.startsWith("#") ? undefined : "noopener noreferrer"}
                    className={
                      isDark
                        ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white transition-colors"
                        : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2 py-0.5 text-[11px] text-[#27272A] hover:border-[#A1A1AA] hover:text-black transition-colors"
                    }
                  >
                    {icon}
                    <span>{link.label}</span>
                  </a>
                ) : (
                  <span
                    key={link.label}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] ${mutedText}`}
                  >
                    {icon}
                    <span>{link.label}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Rendered Markdown Document */}
        <article className="space-y-4">
          {parsedActive.blocks.map((block) => {
            if (block.type === "heading") {
              const sectionComments =
                commentsByDocAndSlug.get(`${activeDocPath}::${block.slug}`) ?? [];
              const hasWorking = sectionComments.some(
                (c) => normalizeCommentStatus(c) === "working",
              );
              const openCount = sectionComments.filter(
                (c) => normalizeCommentStatus(c) !== "resolved",
              ).length;
              const isExpanded = expandedInlineThreads.has(block.slug);
              const canComment = block.level === 2 || block.level === 3;

              const headingClasses: Record<1 | 2 | 3 | 4, string> = {
                1: `text-2xl sm:text-3xl font-semibold tracking-tight pb-2 border-b ${
                  isDark ? "text-white border-[#262626]" : "text-black border-[#E5E5E5]"
                }`,
                2: `text-xl font-semibold tracking-tight pt-6 pb-1.5 border-b ${
                  isDark ? "text-white border-[#1F1F1F]" : "text-black border-[#F0F0F0]"
                }`,
                3: `text-base font-semibold tracking-tight pt-4 ${
                  isDark ? "text-[#F5F5F5]" : "text-[#18181B]"
                }`,
                4: `text-sm font-semibold uppercase tracking-wider pt-3 ${mutedText}`,
              };

              const HeadingTag = `h${block.level}` as "h1" | "h2" | "h3" | "h4";

              return (
                <div
                  key={`h-${block.lineIndex}-${block.slug}`}
                  id={`heading-${block.slug}`}
                  data-spec-heading={block.slug}
                  className="scroll-mt-16"
                >
                  <div className="group flex items-baseline justify-between gap-2">
                    <HeadingTag className={`flex-1 ${headingClasses[block.level]}`}>
                      <span>{renderInline(block.text, isDark, `h-${block.lineIndex}`)}</span>
                    </HeadingTag>

                    {canComment && (
                      <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <a
                          href={`#heading-${block.slug}`}
                          onClick={(e) => {
                            e.preventDefault();
                            scrollToElement(`heading-${block.slug}`);
                          }}
                          title="Link to section"
                          className={`rounded p-1 ${subtleBtn}`}
                        >
                          <Hash className="h-3.5 w-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setComposingSlug(block.slug);
                            setComposingHeading(block.text);
                          }}
                          className={
                            isDark
                              ? "inline-flex items-center gap-1 rounded border border-[#262626] bg-[#111111] px-2 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                              : "inline-flex items-center gap-1 rounded border border-[#E5E5E5] bg-white px-2 py-0.5 text-[11px] text-[#52525B] hover:border-[#A1A1AA] hover:text-black"
                          }
                        >
                          <MessageSquarePlus className="h-3 w-3" />
                          <span>Comment</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Existing section comments pill & collapsible thread */}
                  {sectionComments.length > 0 && (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInlineThreads((prev) => {
                            const next = new Set(prev);
                            if (next.has(block.slug)) next.delete(block.slug);
                            else next.add(block.slug);
                            return next;
                          })
                        }
                        className={
                          isDark
                            ? "inline-flex items-center gap-1.5 rounded-full border border-[#262626] bg-[#111111] px-2.5 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#404040]"
                            : "inline-flex items-center gap-1.5 rounded-full border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-0.5 text-[11px] text-[#3F3F46] hover:border-[#D4D4D8]"
                        }
                      >
                        {hasWorking ? (
                          <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                        ) : (
                          <MessageSquare className="h-3 w-3 text-amber-400" />
                        )}
                        <span>
                          {sectionComments.length}{" "}
                          {sectionComments.length === 1 ? "comment" : "comments"}
                          {openCount > 0 ? ` (${openCount} open)` : " (resolved)"}
                        </span>
                        {isExpanded ? (
                          <ChevronDown className="h-3 w-3 opacity-60" />
                        ) : (
                          <ChevronRight className="h-3 w-3 opacity-60" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className={`mt-2 space-y-2 rounded-lg border p-3 ${cardBg}`}>
                          {sectionComments.map((c) => {
                            const st = normalizeCommentStatus(c);
                            return (
                              <div
                                key={c.id}
                                className={
                                  isDark
                                    ? "rounded-md border border-[#262626] bg-[#0A0A0A] p-2.5 text-xs"
                                    : "rounded-md border border-[#E5E5E5] bg-white p-2.5 text-xs"
                                }
                              >
                                <div className="mb-1 flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-[10px] uppercase opacity-60">
                                      {c.author}
                                    </span>
                                    <span className={`text-[10px] ${mutedText}`}>
                                      {formatShortDate(c.createdAt)}
                                    </span>
                                    {st === "working" && (
                                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                        working
                                      </span>
                                    )}
                                    {st === "resolved" && (
                                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                        resolved
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSetCommentStatus(
                                        c.id,
                                        st === "resolved" ? "open" : "resolved",
                                      )
                                    }
                                    className={`text-[11px] underline-offset-2 hover:underline ${mutedText}`}
                                  >
                                    {st === "resolved" ? "Reopen" : "Resolve"}
                                  </button>
                                </div>
                                <p className="leading-relaxed">
                                  {renderInline(c.body, isDark, `ic-${c.id}`)}
                                </p>

                                {c.replies && c.replies.length > 0 && (
                                  <div className="mt-2 space-y-1.5 border-l-2 border-current/15 pl-2.5">
                                    {c.replies.map((rep, rIdx) => (
                                      <div key={`${c.id}-r-${rIdx}`} className="text-[11px]">
                                        <span className="font-mono uppercase opacity-60">
                                          {rep.author}:{" "}
                                        </span>
                                        <span>
                                          {renderInline(rep.text, isDark, `ir-${c.id}-${rIdx}`)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                <div className="mt-2 flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={replyDrafts[c.id] ?? ""}
                                    onChange={(e) =>
                                      setReplyDrafts((prev) => ({
                                        ...prev,
                                        [c.id]: e.target.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleAddReply(c.id);
                                      }
                                    }}
                                    placeholder="Quick reply… (mention @agent)"
                                    className={
                                      isDark
                                        ? "flex-1 rounded border border-[#262626] bg-[#111111] px-2 py-1 text-[11px] text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                        : "flex-1 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-1 text-[11px] text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                                    }
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleAddReply(c.id)}
                                    aria-label="Send reply"
                                    className={
                                      isDark
                                        ? "rounded bg-white px-2 py-1 text-[11px] font-medium text-black hover:bg-[#E5E5E5]"
                                        : "rounded bg-black px-2 py-1 text-[11px] font-medium text-white hover:bg-[#27272A]"
                                    }
                                  >
                                    <Send className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline new comment composer */}
                  {composingSlug === block.slug && (
                    <div className={`mt-2 rounded-lg border p-3 ${cardBg}`}>
                      <div className="mb-1.5 flex items-center justify-between text-[11px]">
                        <span className={mutedText}>
                          New comment on{" "}
                          <strong className={isDark ? "text-white" : "text-black"}>
                            {composingHeading}
                          </strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setComposingSlug(null)}
                          aria-label="Close composer"
                          className={subtleBtn}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={newCommentBody}
                        onChange={(e) => setNewCommentBody(e.target.value)}
                        placeholder="Leave feedback or @agent instruction for this section…"
                        className={
                          isDark
                            ? "w-full rounded border border-[#262626] bg-[#0A0A0A] p-2 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                            : "w-full rounded border border-[#E5E5E5] bg-white p-2 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                        }
                      />
                      <div className="mt-2 flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setComposingSlug(null)}
                          className={`rounded px-2.5 py-1 text-xs ${subtleBtn}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCreateComment(block.slug, block.text)}
                          className={
                            isDark
                              ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                              : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272A]"
                          }
                        >
                          Post Comment
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            if (block.type === "paragraph") {
              return (
                <p
                  key={`p-${block.lineIndex}`}
                  className="text-[15px] leading-[1.7] tracking-[-0.005em]"
                >
                  {renderInline(block.text, isDark, `p-${block.lineIndex}`)}
                </p>
              );
            }

            if (block.type === "code") {
              return (
                <CodeBlockView
                  key={`code-${block.lineIndex}`}
                  lang={block.lang}
                  code={block.code}
                  isDark={isDark}
                />
              );
            }

            if (block.type === "callout") {
              return (
                <CalloutView
                  key={`callout-${block.lineIndex}`}
                  kind={block.kind}
                  lines={block.lines}
                  isDark={isDark}
                />
              );
            }

            if (block.type === "blockquote") {
              return (
                <blockquote
                  key={`bq-${block.lineIndex}`}
                  className={
                    isDark
                      ? "my-4 border-l-2 border-[#404040] pl-4 text-sm italic text-[#A3A3A3]"
                      : "my-4 border-l-2 border-[#D4D4D8] pl-4 text-sm italic text-[#52525B]"
                  }
                >
                  {block.lines.map((l, idx) => (
                    <p key={`bql-${block.lineIndex}-${idx}`}>
                      {renderInline(l, isDark, `bq-${block.lineIndex}-${idx}`)}
                    </p>
                  ))}
                </blockquote>
              );
            }

            if (block.type === "hr") {
              return (
                <hr
                  key={`hr-${block.lineIndex}`}
                  className={isDark ? "my-6 border-[#262626]" : "my-6 border-[#E5E5E5]"}
                />
              );
            }

            if (block.type === "table") {
              return (
                <div
                  key={`tbl-${block.lineIndex}`}
                  className={
                    isDark
                      ? "my-4 overflow-x-auto rounded-lg border border-[#262626]"
                      : "my-4 overflow-x-auto rounded-lg border border-[#E5E5E5]"
                  }
                >
                  <table className="w-full border-collapse text-left text-sm">
                    <thead className={isDark ? "bg-[#111111]" : "bg-[#FAFAFA]"}>
                      <tr>
                        {block.headers.map((h, hIdx) => (
                          <th
                            key={`th-${block.lineIndex}-${hIdx}`}
                            style={{ textAlign: block.alignments[hIdx] ?? "left" }}
                            className={
                              isDark
                                ? "border-b border-[#262626] px-3 py-2 text-xs font-semibold text-white"
                                : "border-b border-[#E5E5E5] px-3 py-2 text-xs font-semibold text-black"
                            }
                          >
                            {renderInline(h, isDark, `th-${block.lineIndex}-${hIdx}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, rIdx) => (
                        <tr
                          key={`tr-${block.lineIndex}-${rIdx}`}
                          className={
                            isDark
                              ? "border-b border-[#1F1F1F] last:border-b-0"
                              : "border-b border-[#F4F4F5] last:border-b-0"
                          }
                        >
                          {row.map((cell, cIdx) => (
                            <td
                              key={`td-${block.lineIndex}-${rIdx}-${cIdx}`}
                              style={{ textAlign: block.alignments[cIdx] ?? "left" }}
                              className="px-3 py-2 text-[13px] leading-snug"
                            >
                              {renderInline(cell, isDark, `td-${block.lineIndex}-${rIdx}-${cIdx}`)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }

            if (block.type === "list") {
              const ListTag = block.ordered ? "ol" : "ul";
              return (
                <ListTag
                  key={`list-${block.lineIndex}`}
                  className={
                    block.ordered
                      ? "my-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-relaxed"
                      : "my-3 space-y-1.5 text-[15px] leading-relaxed"
                  }
                >
                  {block.items.map((item) => {
                    if (item.task) {
                      const checked = item.task.checked;
                      return (
                        <li
                          key={`li-${item.lineIndex}`}
                          className="flex list-none items-start gap-2.5"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const updated = toggleTaskLine(activeMarkdown, item.lineIndex);
                              updateDoc(activeDocPath, updated);
                            }}
                            className="mt-1 h-4 w-4 cursor-pointer rounded accent-emerald-500"
                          />
                          <span className={checked ? "line-through opacity-55" : ""}>
                            {renderInline(item.text, isDark, `task-${item.lineIndex}`)}
                          </span>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={`li-${item.lineIndex}`}
                        className={block.ordered ? "" : "ml-5 list-disc"}
                      >
                        {renderInline(item.text, isDark, `li-${item.lineIndex}`)}
                      </li>
                    );
                  })}
                </ListTag>
              );
            }

            return null;
          })}
        </article>

        {/* Collapsible Phases & Completion Panel */}
        {meta.phases !== undefined || addingPhase ? (
          <section id="spec-phases" className="mt-12 scroll-mt-16">
            <div className={`rounded-xl border ${cardBg}`}>
              <div className="flex items-center justify-between gap-2 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setPhasesExpanded((v) => !v)}
                  className="flex min-w-0 items-center gap-2 text-sm font-semibold"
                >
                  {phasesExpanded ? (
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 opacity-60" />
                  )}
                  <CheckSquare className="h-4 w-4 shrink-0 opacity-75" />
                  <span className="truncate">Phases & Completion</span>
                  <span className={`font-mono text-xs ${mutedText}`}>
                    ({phaseStats.done} / {phaseStats.total})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPhasesExpanded(true);
                    setAddingPhase((v) => !v);
                  }}
                  className={
                    isDark
                      ? "inline-flex shrink-0 items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-xs text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                      : "inline-flex shrink-0 items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs text-[#3F3F46] hover:border-[#A1A1AA] hover:text-black"
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Phase</span>
                </button>
              </div>

              {/* Thin emerald progress bar */}
              <div className="px-4 pb-2.5">
                <div
                  className={
                    isDark
                      ? "h-1.5 w-full overflow-hidden rounded-full bg-[#1F1F1F]"
                      : "h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]"
                  }
                >
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{
                      width: `${phaseStats.total > 0 ? Math.round((phaseStats.done / phaseStats.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>

              {phasesExpanded && (
                <div className="border-t border-current/10 px-4 py-3">
                  {addingPhase && (
                    <div
                      className={
                        isDark
                          ? "mb-4 space-y-2 rounded-lg border border-[#262626] bg-[#0A0A0A] p-3"
                          : "mb-4 space-y-2 rounded-lg border border-[#E5E5E5] bg-white p-3"
                      }
                    >
                      <input
                        type="text"
                        value={newPhaseTitle}
                        onChange={(e) => setNewPhaseTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddPhase();
                          }
                        }}
                        placeholder="Phase title (e.g., Phase 1: Schema & API foundation)"
                        className={
                          isDark
                            ? "w-full rounded border border-[#262626] bg-[#111111] px-2.5 py-1.5 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                            : "w-full rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                        }
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={newPhaseTicket}
                            onChange={(e) => setNewPhaseTicket(e.target.value)}
                            placeholder="Ticket (optional, e.g., ENG-412)"
                            className={
                              isDark
                                ? "w-44 rounded border border-[#262626] bg-[#111111] px-2.5 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                : "w-44 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                            }
                          />
                          <input
                            type="text"
                            value={newPhaseOwner}
                            onChange={(e) => setNewPhaseOwner(e.target.value)}
                            placeholder="Owner (optional)"
                            className={
                              isDark
                                ? "w-36 rounded border border-[#262626] bg-[#111111] px-2.5 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                : "w-36 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                            }
                          />
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setAddingPhase(false)}
                            className={`rounded px-2.5 py-1 text-xs ${subtleBtn}`}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleAddPhase}
                            className={
                              isDark
                                ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                                : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272A]"
                            }
                          >
                            Save Phase
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {(meta.phases ?? []).length === 0 ? (
                    <p className={`py-2 text-xs ${mutedText}`}>
                      No phases tracked yet. Click &ldquo;Add Phase&rdquo; to track milestones and
                      PRs.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {(meta.phases ?? []).map((phase) => {
                        const isEditing = editingPhaseId === phase.id;
                        const safePrUrl =
                          phase.prUrl && isSafeHref(phase.prUrl) ? phase.prUrl.trim() : null;
                        return (
                          <div
                            key={phase.id}
                            className={
                              isDark
                                ? "rounded-lg border border-[#262626] bg-[#0A0A0A] p-3 text-xs"
                                : "rounded-lg border border-[#E5E5E5] bg-white p-3 text-xs"
                            }
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCyclePhaseStatus(phase.id)}
                                    title="Click to cycle phase status"
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${phaseStatusBadgeClass(phase.status)}`}
                                  >
                                    {PHASE_STATUS_LABELS[phase.status]}
                                  </button>
                                  <span
                                    className={
                                      isDark
                                        ? "rounded border border-[#262626] bg-[#171717] px-1.5 py-0.5 font-mono text-[10px] text-[#D4D4D4]"
                                        : "rounded border border-[#E5E5E5] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[10px] text-[#3F3F46]"
                                    }
                                  >
                                    {phase.id}
                                  </span>
                                  <span
                                    className={
                                      phase.status === "done"
                                        ? "font-medium opacity-75"
                                        : isDark
                                          ? "font-medium text-white"
                                          : "font-medium text-black"
                                    }
                                  >
                                    {phase.title}
                                  </span>
                                  {phase.ticket && (
                                    <span
                                      className={
                                        isDark
                                          ? "rounded border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[10px] text-[#A3A3A3]"
                                          : "rounded border border-[#E5E5E5] bg-[#FAFAFA] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]"
                                      }
                                    >
                                      {phase.ticket}
                                    </span>
                                  )}
                                  {phase.owner && (
                                    <span className={`text-[11px] ${mutedText}`}>
                                      @{phase.owner.replace(/^@/, "")}
                                    </span>
                                  )}
                                  {phase.completedAt && (
                                    <span className={`font-mono text-[10px] ${mutedText}`}>
                                      {phase.completedAt}
                                    </span>
                                  )}
                                </div>

                                {(safePrUrl || (phase.links && phase.links.length > 0)) && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {safePrUrl && (
                                      <a
                                        href={safePrUrl}
                                        target={safePrUrl.startsWith("/") ? undefined : "_blank"}
                                        rel={
                                          safePrUrl.startsWith("/")
                                            ? undefined
                                            : "noopener noreferrer"
                                        }
                                        className={
                                          isDark
                                            ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white transition-colors"
                                            : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-0.5 text-[11px] text-[#27272A] hover:border-[#A1A1AA] hover:text-black transition-colors"
                                        }
                                      >
                                        <GitPullRequest className="h-3 w-3" />
                                        <span>PR ↗</span>
                                      </a>
                                    )}
                                    {phase.links?.map((link) => {
                                      if (!isSafeHref(link.href)) return null;
                                      const href = link.href.trim();
                                      const external =
                                        href.startsWith("http://") || href.startsWith("https://");
                                      return (
                                        <a
                                          key={`${phase.id}-${link.label}-${href}`}
                                          href={href}
                                          target={external ? "_blank" : undefined}
                                          rel={external ? "noopener noreferrer" : undefined}
                                          className={
                                            isDark
                                              ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-0.5 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white transition-colors"
                                              : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-0.5 text-[11px] text-[#27272A] hover:border-[#A1A1AA] hover:text-black transition-colors"
                                          }
                                        >
                                          <ExternalLink className="h-3 w-3" />
                                          <span>{link.label} ↗</span>
                                        </a>
                                      );
                                    })}
                                  </div>
                                )}

                                {phase.summary && (
                                  <p className={`leading-relaxed ${mutedText}`}>{phase.summary}</p>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleStartEditPhase(phase)}
                                className={
                                  isDark
                                    ? "shrink-0 rounded border border-[#262626] px-2 py-1 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                                    : "shrink-0 rounded border border-[#E5E5E5] px-2 py-1 text-[11px] text-[#52525B] hover:border-[#A1A1AA] hover:text-black"
                                }
                              >
                                {isEditing ? "Close" : phase.prUrl ? "Edit" : "Link PR"}
                              </button>
                            </div>

                            {isEditing && (
                              <div className="mt-2.5 space-y-2 border-t border-current/10 pt-2.5">
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <input
                                    type="text"
                                    value={editPhasePrUrl}
                                    onChange={(e) => setEditPhasePrUrl(e.target.value)}
                                    placeholder="PR URL (https://github.com/…)"
                                    className={
                                      isDark
                                        ? "rounded border border-[#262626] bg-[#111111] px-2 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                        : "rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                                    }
                                  />
                                  <input
                                    type="text"
                                    value={editPhaseTicket}
                                    onChange={(e) => setEditPhaseTicket(e.target.value)}
                                    placeholder="Ticket ID (e.g., ENG-412)"
                                    className={
                                      isDark
                                        ? "rounded border border-[#262626] bg-[#111111] px-2 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                        : "rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                                    }
                                  />
                                </div>
                                <input
                                  type="text"
                                  value={editPhaseSummary}
                                  onChange={(e) => setEditPhaseSummary(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleSaveEditPhase(phase.id);
                                    }
                                  }}
                                  placeholder="Completion summary or notes…"
                                  className={
                                    isDark
                                      ? "w-full rounded border border-[#262626] bg-[#111111] px-2 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                                      : "w-full rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                                  }
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingPhaseId(null)}
                                    className={`rounded px-2 py-1 text-xs ${subtleBtn}`}
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveEditPhase(phase.id)}
                                    className={
                                      isDark
                                        ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                                        : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272A]"
                                    }
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        ) : (
          <div id="spec-phases" className="mt-10 flex justify-end scroll-mt-16">
            <button
              type="button"
              onClick={() => {
                setPhasesExpanded(true);
                setAddingPhase(true);
              }}
              className={
                isDark
                  ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-xs text-[#A3A3A3] hover:border-[#525252] hover:text-white"
                  : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs text-[#52525B] hover:border-[#A1A1AA] hover:text-black"
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Phase</span>
            </button>
          </div>
        )}

        {/* Collapsible Decision Log (ADR Table) */}
        <section
          id="panel-decisions"
          className={`${meta.phases !== undefined || addingPhase ? "mt-6" : "mt-3"} scroll-mt-16`}
        >
          <div className={`rounded-xl border ${cardBg}`}>
            <div className="flex items-center justify-between px-4 py-3">
              <button
                type="button"
                onClick={() => setDecisionsExpanded((v) => !v)}
                className="flex items-center gap-2 text-sm font-semibold"
              >
                {decisionsExpanded ? (
                  <ChevronDown className="h-4 w-4 opacity-60" />
                ) : (
                  <ChevronRight className="h-4 w-4 opacity-60" />
                )}
                <Scale className="h-4 w-4 opacity-75" />
                <span>Decision Log (ADR)</span>
                <span className={`font-mono text-xs ${mutedText}`}>({meta.decisions.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDecisionsExpanded(true);
                  setAddingDecision((v) => !v);
                }}
                className={
                  isDark
                    ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-xs text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                    : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs text-[#3F3F46] hover:border-[#A1A1AA] hover:text-black"
                }
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Decision</span>
              </button>
            </div>

            {decisionsExpanded && (
              <div className="border-t border-current/10 px-4 py-3">
                {addingDecision && (
                  <div
                    className={
                      isDark
                        ? "mb-4 space-y-2 rounded-lg border border-[#262626] bg-[#0A0A0A] p-3"
                        : "mb-4 space-y-2 rounded-lg border border-[#E5E5E5] bg-white p-3"
                    }
                  >
                    <input
                      type="text"
                      value={newDecTitle}
                      onChange={(e) => setNewDecTitle(e.target.value)}
                      placeholder="Decision summary (e.g., Use Postgres advisory locks for ingestion)"
                      className={
                        isDark
                          ? "w-full rounded border border-[#262626] bg-[#111111] px-2.5 py-1.5 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                          : "w-full rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                      }
                    />
                    <input
                      type="text"
                      value={newDecRationale}
                      onChange={(e) => setNewDecRationale(e.target.value)}
                      placeholder="Rationale / trade-offs"
                      className={
                        isDark
                          ? "w-full rounded border border-[#262626] bg-[#111111] px-2.5 py-1.5 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                          : "w-full rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                      }
                    />
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={newDecOwner}
                        onChange={(e) => setNewDecOwner(e.target.value)}
                        placeholder={`Owner (default: ${meta.owner})`}
                        className={
                          isDark
                            ? "w-48 rounded border border-[#262626] bg-[#111111] px-2.5 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                            : "w-48 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                        }
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAddingDecision(false)}
                          className={`rounded px-2.5 py-1 text-xs ${subtleBtn}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddDecision}
                          className={
                            isDark
                              ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                              : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272A]"
                          }
                        >
                          Save Decision
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {meta.decisions.length === 0 ? (
                  <p className={`py-2 text-xs ${mutedText}`}>No decisions logged yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className={`border-b border-current/10 ${mutedText}`}>
                          <th className="py-2 pr-3 font-medium">ID</th>
                          <th className="py-2 pr-3 font-medium">Decision & Rationale</th>
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {meta.decisions.map((dec) => (
                          <tr key={dec.id} className="border-b border-current/5 last:border-b-0">
                            <td className="py-2.5 pr-3 align-top font-mono text-[11px] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                {dec.locked && <Lock className="h-3 w-3 opacity-50" />}
                                {dec.id}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 align-top">
                              <div
                                className={
                                  isDark ? "font-medium text-white" : "font-medium text-black"
                                }
                              >
                                {dec.decision}
                              </div>
                              <div className={`mt-0.5 leading-relaxed ${mutedText}`}>
                                {dec.rationale}
                              </div>
                            </td>
                            <td
                              className={`py-2.5 pr-3 align-top font-mono text-[11px] whitespace-nowrap ${mutedText}`}
                            >
                              {dec.date}
                            </td>
                            <td className="py-2.5 align-top whitespace-nowrap">
                              <button
                                type="button"
                                disabled={dec.locked}
                                onClick={() => handleCycleDecisionStatus(dec.id)}
                                title={dec.locked ? "Decision locked" : "Click to cycle status"}
                                className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                                  dec.status === "Accepted"
                                    ? isDark
                                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                                    : dec.status === "Superseded"
                                      ? isDark
                                        ? "border-[#262626] bg-[#171717] text-[#737373] line-through"
                                        : "border-[#E5E5E5] bg-[#F4F4F5] text-[#71717A] line-through"
                                      : isDark
                                        ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
                                        : "border-amber-200 bg-amber-50 text-amber-800"
                                }`}
                              >
                                {dec.status}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Collapsible Open Questions Panel */}
        <section id="panel-questions" className="mt-6 mb-16 scroll-mt-16">
          <div className={`rounded-xl border ${cardBg}`}>
            <div className="flex items-center justify-between px-4 py-3">
              <button
                type="button"
                onClick={() => setQuestionsExpanded((v) => !v)}
                className="flex items-center gap-2 text-sm font-semibold"
              >
                {questionsExpanded ? (
                  <ChevronDown className="h-4 w-4 opacity-60" />
                ) : (
                  <ChevronRight className="h-4 w-4 opacity-60" />
                )}
                <HelpCircle className="h-4 w-4 opacity-75" />
                <span>Open Questions</span>
                <span className={`font-mono text-xs ${mutedText}`}>
                  ({openQuestionCount} open / {meta.openQuestions.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuestionsExpanded(true);
                  setAddingQuestion((v) => !v);
                }}
                className={
                  isDark
                    ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#0A0A0A] px-2.5 py-1 text-xs text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                    : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs text-[#3F3F46] hover:border-[#A1A1AA] hover:text-black"
                }
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Question</span>
              </button>
            </div>

            {questionsExpanded && (
              <div className="border-t border-current/10 px-4 py-3">
                {addingQuestion && (
                  <div
                    className={
                      isDark
                        ? "mb-4 space-y-2 rounded-lg border border-[#262626] bg-[#0A0A0A] p-3"
                        : "mb-4 space-y-2 rounded-lg border border-[#E5E5E5] bg-white p-3"
                    }
                  >
                    <input
                      type="text"
                      value={newQText}
                      onChange={(e) => setNewQText(e.target.value)}
                      placeholder="What needs to be decided or clarified?"
                      className={
                        isDark
                          ? "w-full rounded border border-[#262626] bg-[#111111] px-2.5 py-1.5 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                          : "w-full rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                      }
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <input
                          type="text"
                          value={newQOwner}
                          onChange={(e) => setNewQOwner(e.target.value)}
                          placeholder="Owner (optional)"
                          className={
                            isDark
                              ? "w-40 rounded border border-[#262626] bg-[#111111] px-2.5 py-1 text-xs text-white placeholder-[#737373] focus:border-[#525252] focus:outline-none"
                              : "w-40 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2.5 py-1 text-xs text-black placeholder-[#A1A1AA] focus:border-[#A1A1AA] focus:outline-none"
                          }
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            checked={newQBlocking}
                            onChange={(e) => setNewQBlocking(e.target.checked)}
                            className="accent-rose-500"
                          />
                          <span>Blocking</span>
                        </label>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAddingQuestion(false)}
                          className={`rounded px-2.5 py-1 text-xs ${subtleBtn}`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleAddQuestion}
                          className={
                            isDark
                              ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                              : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white hover:bg-[#27272A]"
                          }
                        >
                          Save Question
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {meta.openQuestions.length === 0 ? (
                  <p className={`py-2 text-xs ${mutedText}`}>No open questions.</p>
                ) : (
                  <div className="space-y-2.5">
                    {meta.openQuestions.map((q) => (
                      <div
                        key={q.id}
                        className={
                          isDark
                            ? "rounded-lg border border-[#262626] bg-[#0A0A0A] p-3 text-xs"
                            : "rounded-lg border border-[#E5E5E5] bg-white p-3 text-xs"
                        }
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] opacity-60">{q.id}</span>
                              {q.blocking && q.status === "open" && (
                                <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-400">
                                  Blocking
                                </span>
                              )}
                              {q.owner && (
                                <span className={`text-[11px] ${mutedText}`}>@{q.owner}</span>
                              )}
                              {q.status === "resolved" && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                  Resolved
                                </span>
                              )}
                            </div>
                            <p
                              className={
                                q.status === "resolved"
                                  ? "line-through opacity-60"
                                  : isDark
                                    ? "font-medium text-white"
                                    : "font-medium text-black"
                              }
                            >
                              {q.question}
                            </p>
                            {q.resolution && (
                              <p className={`text-[11px] ${mutedText}`}>
                                Resolution: {q.resolution}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0">
                            {q.status === "open" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setResolvingQId(q.id);
                                  setResolutionDraft(q.resolution ?? "");
                                }}
                                className={
                                  isDark
                                    ? "rounded border border-[#262626] px-2 py-1 text-[11px] text-[#D4D4D4] hover:border-[#525252] hover:text-white"
                                    : "rounded border border-[#E5E5E5] px-2 py-1 text-[11px] text-[#52525B] hover:border-[#A1A1AA] hover:text-black"
                                }
                              >
                                Resolve
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleReopenQuestion(q.id)}
                                className={`text-[11px] hover:underline ${mutedText}`}
                              >
                                Reopen
                              </button>
                            )}
                          </div>
                        </div>

                        {resolvingQId === q.id && (
                          <div className="mt-2.5 flex items-center gap-1.5 border-t border-current/10 pt-2.5">
                            <input
                              type="text"
                              value={resolutionDraft}
                              onChange={(e) => setResolutionDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleResolveQuestion(q.id);
                                }
                              }}
                              placeholder="Enter resolution summary…"
                              className={
                                isDark
                                  ? "flex-1 rounded border border-[#262626] bg-[#111111] px-2 py-1 text-xs text-white placeholder-[#737373] focus:outline-none"
                                  : "flex-1 rounded border border-[#E5E5E5] bg-[#FAFAFA] px-2 py-1 text-xs text-black placeholder-[#A1A1AA] focus:outline-none"
                              }
                            />
                            <button
                              type="button"
                              onClick={() => handleResolveQuestion(q.id)}
                              className={
                                isDark
                                  ? "rounded bg-white px-2.5 py-1 text-xs font-medium text-black"
                                  : "rounded bg-black px-2.5 py-1 text-xs font-medium text-white"
                              }
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setResolvingQId(null)}
                              className={`rounded px-2 py-1 text-xs ${subtleBtn}`}
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  };

  // ============================================================================
  // Render Editor Pane
  // ============================================================================

  const renderEditor = () => (
    <div className="flex h-full flex-col">
      {/* Compact Formatting Toolbar */}
      <div
        className={`flex flex-wrap items-center gap-1 border-b px-3 py-1.5 ${
          isDark ? "border-[#262626] bg-[#0A0A0A]" : "border-[#E5E5E5] bg-[#FAFAFA]"
        }`}
      >
        <button
          type="button"
          onClick={() => insertFormatting("## Heading\n")}
          className={`rounded px-2 py-1 font-mono text-[11px] ${subtleBtn}`}
          title="Insert H2 Heading"
        >
          H2
        </button>
        <button
          type="button"
          onClick={() => insertFormatting("", ["**", "**"])}
          className={`rounded px-2 py-1 text-[11px] font-bold ${subtleBtn}`}
          title="Bold"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => insertFormatting("```ts\n// code\n```\n")}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] ${subtleBtn}`}
          title="Insert Code Block"
        >
          <Code2 className="h-3 w-3" />
          <span>Code</span>
        </button>
        <button
          type="button"
          onClick={() => insertFormatting("- [ ] Acceptance criterion\n")}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] ${subtleBtn}`}
          title="Insert Task Checkbox"
        >
          <CheckSquare className="h-3 w-3" />
          <span>Task</span>
        </button>
        <button
          type="button"
          onClick={() =>
            insertFormatting("| Column A | Column B |\n| --- | --- |\n| Value 1 | Value 2 |\n")
          }
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] ${subtleBtn}`}
          title="Insert Table"
        >
          <Table className="h-3 w-3" />
          <span>Table</span>
        </button>
        <button
          type="button"
          onClick={() => insertFormatting("> [!NOTE]\n> Important context here.\n")}
          className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] ${subtleBtn}`}
          title="Insert Callout"
        >
          <Info className="h-3 w-3" />
          <span>Callout</span>
        </button>
        <span className={`ml-auto font-mono text-[10px] ${mutedText}`}>{activeDocPath}</span>
      </div>

      <textarea
        ref={editorRef}
        value={activeMarkdown}
        onChange={(e) => updateDoc(activeDocPath, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Tab") {
            e.preventDefault();
            const el = e.currentTarget;
            const start = el.selectionStart;
            const end = el.selectionEnd;
            const next = `${activeMarkdown.slice(0, start)}  ${activeMarkdown.slice(end)}`;
            updateDoc(activeDocPath, next);
            window.requestAnimationFrame(() => {
              el.setSelectionRange(start + 2, start + 2);
            });
          }
        }}
        spellCheck={false}
        className={
          isDark
            ? "flex-1 resize-none bg-[#000000] p-5 font-mono text-[13px] leading-relaxed text-[#E5E5E5] focus:outline-none"
            : "flex-1 resize-none bg-[#FFFFFF] p-5 font-mono text-[13px] leading-relaxed text-[#18181B] focus:outline-none"
        }
      />
    </div>
  );

  // ============================================================================
  // Left Rail Content
  // ============================================================================

  const renderLeftRailContent = () => (
    <div className="flex h-full flex-col overflow-y-auto p-3">
      {/* 3-Up KPI Strip */}
      <div className="mb-4 grid grid-cols-3 gap-1.5">
        <div className={`rounded-lg border p-2 text-center ${cardBg}`}>
          <div className="font-mono text-xs font-semibold">
            {allTaskStats.done}/{allTaskStats.total}
          </div>
          <div className={`text-[10px] ${mutedText}`}>Criteria</div>
        </div>
        <button
          type="button"
          onClick={() => {
            if (viewMode === "edit") setViewMode("read");
            setQuestionsExpanded(true);
            setLeftRailOpen(false);
            scrollToElement("panel-questions");
          }}
          className={`rounded-lg border p-2 text-center transition-colors hover:border-current/30 ${cardBg}`}
        >
          <div className="font-mono text-xs font-semibold">{openQuestionCount}</div>
          <div className={`text-[10px] ${mutedText}`}>Questions</div>
        </button>
        <button
          type="button"
          onClick={() => {
            setCommentsDrawerOpen(true);
            setLeftRailOpen(false);
          }}
          className={`rounded-lg border p-2 text-center transition-colors hover:border-current/30 ${cardBg}`}
        >
          <div className="font-mono text-xs font-semibold text-amber-400">
            {activeAgentComments}
          </div>
          <div className={`text-[10px] ${mutedText}`}>@agent</div>
        </button>
      </div>

      {/* Multi-doc Switcher */}
      <div className="mb-4">
        <div
          className={`mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider ${mutedText}`}
        >
          Documents
        </div>
        <div className="space-y-0.5">
          {meta.docs.map((doc) => {
            const active = doc.filePath === activeDocPath;
            const dirty = dirtyDocs.has(doc.filePath);
            const docCommentInfo = openCommentsByDoc.get(doc.filePath);
            const openCnt = (docCommentInfo?.open ?? 0) + (docCommentInfo?.working ?? 0);
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => {
                  setActiveDocPath(doc.filePath);
                  setLeftRailOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? isDark
                      ? "bg-[#1A1A1A] font-medium text-white"
                      : "bg-[#EAEAEA] font-medium text-black"
                    : subtleBtn
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  <span className="truncate">{doc.title}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {dirty && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-amber-400"
                      title="Unsaved changes"
                    />
                  )}
                  {openCnt > 0 && (
                    <span className="rounded bg-amber-500/15 px-1 font-mono text-[10px] text-amber-400">
                      {openCnt}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scroll-Spy Heading TOC */}
      <div className="mb-4 flex-1">
        <div
          className={`mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider ${mutedText}`}
        >
          On This Page
        </div>
        <nav className="space-y-0.5">
          {parsedActive.headings.map((h) => {
            const isActive = activeSlug === h.slug;
            const hComments = commentsByDocAndSlug.get(`${activeDocPath}::${h.slug}`) ?? [];
            const hasWorking = hComments.some((c) => normalizeCommentStatus(c) === "working");
            const hasOpen = hComments.some((c) => normalizeCommentStatus(c) === "open");
            const indent =
              h.level === 1 ? "pl-2" : h.level === 2 ? "pl-2" : h.level === 3 ? "pl-4" : "pl-6";

            return (
              <button
                key={h.slug}
                type="button"
                onClick={() => {
                  if (viewMode === "edit") setViewMode("read");
                  setLeftRailOpen(false);
                  scrollToElement(`heading-${h.slug}`);
                }}
                className={`flex w-full items-center justify-between gap-1.5 rounded-md py-1 pr-2 text-left text-[12px] transition-colors ${indent} ${
                  isActive
                    ? isDark
                      ? "bg-[#171717] font-medium text-white"
                      : "bg-[#EFEFEF] font-medium text-black"
                    : mutedText
                } hover:text-current`}
              >
                <span className="truncate">{h.text}</span>
                {hasWorking ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-400" />
                ) : hasOpen ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Quick-Jump Footer */}
      <div className="space-y-1 border-t border-current/10 pt-3">
        {meta.phases && meta.phases.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (viewMode === "edit") setViewMode("read");
              setPhasesExpanded(true);
              setLeftRailOpen(false);
              scrollToElement("spec-phases");
            }}
            className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs ${subtleBtn}`}
          >
            <span className="flex items-center gap-1.5">
              <CheckSquare className="h-3.5 w-3.5 opacity-60" />
              <span>Phases</span>
            </span>
            <span className="font-mono text-[10px] opacity-60">
              {phaseStats.done}/{phaseStats.total}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (viewMode === "edit") setViewMode("read");
            setDecisionsExpanded(true);
            setLeftRailOpen(false);
            scrollToElement("panel-decisions");
          }}
          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs ${subtleBtn}`}
        >
          <span className="flex items-center gap-1.5">
            <Scale className="h-3.5 w-3.5 opacity-60" />
            <span>Decision Log</span>
          </span>
          <span className="font-mono text-[10px] opacity-60">{meta.decisions.length}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (viewMode === "edit") setViewMode("read");
            setQuestionsExpanded(true);
            setLeftRailOpen(false);
            scrollToElement("panel-questions");
          }}
          className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs ${subtleBtn}`}
        >
          <span className="flex items-center gap-1.5">
            <HelpCircle className="h-3.5 w-3.5 opacity-60" />
            <span>Open Questions</span>
          </span>
          <span className="font-mono text-[10px] opacity-60">{openQuestionCount}</span>
        </button>
      </div>
    </div>
  );

  // ============================================================================
  // Main Layout
  // ============================================================================

  return (
    <div className={`flex h-screen w-full flex-col overflow-hidden ${surfaceBg}`}>
      {/* Top Bar (h-11) */}
      <header
        className={`flex h-11 shrink-0 items-center justify-between gap-2 border-b px-2.5 sm:px-3 ${chromeBg}`}
      >
        {/* Left: Mobile toggle + Title + Metadata pills */}
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setLeftRailOpen((v) => !v)}
            aria-label="Toggle navigation rail"
            className={`rounded p-1.5 lg:hidden ${subtleBtn}`}
          >
            <Menu className="h-4 w-4" />
          </button>

          <FileText className="h-4 w-4 shrink-0 opacity-75" />
          <h1 className="truncate text-xs font-semibold sm:text-sm">{meta.title}</h1>

          <span
            className={
              isDark
                ? "hidden rounded border border-[#262626] bg-[#171717] px-1.5 py-0.5 font-mono text-[10px] text-[#D4D4D4] sm:inline-block"
                : "hidden rounded border border-[#E5E5E5] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#3F3F46] sm:inline-block"
            }
          >
            {meta.kind}
          </span>

          <button
            type="button"
            onClick={() =>
              updateMeta((prev) => ({
                ...prev,
                status: STATUS_CYCLE[(STATUS_CYCLE.indexOf(prev.status) + 1) % STATUS_CYCLE.length],
              }))
            }
            title="Click to cycle spec status"
            className={`hidden rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors sm:inline-flex ${statusBadgeClass(meta.status)}`}
          >
            {meta.status}
          </button>

          <span className={`hidden font-mono text-[10px] md:inline-block ${mutedText}`}>
            {meta.version.startsWith("v") ? meta.version : `v${meta.version}`}
          </span>

          <span
            className={`hidden items-center gap-1 text-[11px] xl:inline-flex ${
              saveState === "error" ? "text-rose-400" : isDirty ? "text-amber-400" : mutedText
            }`}
          >
            {saveState === "saving" && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>{saveStatusLabel}</span>
          </span>
        </div>

        {/* Right: Controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {/* Auto-save pill */}
          {canSave && (
            <button
              type="button"
              onClick={() => setAutoSave((v) => !v)}
              title="Toggle debounced auto-save"
              className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] md:inline-flex ${
                autoSave
                  ? isDark
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : isDark
                    ? "border-[#262626] bg-[#111111] text-[#737373]"
                    : "border-[#E5E5E5] bg-white text-[#71717A]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${autoSave ? "bg-emerald-400" : "bg-current opacity-40"}`}
              />
              <span>Auto-save</span>
            </button>
          )}

          {/* Read | Edit | Split Mode Switcher */}
          <div
            className={`inline-flex items-center rounded-md border p-0.5 ${
              isDark ? "border-[#262626] bg-[#111111]" : "border-[#E5E5E5] bg-white"
            }`}
          >
            {(
              [
                { mode: "read", label: "Read", icon: <BookOpen className="h-3 w-3" /> },
                { mode: "edit", label: "Edit", icon: <PenLine className="h-3 w-3" /> },
                { mode: "split", label: "Split", icon: <Columns2 className="h-3 w-3" /> },
              ] as const
            ).map((item) => (
              <button
                key={item.mode}
                type="button"
                onClick={() => setViewMode(item.mode)}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors ${
                  viewMode === item.mode
                    ? isDark
                      ? "bg-white font-medium text-black"
                      : "bg-black font-medium text-white"
                    : subtleBtn
                }`}
              >
                {item.icon}
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            ))}
          </div>

          {/* @agent Comments Toggle */}
          <button
            type="button"
            onClick={() => setCommentsDrawerOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors ${
              commentsDrawerOpen
                ? isDark
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border-amber-400 bg-amber-50 text-amber-900"
                : isDark
                  ? "border-[#262626] bg-[#111111] text-[#D4D4D4] hover:border-[#404040]"
                  : "border-[#E5E5E5] bg-white text-[#3F3F46] hover:border-[#A1A1AA]"
            }`}
          >
            {workingCommentCount > 0 ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
            ) : (
              <MessageSquare className="h-3.5 w-3.5" />
            )}
            <span className="hidden md:inline">@agent</span>
            {activeAgentComments > 0 && (
              <span className="rounded bg-amber-500/20 px-1 font-mono text-[10px] text-amber-400">
                {activeAgentComments}
              </span>
            )}
          </button>

          {/* Agent Prompt Copy */}
          <button
            type="button"
            onClick={handleCopyAgentPrompt}
            title="Copy structured @agent prompt for open comments & questions"
            className={
              isDark
                ? "hidden items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-1 text-[11px] text-[#D4D4D4] hover:border-[#404040] hover:text-white lg:inline-flex"
                : "hidden items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2 py-1 text-[11px] text-[#3F3F46] hover:border-[#A1A1AA] hover:text-black lg:inline-flex"
            }
          >
            <Sparkles className="h-3 w-3 text-amber-400" />
            <span>Agent Prompt</span>
          </button>

          {/* Save or Fork Button */}
          {canSave ? (
            <button
              type="button"
              onClick={() => void flushSave()}
              disabled={!isDirty && saveState !== "error"}
              className={
                isDark
                  ? "inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-black hover:bg-[#E5E5E5] disabled:opacity-40"
                  : "inline-flex items-center gap-1 rounded-md bg-black px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272A] disabled:opacity-40"
              }
            >
              <Save className="h-3 w-3" />
              <span>Save</span>
              <span className="hidden font-mono text-[10px] opacity-60 sm:inline">⌘S</span>
            </button>
          ) : canFork ? (
            <button
              type="button"
              onClick={() => void handleFork()}
              className={
                isDark
                  ? "inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-black hover:bg-[#E5E5E5]"
                  : "inline-flex items-center gap-1 rounded-md bg-black px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#27272A]"
              }
            >
              <GitFork className="h-3 w-3" />
              <span>Fork</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void flushSave()}
              disabled={!isDirty}
              className={
                isDark
                  ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-1 text-[11px] text-white disabled:opacity-40"
                  : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2 py-1 text-[11px] text-black disabled:opacity-40"
              }
            >
              <Save className="h-3 w-3" />
              <span className="hidden sm:inline">Save ⌘S</span>
            </button>
          )}

          {/* Light / Dark Toggle */}
          <button
            type="button"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            aria-label="Toggle light or dark reading theme"
            className={`rounded-md p-1.5 ${subtleBtn}`}
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>

          {/* Export Dropdown */}
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className={
                isDark
                  ? "inline-flex items-center gap-1 rounded-md border border-[#262626] bg-[#111111] px-2 py-1 text-[11px] text-[#D4D4D4] hover:border-[#404040] hover:text-white"
                  : "inline-flex items-center gap-1 rounded-md border border-[#E5E5E5] bg-white px-2 py-1 text-[11px] text-[#3F3F46] hover:border-[#A1A1AA] hover:text-black"
              }
            >
              <Download className="h-3 w-3" />
              <span className="hidden sm:inline">Export</span>
            </button>

            {exportMenuOpen && (
              <div
                className={
                  isDark
                    ? "absolute right-0 z-50 mt-1.5 w-44 rounded-lg border border-[#262626] bg-[#111111] p-1 shadow-xl"
                    : "absolute right-0 z-50 mt-1.5 w-44 rounded-lg border border-[#E5E5E5] bg-white p-1 shadow-xl"
                }
              >
                <button
                  type="button"
                  onClick={() => {
                    const md = buildCombinedMarkdown(meta, docs);
                    navigator.clipboard?.writeText(md).catch(() => {});
                    setExportMenuOpen(false);
                    showToast("Copied Markdown to clipboard");
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs ${subtleBtn}`}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Markdown</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const md = buildCombinedMarkdown(meta, docs);
                    downloadBlob(`${slugify(meta.title)}.md`, md, "text/markdown;charset=utf-8");
                    setExportMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs ${subtleBtn}`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Download .md</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    window.print();
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs ${subtleBtn}`}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const json = JSON.stringify({ meta, docs }, null, 2);
                    downloadBlob(
                      `${slugify(meta.title)}.json`,
                      json,
                      "application/json;charset=utf-8",
                    );
                    setExportMenuOpen(false);
                  }}
                  className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs ${subtleBtn}`}
                >
                  <FileJson className="h-3.5 w-3.5" />
                  <span>Download JSON</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Body: Left Rail + Main Workspace + Right @agent Comments Drawer */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Left Rail */}
        <aside className={`hidden w-60 shrink-0 border-r lg:block ${chromeBg}`}>
          {renderLeftRailContent()}
        </aside>

        {/* Mobile Left Rail Drawer */}
        {leftRailOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <button
              type="button"
              aria-label="Close navigation rail"
              className="fixed inset-0 bg-black/60"
              onClick={() => setLeftRailOpen(false)}
            />
            <aside className={`relative z-50 w-64 border-r ${chromeBg}`}>
              {renderLeftRailContent()}
            </aside>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex min-w-0 flex-1 overflow-hidden">
          {viewMode === "read" && (
            <div ref={readScrollRef} className="h-full flex-1 overflow-y-auto">
              {renderPreview()}
            </div>
          )}

          {viewMode === "edit" && (
            <div className="h-full flex-1 overflow-hidden">{renderEditor()}</div>
          )}

          {viewMode === "split" && (
            <div className="grid h-full flex-1 grid-cols-1 divide-y md:grid-cols-2 md:divide-x md:divide-y-0 border-current/10">
              <div className="min-h-0 overflow-hidden">{renderEditor()}</div>
              <div
                ref={readScrollRef}
                className={
                  isDark
                    ? "min-h-0 overflow-y-auto border-[#262626]"
                    : "min-h-0 overflow-y-auto border-[#E5E5E5]"
                }
              >
                {renderPreview()}
              </div>
            </div>
          )}
        </main>

        {/* Right @agent Comments Drawer (w-80) */}
        {commentsDrawerOpen && (
          <aside className={`flex w-80 shrink-0 flex-col border-l ${chromeBg}`}>
            <div className="flex items-center justify-between border-b border-current/10 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
                <span>@agent Comments</span>
              </div>
              <button
                type="button"
                onClick={() => setCommentsDrawerOpen(false)}
                aria-label="Close comments drawer"
                className={`rounded p-1 ${subtleBtn}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Filter Tabs */}
            <div className="grid grid-cols-4 gap-1 border-b border-current/10 p-2">
              {(["open", "working", "resolved", "all"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setCommentFilter(tab)}
                  className={`rounded py-1 text-[11px] capitalize transition-colors ${
                    commentFilter === tab
                      ? isDark
                        ? "bg-white font-medium text-black"
                        : "bg-black font-medium text-white"
                      : subtleBtn
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {/* Comment Cards */}
            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {filteredComments.length === 0 ? (
                <p className={`py-6 text-center text-xs ${mutedText}`}>
                  No {commentFilter === "all" ? "" : `${commentFilter} `}comments. Hover any section
                  heading to add one.
                </p>
              ) : (
                filteredComments.map((c) => {
                  const st = normalizeCommentStatus(c);
                  return (
                    <div key={c.id} className={`rounded-lg border p-2.5 text-xs ${cardBg}`}>
                      <button
                        type="button"
                        onClick={() => jumpToComment(c)}
                        className="mb-1.5 flex w-full items-center justify-between gap-2 text-left hover:underline"
                      >
                        <span className="truncate font-mono text-[10px] text-amber-400">
                          {c.headingText || c.anchorSlug}
                        </span>
                        <span className={`shrink-0 font-mono text-[10px] ${mutedText}`}>
                          {formatShortDate(c.createdAt)}
                        </span>
                      </button>

                      <p className="leading-relaxed">
                        {renderInline(c.body, isDark, `dr-${c.id}`)}
                      </p>

                      {c.replies && c.replies.length > 0 && (
                        <div className="mt-2 space-y-1 border-l-2 border-current/15 pl-2">
                          {c.replies.map((rep, rIdx) => (
                            <div key={`${c.id}-dr-${rIdx}`} className="text-[11px]">
                              <span className="font-mono uppercase opacity-60">{rep.author}: </span>
                              <span>
                                {renderInline(rep.text, isDark, `dr-rep-${c.id}-${rIdx}`)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-current/10 pt-2">
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase opacity-70">
                          {st === "working" && (
                            <Loader2 className="h-2.5 w-2.5 animate-spin text-amber-400" />
                          )}
                          {st}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              handleSetCommentStatus(c.id, st === "resolved" ? "open" : "resolved")
                            }
                            className={`text-[11px] hover:underline ${mutedText}`}
                          >
                            {st === "resolved" ? "Reopen" : "Resolve"}
                          </button>
                        </div>
                      </div>

                      {/* Reply input */}
                      <div className="mt-2 flex items-center gap-1">
                        <input
                          type="text"
                          value={replyDrafts[c.id] ?? ""}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddReply(c.id);
                            }
                          }}
                          placeholder="Reply…"
                          className={
                            isDark
                              ? "flex-1 rounded border border-[#262626] bg-[#0A0A0A] px-2 py-1 text-[11px] text-white placeholder-[#737373] focus:outline-none"
                              : "flex-1 rounded border border-[#E5E5E5] bg-white px-2 py-1 text-[11px] text-black placeholder-[#A1A1AA] focus:outline-none"
                          }
                        />
                        <button
                          type="button"
                          onClick={() => handleAddReply(c.id)}
                          aria-label="Send comment reply"
                          className={
                            isDark
                              ? "rounded bg-white px-2 py-1 text-black hover:bg-[#E5E5E5]"
                              : "rounded bg-black px-2 py-1 text-white hover:bg-[#27272A]"
                          }
                        >
                          <Send className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer: 1-click Copy Agent Prompt */}
            <div className="border-t border-current/10 p-3">
              <button
                type="button"
                onClick={handleCopyAgentPrompt}
                className={
                  isDark
                    ? "flex w-full items-center justify-center gap-1.5 rounded-md bg-white px-3 py-2 text-xs font-medium text-black hover:bg-[#E5E5E5]"
                    : "flex w-full items-center justify-center gap-1.5 rounded-md bg-black px-3 py-2 text-xs font-medium text-white hover:bg-[#27272A]"
                }
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Copy Agent Prompt</span>
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2">
          <div
            className={
              isDark
                ? "rounded-full border border-[#262626] bg-[#111111] px-4 py-1.5 text-xs text-white shadow-lg"
                : "rounded-full border border-[#E5E5E5] bg-black px-4 py-1.5 text-xs text-white shadow-lg"
            }
          >
            {toast}
          </div>
        </div>
      )}
    </div>
  );
}

export default SpecWorkbench;
