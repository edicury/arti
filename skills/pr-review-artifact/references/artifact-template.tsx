import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardCopy,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  HelpCircle,
  Keyboard,
  Menu,
  MessageSquare,
  Plus,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

// =============================================================================
// Schema Types
// =============================================================================

export type RiskLevel = "high" | "medium" | "low";
export type FileStatus = "A" | "M" | "D" | "R";
export type DiffLineType = "context" | "add" | "del" | "hunk";
export type NoteStance = "Note" | "Question" | "Blocker" | "Nit";
export type ReviewVerdict = "Comment" | "Approve" | "Request Changes";
export type FilterMode = "all" | "unreviewed" | "high";
export type ChangeStatus = "added" | "modified" | "removed" | "unchanged";

export interface MindMapLeaf {
  label: string;
  kind?: "change" | "risk";
}

export interface MindMapBranch {
  id: string;
  label: string;
  risk?: RiskLevel;
  pathId?: string;
  leaves?: MindMapLeaf[];
}

export interface PrMindMap {
  goal: string;
  sublabel?: string;
  branches: MindMapBranch[];
}

export interface ArchLayer {
  id: string;
  label: string;
}

export interface ArchNode {
  id: string;
  layerId: string;
  label: string;
  sublabel?: string;
  status: ChangeStatus;
  replaces?: string;
  pathId?: string;
}

export interface ArchEdge {
  from: string;
  to: string;
  label?: string;
  kind?: "default" | "added" | "removed";
}

export interface PrArchitectureMap {
  layers: ArchLayer[];
  nodes: ArchNode[];
  edges: ArchEdge[];
}

export interface PrVisualMap {
  defaultView?: "mindmap" | "architecture";
  mindMap?: PrMindMap;
  architecture?: PrArchitectureMap;
}

export interface PrStats {
  filesChanged: number;
  additions: number;
  deletions: number;
  commits: number;
}

export interface PrMeta {
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged" | "draft";
  author: string;
  baseBranch: string;
  headBranch: string;
  headSha: string;
  createdAt: string;
  stats: PrStats;
  labels?: string[];
  ciStatus?: "passing" | "failing" | "pending" | "neutral";
}

export interface Watchout {
  severity: RiskLevel;
  tag: string;
  finding: string;
  checkable?: boolean;
}

export interface ReviewHotspot {
  id: string;
  title: string;
  risk: RiskLevel;
  reason: string;
  pathId?: string;
}

export interface PrOverview {
  tldr: string;
  blastRadius: string;
  verdictHint?: string;
  bullets?: string[];
  hotspots?: ReviewHotspot[];
}

export interface TouchedFile {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  githubDiffUrl: string;
}

export interface DiffLine {
  type: DiffLineType;
  content: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffSnippet {
  id: string;
  filePath: string;
  lineRange?: string;
  caption?: string;
  githubUrl: string;
  lines: DiffLine[];
}

export interface CriticalPath {
  id: string;
  order: number;
  title: string;
  risk: RiskLevel;
  category: string;
  intent: string;
  watchouts: Watchout[];
  files: TouchedFile[];
  snippets: DiffSnippet[];
}

export interface LowPriorityFile {
  path: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  reason: string;
  githubDiffUrl: string;
}

export interface PrReviewData {
  pr: PrMeta;
  overview: PrOverview;
  visualMap?: PrVisualMap;
  criticalPaths: CriticalPath[];
  lowPriorityFiles?: LowPriorityFile[];
}

interface PathReviewState {
  reviewed: boolean;
  checkedWatchouts: number[];
  note: string;
  stance: NoteStance;
}

interface PersistedReviewState {
  version: 2;
  verdict: ReviewVerdict;
  paths: Record<string, PathReviewState>;
}

// === PR_REVIEW_DATA (REPLACE THIS BLOCK) ===
const PR_REVIEW_DATA: PrReviewData = {
  pr: {
    owner: "acme-labs",
    repo: "ledger-core",
    number: 482,
    title: "feat(webhooks): idempotent delivery worker with bounded exponential backoff",
    url: "https://github.com/acme-labs/ledger-core/pull/482",
    state: "open",
    author: "mchen",
    baseBranch: "main",
    headBranch: "feat/webhook-idempotent-worker",
    headSha: "9f4c2a8b1d3e76a5c0e8f214a9b6d3c7e1f84209",
    createdAt: "2026-04-14T16:42:00Z",
    stats: {
      filesChanged: 11,
      additions: 418,
      deletions: 129,
      commits: 6,
    },
    labels: ["webhooks", "reliability", "migrations"],
    ciStatus: "passing",
  },
  overview: {
    tldr: "Replaces fire-and-forget webhook dispatch with a SKIP LOCKED Postgres claim loop, deterministic idempotency keys, and capped exponential backoff.",
    blastRadius: "Webhook claim loop, outbound HTTP signer, and deliveries table index.",
    verdictHint: "Verify 15s lease headroom in Path 01 and Retry-After cap in Path 02.",
    bullets: [
      "Adds atomic SKIP LOCKED delivery claiming with a 45s lease window.",
      "Introduces jittered exponential backoff for 408/429/5xx responses and per-attempt HMAC re-signing.",
      "Adds locked_until column and concurrent partial index on webhook_deliveries.",
    ],
    hotspots: [
      {
        id: "hs-lease",
        title: "45s lease vs. 30s HTTP timeout",
        risk: "high",
        reason: "Slow receivers + GC pauses could overlap lease expiry and cause duplicate sends.",
        pathId: "path-claim-loop",
      },
      {
        id: "hs-retry-after",
        title: "Unbounded Retry-After header parsing",
        risk: "medium",
        reason: "Confirm malicious or malformed Retry-After values are clamped to max backoff.",
        pathId: "path-backoff-signer",
      },
    ],
  },
  visualMap: {
    defaultView: "architecture",
    mindMap: {
      goal: "Idempotent Webhook Worker",
      sublabel: "PR #482 · 11 files · 3 paths",
      branches: [
        {
          id: "mm-claim",
          label: "SKIP LOCKED Claim Loop",
          risk: "high",
          pathId: "path-claim-loop",
          leaves: [
            { label: "45s atomic row lease", kind: "change" },
            { label: "15s lease race risk", kind: "risk" },
          ],
        },
        {
          id: "mm-backoff",
          label: "Backoff & Fresh Signer",
          risk: "medium",
          pathId: "path-backoff-signer",
          leaves: [
            { label: "408/429/5xx jitter retry", kind: "change" },
            { label: "Retry-After cap check", kind: "risk" },
          ],
        },
        {
          id: "mm-schema",
          label: "Zero-Downtime Lease Index",
          risk: "low",
          pathId: "path-migration",
          leaves: [
            { label: "Concurrent partial index", kind: "change" },
            { label: "no-transaction pragma", kind: "risk" },
          ],
        },
        {
          id: "mm-tests",
          label: "Tests & Attempt Metrics",
          risk: "low",
          leaves: [{ label: "Backoff & SQL fixtures", kind: "change" }],
        },
      ],
    },
    architecture: {
      layers: [
        { id: "layer-storage", label: "Postgres Store" },
        { id: "layer-worker", label: "Delivery Worker" },
        { id: "layer-outbound", label: "Signing & Outbound" },
      ],
      nodes: [
        {
          id: "node-db",
          layerId: "layer-storage",
          label: "webhook_deliveries",
          sublabel: "locked_until + partial idx",
          status: "added",
          pathId: "path-migration",
        },
        {
          id: "node-claim",
          layerId: "layer-storage",
          label: "Claim Deliveries",
          sublabel: "FOR UPDATE SKIP LOCKED",
          status: "added",
          pathId: "path-claim-loop",
        },
        {
          id: "node-poll",
          layerId: "layer-worker",
          label: "Poll Loop",
          sublabel: "worker/poll-loop.ts",
          status: "modified",
          replaces: "Fire-and-forget dispatch",
          pathId: "path-claim-loop",
        },
        {
          id: "node-http",
          layerId: "layer-worker",
          label: "HTTP Dispatcher",
          sublabel: "408/429/5xx jitter backoff",
          status: "modified",
          pathId: "path-backoff-signer",
        },
        {
          id: "node-signer",
          layerId: "layer-outbound",
          label: "Payload Signer",
          sublabel: "Fresh ts per attempt",
          status: "modified",
          pathId: "path-backoff-signer",
        },
        {
          id: "node-tenant",
          layerId: "layer-outbound",
          label: "Tenant Endpoint",
          sublabel: "Outbound HTTPS POST",
          status: "unchanged",
        },
      ],
      edges: [
        { from: "node-db", to: "node-claim", label: "pending", kind: "added" },
        { from: "node-claim", to: "node-poll", label: "45s lease", kind: "added" },
        { from: "node-poll", to: "node-http", label: "batch", kind: "default" },
        { from: "node-http", to: "node-signer", label: "re-sign", kind: "added" },
        { from: "node-http", to: "node-tenant", label: "POST", kind: "default" },
      ],
    },
  },
  criticalPaths: [
    {
      id: "path-claim-loop",
      order: 1,
      title: "SKIP LOCKED Claim & Lease",
      risk: "high",
      category: "P0 · Concurrency",
      intent:
        "Claims pending deliveries atomically with a 45s lease so crashed workers never wedge rows.",
      watchouts: [
        {
          severity: "high",
          tag: "Lease Race",
          finding:
            "claimPendingDeliveries uses 45s locked_until vs 30s fetch timeout; >15s pause triggers duplicate POSTs.",
        },
        {
          severity: "medium",
          tag: "Index Match",
          finding:
            "locked_until predicate in claimPendingDeliveries must match partial index or Postgres falls back to seq scan.",
        },
        {
          severity: "low",
          tag: "Poison Pill",
          finding:
            "attempt_count increments on claim; verify crashed workers burning an attempt is intended before dead-lettering.",
        },
      ],
      files: [
        {
          path: "packages/webhooks/src/store/claim-deliveries.ts",
          status: "A",
          additions: 112,
          deletions: 0,
          githubDiffUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-claim-deliveries",
        },
        {
          path: "packages/webhooks/src/worker/poll-loop.ts",
          status: "M",
          additions: 64,
          deletions: 41,
          githubDiffUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-poll-loop",
        },
      ],
      snippets: [
        {
          id: "snip-claim-sql",
          filePath: "packages/webhooks/src/store/claim-deliveries.ts",
          lineRange: "L28–L48",
          caption: "Atomic batch claim with FOR UPDATE SKIP LOCKED and 45s lease window",
          githubUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-claim-deliveriesR28",
          lines: [
            {
              type: "hunk",
              content: "@@ -0,0 +28,21 @@ export async function claimPendingDeliveries(",
            },
            {
              type: "add",
              newLine: 28,
              content: "  const result = await db.query<ClaimedDelivery>(",
            },
            {
              type: "add",
              newLine: 29,
              content: "    `WITH candidates AS (",
            },
            {
              type: "add",
              newLine: 30,
              content: "       SELECT id",
            },
            {
              type: "add",
              newLine: 31,
              content: "       FROM webhook_deliveries",
            },
            {
              type: "add",
              newLine: 32,
              content: "       WHERE status = 'pending'",
            },
            {
              type: "add",
              newLine: 33,
              content: "         AND next_attempt_at <= NOW()",
            },
            {
              type: "add",
              newLine: 34,
              content: "         AND (locked_until IS NULL OR locked_until < NOW())",
            },
            {
              type: "add",
              newLine: 35,
              content: "       ORDER BY next_attempt_at ASC",
            },
            {
              type: "add",
              newLine: 36,
              content: "       LIMIT $1",
            },
            {
              type: "add",
              newLine: 37,
              content: "       FOR UPDATE SKIP LOCKED",
            },
            {
              type: "add",
              newLine: 38,
              content: "     )",
            },
            {
              type: "add",
              newLine: 39,
              content: "     UPDATE webhook_deliveries d",
            },
            {
              type: "add",
              newLine: 40,
              content: "     SET locked_until = NOW() + ($2 * INTERVAL '1 millisecond'),",
            },
            {
              type: "add",
              newLine: 41,
              content: "         attempt_count = d.attempt_count + 1,",
            },
            {
              type: "add",
              newLine: 42,
              content: "         updated_at = NOW()",
            },
            {
              type: "add",
              newLine: 43,
              content: "     FROM candidates c",
            },
            {
              type: "add",
              newLine: 44,
              content: "     WHERE d.id = c.id",
            },
            {
              type: "add",
              newLine: 45,
              content: "     RETURNING d.id, d.endpoint_url, d.idempotency_key,",
            },
            {
              type: "add",
              newLine: 46,
              content: "               d.payload, d.attempt_count, d.signing_secret_id;`,",
            },
            {
              type: "add",
              newLine: 47,
              content: "    [batchSize, leaseDurationMs],",
            },
            {
              type: "add",
              newLine: 48,
              content: "  );",
            },
          ],
        },
      ],
    },
    {
      id: "path-backoff-signer",
      order: 2,
      title: "Backoff & Replay-Safe Signer",
      risk: "medium",
      category: "P1 · HTTP",
      intent:
        "Retries 408/429/5xx with jittered backoff, fails fast on 4xx, and re-signs each attempt freshly.",
      watchouts: [
        {
          severity: "high",
          tag: "Retry Cap",
          finding:
            "parseRetryAfter in dispatch-http.ts must cap tenant delays so malicious headers cannot defer retries indefinitely.",
        },
        {
          severity: "medium",
          tag: "SSRF",
          finding:
            "Outbound fetch should set redirect: 'manual' and cancel res.body to prevent SSRF and socket leaks.",
        },
      ],
      files: [
        {
          path: "packages/webhooks/src/worker/dispatch-http.ts",
          status: "M",
          additions: 96,
          deletions: 52,
          githubDiffUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-dispatch-http",
        },
        {
          path: "packages/webhooks/src/crypto/sign-payload.ts",
          status: "M",
          additions: 24,
          deletions: 11,
          githubDiffUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-sign-payload",
        },
      ],
      snippets: [
        {
          id: "snip-backoff",
          filePath: "packages/webhooks/src/worker/dispatch-http.ts",
          lineRange: "L71–L79",
          caption: "Retry status classification and jittered exponential backoff",
          githubUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-dispatch-httpR71",
          lines: [
            {
              type: "hunk",
              content: "@@ -68,12 +71,12 @@ export function computeBackoffMs(",
            },
            {
              type: "del",
              oldLine: 68,
              content: "export function isRetryableStatus(status: number): boolean {",
            },
            {
              type: "del",
              oldLine: 69,
              content: "  return status >= 500;",
            },
            {
              type: "del",
              oldLine: 70,
              content: "}",
            },
            {
              type: "add",
              newLine: 71,
              content: "export function isRetryableStatus(status: number): boolean {",
            },
            {
              type: "add",
              newLine: 72,
              content: "  return status === 408 || status === 429 || status >= 500;",
            },
            {
              type: "add",
              newLine: 73,
              content: "}",
            },
            {
              type: "context",
              oldLine: 71,
              newLine: 74,
              content: "",
            },
            {
              type: "add",
              newLine: 75,
              content:
                "export function computeBackoffMs(attempt: number, rng = Math.random): number {",
            },
            {
              type: "add",
              newLine: 76,
              content:
                "  const base = Math.min(MAX_BACKOFF_MS, 2_000 * 2 ** Math.max(0, attempt - 1));",
            },
            {
              type: "add",
              newLine: 77,
              content: "  const jitter = Math.floor(base * 0.25 * rng());",
            },
            {
              type: "add",
              newLine: 78,
              content: "  return base + jitter;",
            },
            {
              type: "add",
              newLine: 79,
              content: "}",
            },
          ],
        },
      ],
    },
    {
      id: "path-migration",
      order: 3,
      title: "Zero-Downtime Lease Migration",
      risk: "low",
      category: "P2 · Schema",
      intent:
        "Adds metadata-only lease columns and a concurrent partial index scoped to pending deliveries.",
      watchouts: [
        {
          severity: "medium",
          tag: "Tx Pragma",
          finding:
            "CREATE INDEX CONCURRENTLY fails inside transactions; confirm runner honors -- no-transaction pragma in prod.",
        },
        {
          severity: "low",
          tag: "Scope",
          finding:
            "idempotency_key uniqueness must be scoped per (tenant_id, idempotency_key) rather than globally.",
        },
      ],
      files: [
        {
          path: "packages/db/migrations/20260414_webhook_delivery_leases.sql",
          status: "A",
          additions: 34,
          deletions: 0,
          githubDiffUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-migration",
        },
      ],
      snippets: [
        {
          id: "snip-migration",
          filePath: "packages/db/migrations/20260414_webhook_delivery_leases.sql",
          lineRange: "L1–L9",
          caption: "Metadata-only columns + concurrent partial index",
          githubUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-migrationR1",
          lines: [
            {
              type: "hunk",
              content: "@@ -0,0 +1,9 @@",
            },
            {
              type: "add",
              newLine: 1,
              content: "-- no-transaction",
            },
            {
              type: "add",
              newLine: 2,
              content: "ALTER TABLE webhook_deliveries",
            },
            {
              type: "add",
              newLine: 3,
              content: "  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ,",
            },
            {
              type: "add",
              newLine: 4,
              content: "  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,",
            },
            {
              type: "add",
              newLine: 5,
              content: "  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;",
            },
            {
              type: "add",
              newLine: 6,
              content: "",
            },
            {
              type: "add",
              newLine: 7,
              content: "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_webhook_deliveries_claimable",
            },
            {
              type: "add",
              newLine: 8,
              content: "  ON webhook_deliveries (next_attempt_at ASC)",
            },
            {
              type: "add",
              newLine: 9,
              content: "  WHERE status = 'pending';",
            },
          ],
        },
      ],
    },
  ],
  lowPriorityFiles: [
    {
      path: "packages/webhooks/src/worker/dispatch-http.test.ts",
      status: "M",
      additions: 58,
      deletions: 14,
      reason: "Unit tests covering backoff bounds and 408/429/5xx retry matrix",
      githubDiffUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-dispatch-test",
    },
    {
      path: "packages/webhooks/src/store/claim-deliveries.test.ts",
      status: "A",
      additions: 24,
      deletions: 0,
      reason: "SQL fixture assertions for lease window and skip-locked query shape",
      githubDiffUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-claim-test",
    },
    {
      path: "packages/webhooks/src/metrics.ts",
      status: "M",
      additions: 6,
      deletions: 11,
      reason: "Counter registration rename (`webhook_retry_total` -> `webhook_attempt_total`)",
      githubDiffUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-metrics",
    },
  ],
};
// === END PR_REVIEW_DATA ===

// =============================================================================
// Constants & Helpers
// =============================================================================

const STANCES: readonly NoteStance[] = ["Note", "Question", "Blocker", "Nit"];
const VERDICTS: readonly ReviewVerdict[] = ["Comment", "Approve", "Request Changes"];
const COLLAPSE_LINE_THRESHOLD = 28;
const ACTIVATION_OFFSET = 96;
const BOTTOM_THRESHOLD = 24;
const SCROLL_LOCK_MAX_MS = 800;

function createDefaultPathState(): PathReviewState {
  return {
    reviewed: false,
    checkedWatchouts: [],
    note: "",
    stance: "Note",
  };
}

function buildInitialState(data: PrReviewData): PersistedReviewState {
  const paths: Record<string, PathReviewState> = {};
  for (const path of data.criticalPaths) {
    paths[path.id] = createDefaultPathState();
  }
  return {
    version: 2,
    verdict: "Comment",
    paths,
  };
}

function getStorageKey(pr: PrMeta): string {
  return `arti:pr-review:v2:${pr.url}@${pr.headSha}`;
}

function probeLocalStorage(): boolean {
  try {
    const testKey = "__arti_pr_review_probe__";
    window.localStorage.setItem(testKey, "1");
    window.localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
}

function loadPersistedState(
  storageKey: string,
  data: PrReviewData,
  storageAvailable: boolean,
): PersistedReviewState {
  const fallback = buildInitialState(data);
  if (!storageAvailable) {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<PersistedReviewState>;
    if (parsed.version !== 2 || typeof parsed.paths !== "object" || parsed.paths === null) {
      return fallback;
    }
    const mergedPaths: Record<string, PathReviewState> = {};
    for (const path of data.criticalPaths) {
      const saved = parsed.paths[path.id];
      if (saved && typeof saved === "object") {
        mergedPaths[path.id] = {
          reviewed: Boolean(saved.reviewed),
          checkedWatchouts: Array.isArray(saved.checkedWatchouts)
            ? saved.checkedWatchouts.filter((n): n is number => typeof n === "number")
            : [],
          note: typeof saved.note === "string" ? saved.note : "",
          stance: STANCES.includes(saved.stance as NoteStance)
            ? (saved.stance as NoteStance)
            : "Note",
        };
      } else {
        mergedPaths[path.id] = createDefaultPathState();
      }
    }
    return {
      version: 2,
      verdict: VERDICTS.includes(parsed.verdict as ReviewVerdict)
        ? (parsed.verdict as ReviewVerdict)
        : "Comment",
      paths: mergedPaths,
    };
  } catch {
    return fallback;
  }
}

function formatOrder(order: number): string {
  return String(order).padStart(2, "0");
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toISOString().slice(0, 10);
}

function fileBasename(filePath: string): string {
  const parts = filePath.split("/");
  return parts[parts.length - 1] || filePath;
}

function riskShortLabel(risk: RiskLevel): string {
  switch (risk) {
    case "high":
      return "HIGH";
    case "medium":
      return "MED";
    case "low":
      return "LOW";
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

async function copyTextResilient(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function generateReviewMarkdown(data: PrReviewData, state: PersistedReviewState): string {
  const { pr, criticalPaths } = data;
  const total = criticalPaths.length;
  const reviewedCount = criticalPaths.filter((p) => state.paths[p.id]?.reviewed).length;
  const lines: string[] = [
    `## PR Review: #${pr.number} — ${pr.title}`,
    "",
    `- **Repository:** \`${pr.owner}/${pr.repo}\` (\`${pr.headSha.slice(0, 7)}\`)`,
    `- **Verdict:** ${state.verdict}`,
    `- **Progress:** ${reviewedCount} / ${total} critical paths reviewed`,
    `- **PR Link:** ${pr.url}`,
    "",
  ];

  const notesEntries = criticalPaths
    .map((path) => {
      const pathState = state.paths[path.id];
      const trimmedNote = pathState?.note.trim() ?? "";
      return { path, pathState, trimmedNote };
    })
    .filter((entry) => entry.trimmedNote.length > 0);

  if (notesEntries.length > 0) {
    lines.push("### Reviewer Notes", "");
    for (const { path, pathState, trimmedNote } of notesEntries) {
      const stance = pathState?.stance ?? "Note";
      lines.push(`#### [${stance}] ${formatOrder(path.order)}. ${path.title}`);
      lines.push(trimmedNote);
      lines.push("");
    }
  }

  const openWatchouts: string[] = [];
  for (const path of criticalPaths) {
    const checked = new Set(state.paths[path.id]?.checkedWatchouts ?? []);
    path.watchouts.forEach((w, idx) => {
      if (w.checkable !== false && !checked.has(idx)) {
        const prefix = w.severity === "high" ? "Blocker" : "Question";
        openWatchouts.push(
          `- [ ] **[${prefix} · ${w.tag}]** (${formatOrder(path.order)} · ${path.title}) ${w.finding}`,
        );
      }
    });
  }

  if (openWatchouts.length > 0) {
    lines.push("### Open Questions & Blockers", "", ...openWatchouts, "");
  }

  lines.push("### Critical Path Checklist", "");
  for (const path of criticalPaths) {
    const done = state.paths[path.id]?.reviewed ? "x" : " ";
    lines.push(
      `- [${done}] **${formatOrder(path.order)}. ${path.title}** (\`${riskShortLabel(path.risk)}\` · \`${path.category}\`)`,
    );
  }

  return lines.join("\n").trim();
}

function riskPillClasses(risk: RiskLevel): string {
  switch (risk) {
    case "high":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    case "medium":
      return "border-amber-500/30 bg-amber-500/10 text-amber-300";
    case "low":
      return "border-[#262626] bg-[#181818] text-[#A3A3A3]";
  }
}

function riskDotClass(risk: RiskLevel): string {
  switch (risk) {
    case "high":
      return "bg-rose-400";
    case "medium":
      return "bg-amber-400";
    case "low":
      return "bg-[#737373]";
  }
}

function fileStatusClasses(status: FileStatus): string {
  switch (status) {
    case "A":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "D":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    case "M":
      return "border-[#404040] bg-[#181818] text-[#D4D4D4]";
    case "R":
      return "border-[#404040] bg-[#181818] text-[#A3A3A3]";
  }
}

function stanceClasses(stance: NoteStance, active: boolean): string {
  if (!active) {
    return "border-[#262626] bg-[#0A0A0A] text-[#737373] hover:border-[#404040] hover:text-[#D4D4D4]";
  }
  if (stance === "Blocker") {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if (stance === "Question") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  }
  return "border-[#F5F5F5]/40 bg-[#1F1F1F] text-[#F5F5F5]";
}

// =============================================================================
// Sub-components
// =============================================================================

function DiffSnippetBlock({ snippet }: { snippet: DiffSnippet }) {
  const isLong = snippet.lines.length > COLLAPSE_LINE_THRESHOLD;
  const [collapsed, setCollapsed] = useState<boolean>(isLong);
  const [copied, setCopied] = useState<boolean>(false);

  const visibleLines = collapsed ? snippet.lines.slice(0, 12) : snippet.lines;
  const hiddenCount = snippet.lines.length - visibleLines.length;

  const handleCopySnippet = async () => {
    const raw = snippet.lines
      .map((line) => {
        const prefix =
          line.type === "add"
            ? "+"
            : line.type === "del"
              ? "-"
              : line.type === "context"
                ? " "
                : "";
        return `${prefix}${line.content}`;
      })
      .join("\n");
    const ok = await copyTextResilient(raw);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="overflow-hidden rounded-[6px] border border-[#262626] bg-[#0A0A0A]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#111111] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#737373]" />
          <span className="truncate font-mono text-[11.5px] text-[#F5F5F5]">
            {snippet.filePath}
          </span>
          {snippet.lineRange ? (
            <span className="shrink-0 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10px] text-[#A3A3A3] tabular-nums">
              {snippet.lineRange}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {isLong ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 text-[11px] text-[#A3A3A3] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
            >
              {collapsed ? (
                <>
                  <ChevronRight className="h-3 w-3" />
                  Expand ({snippet.lines.length})
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" />
                  Collapse
                </>
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleCopySnippet();
            }}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 text-[11px] text-[#A3A3A3] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <ClipboardCopy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
          <a
            href={snippet.githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-0.5 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 text-[11px] text-[#D4D4D4] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
          >
            GitHub
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {snippet.caption ? (
        <div className="border-b border-[#262626] bg-[#0D0D0D] px-3 py-1 text-[11.5px] text-[#A3A3A3]">
          {snippet.caption}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[12px] leading-[1.45]">
          <tbody>
            {visibleLines.map((line, idx) => {
              const rowBg =
                line.type === "add"
                  ? "bg-emerald-500/[0.08]"
                  : line.type === "del"
                    ? "bg-rose-500/[0.08]"
                    : line.type === "hunk"
                      ? "bg-[#141414]"
                      : "";
              const textColor =
                line.type === "add"
                  ? "text-emerald-200"
                  : line.type === "del"
                    ? "text-rose-200"
                    : line.type === "hunk"
                      ? "text-[#737373]"
                      : "text-[#D4D4D4]";
              const marker =
                line.type === "add"
                  ? "+"
                  : line.type === "del"
                    ? "-"
                    : line.type === "hunk"
                      ? "@"
                      : " ";
              const markerColor =
                line.type === "add"
                  ? "text-emerald-400"
                  : line.type === "del"
                    ? "text-rose-400"
                    : "text-[#525252]";

              return (
                <tr
                  key={`${snippet.id}-${idx}-${line.oldLine ?? "x"}-${line.newLine ?? "x"}`}
                  className={rowBg}
                >
                  <td className="w-9 select-none border-r border-[#1F1F1F] px-1.5 py-0.5 text-right text-[11px] text-[#525252] tabular-nums">
                    {line.type === "hunk" ? "…" : (line.oldLine ?? "")}
                  </td>
                  <td className="w-9 select-none border-r border-[#1F1F1F] px-1.5 py-0.5 text-right text-[11px] text-[#525252] tabular-nums">
                    {line.type === "hunk" ? "…" : (line.newLine ?? "")}
                  </td>
                  <td
                    className={`w-5 select-none px-1 py-0.5 text-center font-semibold ${markerColor}`}
                  >
                    {marker}
                  </td>
                  <td className={`whitespace-pre pr-3 py-0.5 ${textColor}`}>{line.content}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {collapsed && hiddenCount > 0 ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setCollapsed(false);
          }}
          className="flex w-full items-center justify-center gap-1.5 border-t border-[#262626] bg-[#111111] py-1.5 text-[11px] text-[#A3A3A3] transition-colors hover:bg-[#171717] hover:text-[#F5F5F5]"
        >
          <ChevronDown className="h-3.5 w-3.5" />
          Show {hiddenCount} more {hiddenCount === 1 ? "line" : "lines"}
        </button>
      ) : null}
    </div>
  );
}

interface SidebarContentProps {
  paths: CriticalPath[];
  filteredPaths: CriticalPath[];
  pathStates: Record<string, PathReviewState>;
  activePathId: string | null;
  filter: FilterMode;
  onFilterChange: (next: FilterMode) => void;
  onSelectPath: (id: string) => void;
  storageAvailable: boolean;
  reviewedCount: number;
  unreviewedCount: number;
  highRiskCount: number;
  onRegisterItemRef?: (id: string, el: HTMLButtonElement | null) => void;
}

function SidebarContent({
  paths,
  filteredPaths,
  pathStates,
  activePathId,
  filter,
  onFilterChange,
  onSelectPath,
  storageAvailable,
  reviewedCount,
  unreviewedCount,
  highRiskCount,
  onRegisterItemRef,
}: SidebarContentProps) {
  const total = paths.length;
  const pct = total === 0 ? 0 : Math.round((reviewedCount / total) * 100);

  return (
    <div className="flex h-full flex-col">
      {/* Progress Header */}
      <div className="border-b border-[#262626] p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#737373]">
            Walkthrough
          </span>
          <span className="rounded-[4px] border border-[#262626] bg-[#111111] px-1.5 py-0.5 text-[10px] text-[#A3A3A3]">
            {storageAvailable ? "Saved" : "Session"}
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between">
          <span className="text-[14px] font-medium text-[#F5F5F5] tabular-nums">
            {reviewedCount} / {total} reviewed
          </span>
          <span className="font-mono text-[11px] text-[#A3A3A3] tabular-nums">{pct}%</span>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[4px] bg-[#1A1A1A]">
          <div
            className="h-full rounded-[4px] bg-emerald-400 transition-all duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Filter Segmented Control */}
        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-[6px] border border-[#262626] bg-[#000000] p-1">
          {(
            [
              { id: "all", label: "All", count: total },
              { id: "unreviewed", label: "Unrev", count: unreviewedCount },
              { id: "high", label: "High", count: highRiskCount },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onFilterChange(tab.id)}
                className={`flex items-center justify-center gap-1 rounded-[4px] px-1 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-[#1C1C1C] text-[#F5F5F5] shadow-[inset_0_0_0_1px_#404040]"
                    : "text-[#737373] hover:text-[#D4D4D4]"
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono text-[10px] text-[#737373] tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section Index with 3-State Walked Rail */}
      <nav aria-label="Critical path index" className="flex-1 overflow-y-auto px-2 py-2.5">
        {filteredPaths.length === 0 ? (
          <div className="rounded-[6px] border border-dashed border-[#262626] px-3 py-6 text-center text-[12px] text-[#737373]">
            No paths match this filter.
          </div>
        ) : (
          <ul className="relative space-y-1 pl-2.5 before:absolute before:bottom-1.5 before:left-1 before:top-1.5 before:w-px before:bg-[#262626]">
            {filteredPaths.map((path) => {
              const pState = pathStates[path.id];
              const reviewed = Boolean(pState?.reviewed);
              const hasNote = Boolean(pState?.note.trim());
              const isActive = activePathId === path.id;

              const buttonStateClass =
                isActive && reviewed
                  ? "border-emerald-500/40 bg-[#161C19] text-[#F5F5F5]"
                  : isActive
                    ? "border-[#404040] bg-[#1A1A1A] text-[#F5F5F5]"
                    : reviewed
                      ? "border-transparent bg-transparent text-[#A3A3A3] hover:border-[#262626] hover:bg-[#111111]"
                      : "border-transparent bg-transparent text-[#D4D4D4] hover:border-[#262626] hover:bg-[#111111]";

              const railIndicatorClass =
                isActive && reviewed
                  ? "bg-emerald-400"
                  : isActive
                    ? "bg-[#F5F5F5]"
                    : reviewed
                      ? "bg-emerald-500/35"
                      : "bg-transparent";

              return (
                <li key={path.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute -left-[7px] bottom-1 top-1 w-[2px] rounded-full transition-colors ${railIndicatorClass}`}
                  />
                  <button
                    ref={(el) => {
                      onRegisterItemRef?.(path.id, el);
                    }}
                    type="button"
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => onSelectPath(path.id)}
                    className={`group flex w-full items-center gap-1.5 rounded-[4px] border px-2 py-1.5 text-left transition-colors ${buttonStateClass}`}
                  >
                    <span className="font-mono text-[10.5px] text-[#737373] tabular-nums">
                      {formatOrder(path.order)}
                    </span>
                    {reviewed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <Circle
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isActive ? "text-[#A3A3A3]" : "text-[#404040] group-hover:text-[#737373]"
                        }`}
                      />
                    )}
                    <span
                      className={`min-w-0 flex-1 truncate text-[12px] ${
                        reviewed && !isActive ? "text-[#737373]" : "text-[#F5F5F5]"
                      }`}
                    >
                      {path.title}
                    </span>
                    {hasNote ? (
                      <MessageSquare
                        className="h-3 w-3 shrink-0 text-[#A3A3A3]"
                        aria-label="Has reviewer note"
                      />
                    ) : null}
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${riskDotClass(path.risk)}`}
                      title={`${path.risk} risk`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      {/* Keyboard Hint Strip */}
      <div className="border-t border-[#262626] bg-[#080808] px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[10px] text-[#737373]">
          <span>
            <kbd className="rounded-[3px] border border-[#262626] bg-[#111111] px-1 py-0.5 text-[#D4D4D4]">
              j/k
            </kbd>{" "}
            nav
          </span>
          <span>·</span>
          <span>
            <kbd className="rounded-[3px] border border-[#262626] bg-[#111111] px-1 py-0.5 text-[#D4D4D4]">
              r
            </kbd>{" "}
            rev
          </span>
          <span>·</span>
          <span>
            <kbd className="rounded-[3px] border border-[#262626] bg-[#111111] px-1 py-0.5 text-[#D4D4D4]">
              n
            </kbd>{" "}
            note
          </span>
          <span>·</span>
          <span>
            <kbd className="rounded-[3px] border border-[#262626] bg-[#111111] px-1 py-0.5 text-[#D4D4D4]">
              o
            </kbd>{" "}
            PR
          </span>
          <span>·</span>
          <span>
            <kbd className="rounded-[3px] border border-[#262626] bg-[#111111] px-1 py-0.5 text-[#D4D4D4]">
              c
            </kbd>{" "}
            copy
          </span>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// PR Visual Map (Goal Mind Map + Architecture / Flow Delta)
// =============================================================================

interface MeasuredMindMapLine {
  id: string;
  d: string;
  isActive: boolean;
  isReviewed: boolean;
  isLeaf: boolean;
}

interface MeasuredArchEdge {
  id: string;
  from: string;
  to: string;
  d: string;
  mx: number;
  my: number;
  label?: string;
  kind: "default" | "added" | "removed";
}

function archStatusCardClasses(status: ChangeStatus): string {
  switch (status) {
    case "added":
      return "border-emerald-500/35 bg-emerald-500/[0.06]";
    case "modified":
      return "border-amber-500/35 bg-amber-500/[0.05]";
    case "removed":
      return "border-dashed border-rose-500/35 bg-rose-500/[0.05]";
    case "unchanged":
      return "border-[#262626] bg-[#111111]";
  }
}

function archStatusBadge(status: ChangeStatus): { symbol: string; classes: string } | null {
  switch (status) {
    case "added":
      return {
        symbol: "+",
        classes: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      };
    case "modified":
      return {
        symbol: "~",
        classes: "border-amber-500/40 bg-amber-500/15 text-amber-300",
      };
    case "removed":
      return {
        symbol: "−",
        classes: "border-rose-500/40 bg-rose-500/15 text-rose-300",
      };
    case "unchanged":
      return null;
  }
}

function MindMapCanvas({
  mindMap,
  pathById,
  pathStates,
  activePathId,
  onJumpToPath,
}: {
  mindMap: PrMindMap;
  pathById: Map<string, CriticalPath>;
  pathStates: Record<string, PathReviewState>;
  activePathId: string | null;
  onJumpToPath: (pathId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLElement | null>>({});
  const [lines, setLines] = useState<MeasuredMindMapLine[]>([]);

  const recompute = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const rootEl = nodeRefs.current.__root__;
    if (!rootEl) {
      setLines([]);
      return;
    }

    const cRect = container.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) {
      return;
    }

    const rRect = rootEl.getBoundingClientRect();
    const rootX = rRect.right - cRect.left;
    const rootY = rRect.top - cRect.top + rRect.height / 2;

    const nextLines: MeasuredMindMapLine[] = [];

    for (const branch of mindMap.branches) {
      const branchEl = nodeRefs.current[branch.id];
      if (!branchEl) {
        continue;
      }
      const bRect = branchEl.getBoundingClientRect();
      const bLeft = bRect.left - cRect.left;
      const bRight = bRect.right - cRect.left;
      const bMidY = bRect.top - cRect.top + bRect.height / 2;

      const isReviewed = Boolean(branch.pathId && pathStates[branch.pathId]?.reviewed);
      const isActive = Boolean(branch.pathId && activePathId === branch.pathId);

      const dx = Math.max(20, (bLeft - rootX) * 0.5);
      nextLines.push({
        id: `root-${branch.id}`,
        d: `M ${rootX} ${rootY} C ${rootX + dx} ${rootY}, ${bLeft - dx} ${bMidY}, ${bLeft} ${bMidY}`,
        isActive,
        isReviewed,
        isLeaf: false,
      });

      const leavesEl = nodeRefs.current[`leaves-${branch.id}`];
      if (leavesEl) {
        const lRect = leavesEl.getBoundingClientRect();
        const lLeft = lRect.left - cRect.left;
        const lMidY = lRect.top - cRect.top + lRect.height / 2;
        const ldx = Math.max(16, (lLeft - bRight) * 0.5);
        nextLines.push({
          id: `leaves-${branch.id}`,
          d: `M ${bRight} ${bMidY} C ${bRight + ldx} ${bMidY}, ${lLeft - ldx} ${lMidY}, ${lLeft} ${lMidY}`,
          isActive,
          isReviewed,
          isLeaf: true,
        });
      }
    }

    setLines(nextLines);
  }, [mindMap.branches, pathStates, activePathId]);

  useLayoutEffect(() => {
    recompute();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    const ro = new ResizeObserver(() => {
      recompute();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [recompute]);

  const renderBranchCard = (branch: MindMapBranch, registerRef: boolean) => {
    const linkedPath = branch.pathId ? pathById.get(branch.pathId) : undefined;
    const isReviewed = Boolean(branch.pathId && pathStates[branch.pathId]?.reviewed);
    const isActive = Boolean(branch.pathId && activePathId === branch.pathId);
    const isClickable = Boolean(branch.pathId);

    const cardClasses = `relative z-10 flex w-full items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-left transition-colors ${
      isReviewed
        ? "border-emerald-500/25 bg-[#0E1411] text-[#A3A3A3]"
        : "border-[#262626] bg-[#0A0A0A] text-[#F5F5F5]"
    } ${isClickable ? "cursor-pointer hover:border-[#404040] hover:bg-[#141414]" : ""} ${
      isActive ? "border-[#525252] ring-1 ring-[#F5F5F5]/60" : ""
    }`;

    const inner = (
      <>
        <div className="flex min-w-0 items-center gap-2">
          {linkedPath ? (
            <span
              className={`shrink-0 rounded-[3px] border px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                isReviewed
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-[#262626] bg-[#111111] text-[#A3A3A3]"
              }`}
            >
              {formatOrder(linkedPath.order)}
            </span>
          ) : null}
          <span className="truncate text-[12px] font-medium">{branch.label}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isReviewed ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : null}
          {branch.risk ? (
            <span
              className={`h-1.5 w-1.5 rounded-full ${riskDotClass(branch.risk)}`}
              title={`${branch.risk} risk`}
            />
          ) : null}
        </div>
      </>
    );

    if (branch.pathId) {
      const targetPathId = branch.pathId;
      return (
        <button
          type="button"
          ref={(el) => {
            if (registerRef) {
              nodeRefs.current[branch.id] = el;
            }
          }}
          onClick={() => onJumpToPath(targetPathId)}
          className={cardClasses}
        >
          {inner}
        </button>
      );
    }

    return (
      <div
        ref={(el) => {
          if (registerRef) {
            nodeRefs.current[branch.id] = el;
          }
        }}
        className={cardClasses}
      >
        {inner}
      </div>
    );
  };

  return (
    <div ref={containerRef} className="relative p-3.5 sm:p-4">
      {/* Desktop SVG Connector Layer */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 hidden h-full w-full overflow-visible md:block"
      >
        {lines.map((line) => (
          <path
            key={line.id}
            d={line.d}
            fill="none"
            stroke={
              line.isActive
                ? "#D4D4D4"
                : line.isReviewed
                  ? "rgba(52, 211, 153, 0.4)"
                  : line.isLeaf
                    ? "#2E2E2E"
                    : "#383838"
            }
            strokeWidth={line.isActive ? 1.5 : 1.25}
          />
        ))}
      </svg>

      {/* Desktop 3-Column Horizontal LTR Tree */}
      <div className="hidden items-center gap-10 md:flex">
        {/* Root Goal Card */}
        <div
          ref={(el) => {
            nodeRefs.current.__root__ = el;
          }}
          className="relative z-10 w-[205px] shrink-0 rounded-[6px] border border-[#404040] bg-[#111111] px-3.5 py-3"
        >
          <div className="font-mono text-[9.5px] uppercase tracking-[0.08em] text-[#737373]">
            PR Goal
          </div>
          <div className="mt-1 text-[13.5px] font-semibold leading-snug text-[#F5F5F5]">
            {mindMap.goal}
          </div>
          {mindMap.sublabel ? (
            <div className="mt-1 font-mono text-[10.5px] text-[#A3A3A3]">{mindMap.sublabel}</div>
          ) : null}
        </div>

        {/* Branches + Leaves */}
        <div className="min-w-0 flex-1 space-y-2.5">
          {mindMap.branches.map((branch) => {
            const hasLeaves = Boolean(branch.leaves && branch.leaves.length > 0);
            return (
              <div
                key={branch.id}
                className="grid grid-cols-[minmax(200px,1.05fr)_minmax(180px,1fr)] items-center gap-x-9"
              >
                {renderBranchCard(branch, true)}

                {hasLeaves ? (
                  <div
                    ref={(el) => {
                      nodeRefs.current[`leaves-${branch.id}`] = el;
                    }}
                    className="relative z-10 flex flex-wrap items-center gap-1.5"
                  >
                    {branch.leaves?.map((leaf) => {
                      const isRisk = leaf.kind === "risk";
                      return (
                        <span
                          key={`${branch.id}-${leaf.label}`}
                          className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-1 font-mono text-[10.5px] leading-none ${
                            isRisk
                              ? "border-amber-500/30 bg-amber-500/[0.08] text-amber-200/90"
                              : "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3]"
                          }`}
                        >
                          {isRisk ? (
                            <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-amber-400" />
                          ) : null}
                          {leaf.label}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Mobile Stacked Indented List */}
      <div className="space-y-2.5 md:hidden">
        <div className="rounded-[6px] border border-[#404040] bg-[#111111] px-3 py-2.5">
          <div className="font-mono text-[9.5px] uppercase tracking-[0.08em] text-[#737373]">
            PR Goal
          </div>
          <div className="mt-0.5 text-[13px] font-semibold text-[#F5F5F5]">{mindMap.goal}</div>
          {mindMap.sublabel ? (
            <div className="mt-0.5 font-mono text-[10.5px] text-[#A3A3A3]">{mindMap.sublabel}</div>
          ) : null}
        </div>
        <div className="ml-2 space-y-2 border-l border-[#262626] pl-3">
          {mindMap.branches.map((branch) => (
            <div key={branch.id} className="space-y-1.5">
              {renderBranchCard(branch, false)}
              {branch.leaves && branch.leaves.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 pl-1">
                  {branch.leaves.map((leaf) => {
                    const isRisk = leaf.kind === "risk";
                    return (
                      <span
                        key={`${branch.id}-m-${leaf.label}`}
                        className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                          isRisk
                            ? "border-amber-500/30 bg-amber-500/[0.08] text-amber-200/90"
                            : "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3]"
                        }`}
                      >
                        {isRisk ? (
                          <AlertTriangle className="h-2.5 w-2.5 shrink-0 text-amber-400" />
                        ) : null}
                        {leaf.label}
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ArchitectureCanvas({
  architecture,
  pathById,
  pathStates,
  activePathId,
  onJumpToPath,
}: {
  architecture: PrArchitectureMap;
  pathById: Map<string, CriticalPath>;
  pathStates: Record<string, PathReviewState>;
  activePathId: string | null;
  onJumpToPath: (pathId: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const nodeRefs = useRef<Record<string, HTMLElement | null>>({});
  const [edges, setEdges] = useState<MeasuredArchEdge[]>([]);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const nodesByLayer = useMemo(() => {
    const grouped = new Map<string, ArchNode[]>();
    for (const layer of architecture.layers) {
      grouped.set(layer.id, []);
    }
    for (const node of architecture.nodes) {
      const bucket = grouped.get(node.layerId);
      if (bucket) {
        bucket.push(node);
      }
    }
    return grouped;
  }, [architecture.layers, architecture.nodes]);

  const recompute = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const cRect = container.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) {
      return;
    }

    const nextEdges: MeasuredArchEdge[] = [];

    for (let i = 0; i < architecture.edges.length; i += 1) {
      const edge = architecture.edges[i];
      if (!edge) {
        continue;
      }
      const fromEl = nodeRefs.current[edge.from];
      const toEl = nodeRefs.current[edge.to];
      if (!fromEl || !toEl) {
        continue;
      }

      const aRect = fromEl.getBoundingClientRect();
      const bRect = toEl.getBoundingClientRect();

      const aLeft = aRect.left - cRect.left;
      const aRight = aRect.right - cRect.left;
      const aTop = aRect.top - cRect.top;
      const aBottom = aRect.bottom - cRect.top;
      const aCenterX = (aLeft + aRight) / 2;
      const aCenterY = (aTop + aBottom) / 2;

      const bLeft = bRect.left - cRect.left;
      const bRight = bRect.right - cRect.left;
      const bTop = bRect.top - cRect.top;
      const bBottom = bRect.bottom - cRect.top;
      const bCenterX = (bLeft + bRight) / 2;
      const bCenterY = (bTop + bBottom) / 2;

      const sameColumn = Math.abs(aCenterX - bCenterX) < Math.max(aRect.width, bRect.width) * 0.45;

      let d: string;
      let mx: number;
      let my: number;

      if (sameColumn) {
        if (bCenterY >= aCenterY) {
          const x1 = aCenterX;
          const y1 = aBottom;
          const x2 = bCenterX;
          const y2 = bTop - 2;
          const dy = Math.max(10, (y2 - y1) * 0.45);
          d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
          mx = (x1 + x2) / 2;
          my = (y1 + y2) / 2;
        } else {
          const x1 = aCenterX;
          const y1 = aTop;
          const x2 = bCenterX;
          const y2 = bBottom + 2;
          const dy = Math.max(10, (y1 - y2) * 0.45);
          d = `M ${x1} ${y1} C ${x1} ${y1 - dy}, ${x2} ${y2 + dy}, ${x2} ${y2}`;
          mx = (x1 + x2) / 2;
          my = (y1 + y2) / 2;
        }
      } else if (bCenterX > aCenterX) {
        const x1 = aRight;
        const y1 = aCenterY;
        const x2 = bLeft - 2;
        const y2 = bCenterY;
        const dx = Math.max(20, (x2 - x1) * 0.48);
        d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        mx = (x1 + x2) / 2;
        my = (y1 + y2) / 2;
      } else {
        const x1 = aLeft;
        const y1 = aCenterY;
        const x2 = bRight + 2;
        const y2 = bCenterY;
        const dx = Math.max(20, (x1 - x2) * 0.45);
        const arcOffset = 22;
        d = `M ${x1} ${y1} C ${x1 - dx} ${y1 + arcOffset}, ${x2 + dx} ${y2 + arcOffset}, ${x2} ${y2}`;
        mx = (x1 + x2) / 2;
        my = (y1 + y2) / 2 + arcOffset * 0.75;
      }

      nextEdges.push({
        id: `${edge.from}->${edge.to}-${i}`,
        from: edge.from,
        to: edge.to,
        d,
        mx,
        my,
        label: edge.label,
        kind: edge.kind ?? "default",
      });
    }

    setEdges(nextEdges);
  }, [architecture.edges]);

  useLayoutEffect(() => {
    recompute();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    const ro = new ResizeObserver(() => {
      recompute();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [recompute, pathStates, activePathId]);

  const gridColsClass =
    architecture.layers.length <= 1
      ? "grid-cols-1"
      : architecture.layers.length === 2
        ? "grid-cols-1 md:grid-cols-2"
        : architecture.layers.length === 3
          ? "grid-cols-1 md:grid-cols-3"
          : "grid-cols-1 md:grid-cols-4";

  return (
    <div ref={containerRef} className="relative p-3.5 sm:p-4">
      {/* SVG Edge & Arrowhead Layer */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
      >
        <defs>
          <marker
            id="arch-arrow-default"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M 0 0.75 L 6.5 3.5 L 0 6.25 Z" fill="#525252" />
          </marker>
          <marker
            id="arch-arrow-default-hi"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M 0 0.75 L 6.5 3.5 L 0 6.25 Z" fill="#A3A3A3" />
          </marker>
          <marker
            id="arch-arrow-added"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M 0 0.75 L 6.5 3.5 L 0 6.25 Z" fill="#34d399" />
          </marker>
          <marker
            id="arch-arrow-removed"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M 0 0.75 L 6.5 3.5 L 0 6.25 Z" fill="#fb7185" />
          </marker>
        </defs>

        {edges.map((edge) => {
          const isIncident =
            hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId);
          const isDimmed = hoveredNodeId !== null && !isIncident;

          const stroke =
            edge.kind === "added"
              ? "#34d399"
              : edge.kind === "removed"
                ? "#fb7185"
                : isIncident
                  ? "#A3A3A3"
                  : "#525252";

          const markerEnd =
            edge.kind === "added"
              ? "url(#arch-arrow-added)"
              : edge.kind === "removed"
                ? "url(#arch-arrow-removed)"
                : isIncident
                  ? "url(#arch-arrow-default-hi)"
                  : "url(#arch-arrow-default)";

          return (
            <path
              key={edge.id}
              d={edge.d}
              fill="none"
              stroke={stroke}
              strokeWidth={isIncident ? 1.75 : 1.35}
              strokeDasharray={edge.kind === "removed" ? "4 3" : undefined}
              markerEnd={markerEnd}
              className={`transition-opacity duration-150 ${
                isDimmed ? "opacity-20" : "opacity-100"
              }`}
            />
          );
        })}
      </svg>

      {/* HTML Edge Midpoint Labels */}
      {edges.map((edge) => {
        if (!edge.label) {
          return null;
        }
        const isIncident =
          hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId);
        const isDimmed = hoveredNodeId !== null && !isIncident;
        return (
          <span
            key={`lbl-${edge.id}`}
            style={{ left: edge.mx, top: edge.my }}
            className={`pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[3px] border bg-[#0A0A0A]/95 px-1.5 py-0.5 font-mono text-[9.5px] leading-none transition-opacity duration-150 ${
              isIncident
                ? "border-[#525252] text-[#F5F5F5]"
                : edge.kind === "added"
                  ? "border-emerald-500/30 text-emerald-300/90"
                  : edge.kind === "removed"
                    ? "border-rose-500/30 text-rose-300/90"
                    : "border-[#262626] text-[#A3A3A3]"
            } ${isDimmed ? "opacity-20" : "opacity-100"}`}
          >
            {edge.label}
          </span>
        );
      })}

      {/* Swimlane Columns */}
      <div className={`grid ${gridColsClass} gap-x-10 gap-y-3`}>
        {architecture.layers.map((layer) => {
          const layerNodes = nodesByLayer.get(layer.id) ?? [];
          return (
            <div
              key={layer.id}
              className="flex flex-col gap-2.5 rounded-[6px] border border-[#1F1F1F] bg-[#0A0A0A] p-2.5"
            >
              <div className="px-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                {layer.label}
              </div>

              <div className="flex flex-1 flex-col justify-center gap-6">
                {layerNodes.map((node) => {
                  const linkedPath = node.pathId ? pathById.get(node.pathId) : undefined;
                  const isReviewed = Boolean(node.pathId && pathStates[node.pathId]?.reviewed);
                  const isActive = Boolean(node.pathId && activePathId === node.pathId);
                  const badge = archStatusBadge(node.status);

                  const cardClasses = `relative z-10 w-full rounded-[6px] border px-2.5 py-2 text-left transition-colors ${archStatusCardClasses(node.status)} ${
                    node.pathId ? "cursor-pointer hover:border-[#525252]" : ""
                  } ${isActive ? "ring-1 ring-[#F5F5F5]/60" : ""}`;

                  const inner = (
                    <>
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          {badge ? (
                            <span
                              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border font-mono text-[10px] font-semibold leading-none ${badge.classes}`}
                            >
                              {badge.symbol}
                            </span>
                          ) : null}
                          <span
                            className={`truncate text-[12px] font-medium ${
                              node.status === "removed"
                                ? "text-rose-200/80 line-through"
                                : "text-[#F5F5F5]"
                            }`}
                          >
                            {node.label}
                          </span>
                        </div>

                        {linkedPath ? (
                          <div className="flex shrink-0 items-center gap-1">
                            {isReviewed ? (
                              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                            ) : null}
                            <span
                              className={`rounded-[3px] border px-1 py-0.5 font-mono text-[9.5px] leading-none tabular-nums ${
                                isReviewed
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3]"
                              }`}
                            >
                              {formatOrder(linkedPath.order)}
                            </span>
                          </div>
                        ) : null}
                      </div>

                      {node.sublabel ? (
                        <div className="mt-1 truncate font-mono text-[10.5px] text-[#A3A3A3]">
                          {node.sublabel}
                        </div>
                      ) : null}

                      {node.replaces ? (
                        <div className="mt-1.5 truncate border-t border-[#262626]/80 pt-1 font-mono text-[10px] text-rose-300/70 line-through">
                          {node.replaces}
                        </div>
                      ) : null}
                    </>
                  );

                  if (node.pathId) {
                    const targetPathId = node.pathId;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        ref={(el) => {
                          nodeRefs.current[node.id] = el;
                        }}
                        onClick={() => onJumpToPath(targetPathId)}
                        onMouseEnter={() => setHoveredNodeId(node.id)}
                        onMouseLeave={() =>
                          setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                        }
                        className={cardClasses}
                      >
                        {inner}
                      </button>
                    );
                  }

                  return (
                    <article
                      key={node.id}
                      aria-label={node.label}
                      ref={(el) => {
                        nodeRefs.current[node.id] = el;
                      }}
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() =>
                        setHoveredNodeId((prev) => (prev === node.id ? null : prev))
                      }
                      className={cardClasses}
                    >
                      {inner}
                    </article>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface PrVisualMapPanelProps {
  visualMap: PrVisualMap;
  paths: CriticalPath[];
  pathStates: Record<string, PathReviewState>;
  activePathId: string | null;
  isOpen: boolean;
  onToggleOpen: () => void;
  onJumpToPath: (pathId: string) => void;
}

function PrVisualMapPanel({
  visualMap,
  paths,
  pathStates,
  activePathId,
  isOpen,
  onToggleOpen,
  onJumpToPath,
}: PrVisualMapPanelProps) {
  const hasArch = Boolean(visualMap.architecture);
  const hasMindMap = Boolean(visualMap.mindMap);

  const [activeView, setActiveView] = useState<"architecture" | "mindmap">(() => {
    if (visualMap.defaultView === "mindmap" && hasMindMap) {
      return "mindmap";
    }
    if (visualMap.defaultView === "architecture" && hasArch) {
      return "architecture";
    }
    return hasArch ? "architecture" : "mindmap";
  });

  const pathById = useMemo(() => {
    const map = new Map<string, CriticalPath>();
    for (const p of paths) {
      map.set(p.id, p);
    }
    return map;
  }, [paths]);

  if (!hasArch && !hasMindMap) {
    return null;
  }

  return (
    <section
      aria-label="PR Map"
      className="overflow-hidden rounded-[6px] border border-[#262626] bg-[#111111]"
    >
      {/* Compact Header Strip */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 ${
          isOpen ? "border-b border-[#262626]" : ""
        }`}
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            className="inline-flex items-center gap-1.5 text-left transition-colors hover:text-[#F5F5F5]"
          >
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#737373]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#737373]" />
            )}
            <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#A3A3A3]">
              PR Map
            </span>
          </button>

          {hasArch && hasMindMap ? (
            <div className="inline-flex items-center gap-0.5 rounded-[5px] border border-[#262626] bg-[#000000] p-0.5">
              {(
                [
                  { id: "architecture", label: "Architecture" },
                  { id: "mindmap", label: "Mind Map" },
                ] as const
              ).map((tab) => {
                const active = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveView(tab.id);
                      if (!isOpen) {
                        onToggleOpen();
                      }
                    }}
                    className={`rounded-[3px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-[#1C1C1C] text-[#F5F5F5] shadow-[inset_0_0_0_1px_#404040]"
                        : "text-[#737373] hover:text-[#D4D4D4]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          {activeView === "architecture" && hasArch ? (
            <div className="hidden items-center gap-2.5 font-mono text-[10px] text-[#737373] sm:inline-flex">
              <span className="inline-flex items-center gap-1">
                <span className="text-emerald-400">+</span> Added
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="text-amber-400">~</span> Mod
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="text-rose-400">−</span> Replaced
              </span>
            </div>
          ) : null}
          <kbd className="rounded-[3px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10px] text-[#A3A3A3]">
            m
          </kbd>
        </div>
      </div>

      {/* Interactive Canvas Body */}
      {isOpen ? (
        <div className="bg-[#050505]">
          {activeView === "architecture" && visualMap.architecture ? (
            <ArchitectureCanvas
              architecture={visualMap.architecture}
              pathById={pathById}
              pathStates={pathStates}
              activePathId={activePathId}
              onJumpToPath={onJumpToPath}
            />
          ) : visualMap.mindMap ? (
            <MindMapCanvas
              mindMap={visualMap.mindMap}
              pathById={pathById}
              pathStates={pathStates}
              activePathId={activePathId}
              onJumpToPath={onJumpToPath}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// =============================================================================
// Main Application
// =============================================================================

export default function App() {
  const data = PR_REVIEW_DATA;
  const sortedPaths = useMemo(
    () => [...data.criticalPaths].sort((a, b) => a.order - b.order),
    [data.criticalPaths],
  );
  const storageKey = useMemo(() => getStorageKey(data.pr), [data.pr]);
  const [storageAvailable] = useState<boolean>(() => probeLocalStorage());

  const [reviewState, setReviewState] = useState<PersistedReviewState>(() =>
    loadPersistedState(storageKey, data, storageAvailable),
  );
  const [filter, setFilter] = useState<FilterMode>("all");
  const [activePathId, setActivePathId] = useState<string | null>(sortedPaths[0]?.id ?? null);
  const [expandedReviewedIds, setExpandedReviewedIds] = useState<Set<string>>(() => new Set());
  const [openNoteIds, setOpenNoteIds] = useState<Set<string>>(() => new Set());
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState<boolean>(false);
  const [lowPriorityOpen, setLowPriorityOpen] = useState<boolean>(false);
  const [mapOpen, setMapOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "fallback">("idle");

  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const noteRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const sidebarItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const programmaticScrollLockRef = useRef<{ targetId: string; timeoutId: number } | null>(null);

  const registerSidebarItemRef = useCallback((id: string, el: HTMLButtonElement | null) => {
    sidebarItemRefs.current[id] = el;
  }, []);

  const clearScrollLock = useCallback(() => {
    const current = programmaticScrollLockRef.current;
    if (current) {
      window.clearTimeout(current.timeoutId);
      programmaticScrollLockRef.current = null;
    }
  }, []);

  // Persist review state safely
  useEffect(() => {
    if (!storageAvailable) {
      return;
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(reviewState));
    } catch {
      // Ignore quota / security errors gracefully
    }
  }, [reviewState, storageAvailable, storageKey]);

  const reviewedCount = useMemo(
    () => sortedPaths.filter((p) => reviewState.paths[p.id]?.reviewed).length,
    [sortedPaths, reviewState.paths],
  );
  const unreviewedCount = sortedPaths.length - reviewedCount;
  const highRiskCount = useMemo(
    () => sortedPaths.filter((p) => p.risk === "high").length,
    [sortedPaths],
  );

  const filteredPaths = useMemo(() => {
    if (filter === "unreviewed") {
      return sortedPaths.filter((p) => !reviewState.paths[p.id]?.reviewed);
    }
    if (filter === "high") {
      return sortedPaths.filter((p) => p.risk === "high");
    }
    return sortedPaths;
  }, [filter, sortedPaths, reviewState.paths]);

  const scrollToPath = useCallback(
    (id: string) => {
      clearScrollLock();
      const timeoutId = window.setTimeout(() => {
        programmaticScrollLockRef.current = null;
      }, SCROLL_LOCK_MAX_MS);
      programmaticScrollLockRef.current = { targetId: id, timeoutId };

      setActivePathId(id);
      setMobileDrawerOpen(false);
      const el = cardRefs.current[id];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
    [clearScrollLock],
  );

  const jumpFromMap = useCallback(
    (pathId: string) => {
      const isVisible = filteredPaths.some((p) => p.id === pathId);
      setExpandedReviewedIds((prev) => {
        if (prev.has(pathId)) {
          return prev;
        }
        const next = new Set(prev);
        next.add(pathId);
        return next;
      });
      if (!isVisible) {
        setFilter("all");
        window.requestAnimationFrame(() => {
          scrollToPath(pathId);
        });
      } else {
        scrollToPath(pathId);
      }
    },
    [filteredPaths, scrollToPath],
  );

  // Automatic scroll-spy with rAF throttling and programmatic scroll lock
  useEffect(() => {
    let rafId: number | null = null;

    const computeActivePath = () => {
      rafId = null;
      if (filteredPaths.length === 0) {
        return;
      }

      const lock = programmaticScrollLockRef.current;
      if (lock) {
        const targetEl = cardRefs.current[lock.targetId];
        if (targetEl && Math.abs(targetEl.getBoundingClientRect().top - 64) < 12) {
          clearScrollLock();
        } else {
          return;
        }
      }

      const atBottom =
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >=
          document.documentElement.scrollHeight - BOTTOM_THRESHOLD;

      let nextId: string | null = null;
      if (atBottom) {
        nextId = filteredPaths[filteredPaths.length - 1]?.id ?? null;
      } else {
        for (const path of filteredPaths) {
          const el = cardRefs.current[path.id];
          if (!el) {
            continue;
          }
          if (el.getBoundingClientRect().top <= ACTIVATION_OFFSET) {
            nextId = path.id;
          } else {
            break;
          }
        }
        if (!nextId) {
          nextId = filteredPaths[0]?.id ?? null;
        }
      }

      if (nextId) {
        setActivePathId((prev) => (prev === nextId ? prev : nextId));
      }
    };

    const scheduleUpdate = () => {
      if (rafId !== null) {
        return;
      }
      rafId = window.requestAnimationFrame(computeActivePath);
    };

    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    window.addEventListener("scrollend", clearScrollLock, { passive: true });
    window.addEventListener("wheel", clearScrollLock, { passive: true });
    window.addEventListener("touchstart", clearScrollLock, { passive: true });
    window.addEventListener("pointerdown", clearScrollLock, { passive: true });

    scheduleUpdate();

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      clearScrollLock();
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scrollend", clearScrollLock);
      window.removeEventListener("wheel", clearScrollLock);
      window.removeEventListener("touchstart", clearScrollLock);
      window.removeEventListener("pointerdown", clearScrollLock);
    };
  }, [filteredPaths, clearScrollLock]);

  // Keep active sidebar button scrolled into view
  useEffect(() => {
    if (activePathId) {
      sidebarItemRefs.current[activePathId]?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
  }, [activePathId]);

  const toggleReviewed = useCallback((id: string) => {
    setReviewState((prev) => {
      const current = prev.paths[id] ?? createDefaultPathState();
      return {
        ...prev,
        paths: {
          ...prev.paths,
          [id]: { ...current, reviewed: !current.reviewed },
        },
      };
    });
    setExpandedReviewedIds((prev) => {
      if (!prev.has(id)) {
        return prev;
      }
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const toggleReviewedExpansion = useCallback((id: string) => {
    setExpandedReviewedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const openAndFocusNote = useCallback((id: string) => {
    setExpandedReviewedIds((prev) => {
      if (prev.has(id)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setOpenNoteIds((prev) => {
      if (prev.has(id)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    window.requestAnimationFrame(() => {
      const textarea = noteRefs.current[id];
      if (textarea) {
        textarea.scrollIntoView({ behavior: "smooth", block: "center" });
        textarea.focus();
      }
    });
  }, []);

  const toggleWatchout = useCallback((pathId: string, wIndex: number) => {
    setReviewState((prev) => {
      const current = prev.paths[pathId] ?? createDefaultPathState();
      const exists = current.checkedWatchouts.includes(wIndex);
      const nextChecked = exists
        ? current.checkedWatchouts.filter((i) => i !== wIndex)
        : [...current.checkedWatchouts, wIndex];
      return {
        ...prev,
        paths: {
          ...prev.paths,
          [pathId]: { ...current, checkedWatchouts: nextChecked },
        },
      };
    });
  }, []);

  const updateNote = useCallback((pathId: string, note: string) => {
    setReviewState((prev) => {
      const current = prev.paths[pathId] ?? createDefaultPathState();
      return {
        ...prev,
        paths: {
          ...prev.paths,
          [pathId]: { ...current, note },
        },
      };
    });
  }, []);

  const updateStance = useCallback((pathId: string, stance: NoteStance) => {
    setReviewState((prev) => {
      const current = prev.paths[pathId] ?? createDefaultPathState();
      return {
        ...prev,
        paths: {
          ...prev.paths,
          [pathId]: { ...current, stance },
        },
      };
    });
  }, []);

  const updateVerdict = useCallback((verdict: ReviewVerdict) => {
    setReviewState((prev) => ({ ...prev, verdict }));
  }, []);

  const markdownExport = useMemo(
    () => generateReviewMarkdown(data, reviewState),
    [data, reviewState],
  );

  const handleCopyMarkdown = useCallback(async () => {
    const ok = await copyTextResilient(markdownExport);
    setCopyStatus(ok ? "copied" : "fallback");
    if (ok) {
      window.setTimeout(() => setCopyStatus("idle"), 2000);
    }
  }, [markdownExport]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExportModalOpen(false);
        setShortcutsModalOpen(false);
        setMobileDrawerOpen(false);
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }

      const key = event.key;
      if (key === "?") {
        event.preventDefault();
        setShortcutsModalOpen((prev) => !prev);
        return;
      }
      if (key === "c") {
        event.preventDefault();
        setCopyStatus("idle");
        setExportModalOpen(true);
        return;
      }
      if (key === "o") {
        event.preventDefault();
        window.open(data.pr.url, "_blank", "noopener,noreferrer");
        return;
      }
      if (key === "m" && (data.visualMap?.architecture || data.visualMap?.mindMap)) {
        event.preventDefault();
        setMapOpen((prev) => !prev);
        return;
      }

      if (filteredPaths.length === 0) {
        return;
      }

      const currentIdx = filteredPaths.findIndex((p) => p.id === activePathId);

      if (key === "j") {
        event.preventDefault();
        const nextIdx = currentIdx < 0 ? 0 : Math.min(filteredPaths.length - 1, currentIdx + 1);
        const nextPath = filteredPaths[nextIdx];
        if (nextPath) {
          scrollToPath(nextPath.id);
        }
        return;
      }

      if (key === "k") {
        event.preventDefault();
        const prevIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
        const prevPath = filteredPaths[prevIdx];
        if (prevPath) {
          scrollToPath(prevPath.id);
        }
        return;
      }

      const targetId = activePathId ?? filteredPaths[0]?.id;
      if (!targetId) {
        return;
      }

      if (key === "r") {
        event.preventDefault();
        toggleReviewed(targetId);
        return;
      }

      if (key === "n") {
        event.preventDefault();
        openAndFocusNote(targetId);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activePathId,
    data.pr.url,
    data.visualMap,
    filteredPaths,
    openAndFocusNote,
    scrollToPath,
    toggleReviewed,
  ]);

  const { pr, overview, lowPriorityFiles } = data;
  const shortSha = pr.headSha.slice(0, 7);

  return (
    <div className="min-h-screen bg-[#000000] text-[#D4D4D4] antialiased selection:bg-[#F5F5F5] selection:text-[#000000]">
      {/* Sticky Top Command Bar */}
      <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-2 border-b border-[#262626] bg-[#0A0A0A]/95 px-3 backdrop-blur-sm sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Open walkthrough index"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-[#262626] bg-[#111111] text-[#D4D4D4] transition-colors hover:border-[#404040] hover:text-[#F5F5F5] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[#262626] bg-[#111111] px-2 py-0.5 font-mono text-[12px] font-medium text-[#F5F5F5] tabular-nums">
              <GitPullRequest className="h-3.5 w-3.5 text-[#A3A3A3]" />#{pr.number}
            </span>
            <span className="truncate font-mono text-[12px] text-[#A3A3A3]">
              {pr.owner}/{pr.repo}
            </span>
            <span className="hidden shrink-0 rounded-[4px] border border-[#262626] bg-[#111111] px-1.5 py-0.5 font-mono text-[11px] text-[#737373] tabular-nums sm:inline-block">
              {shortSha}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <span className="hidden rounded-[4px] border border-[#262626] bg-[#111111] px-2 py-1 font-mono text-[11px] text-[#D4D4D4] tabular-nums sm:inline-flex">
            {reviewedCount} / {sortedPaths.length} reviewed
          </span>

          <button
            type="button"
            onClick={() => {
              setCopyStatus("idle");
              setExportModalOpen(true);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-[#404040] bg-[#161616] px-2.5 text-[12px] font-medium text-[#F5F5F5] transition-colors hover:border-[#737373] hover:bg-[#1F1F1F]"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Copy Review MD</span>
            <span className="sm:hidden">Export</span>
          </button>

          <a
            href={pr.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-[#262626] bg-[#111111] px-2.5 text-[12px] text-[#D4D4D4] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
          >
            <span className="hidden sm:inline">Open PR</span>
            <span className="sm:hidden">PR</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>

          <button
            type="button"
            onClick={() => setShortcutsModalOpen(true)}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-[#262626] bg-[#111111] text-[#A3A3A3] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileDrawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button
            type="button"
            aria-label="Close walkthrough index"
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/75 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex h-full w-64 max-w-[85vw] flex-col border-r border-[#262626] bg-[#0A0A0A]">
            <div className="flex h-12 items-center justify-between border-b border-[#262626] px-3">
              <span className="text-[12px] font-medium text-[#F5F5F5]">Walkthrough Index</span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close drawer"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[#262626] bg-[#111111] text-[#A3A3A3] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <SidebarContent
                paths={sortedPaths}
                filteredPaths={filteredPaths}
                pathStates={reviewState.paths}
                activePathId={activePathId}
                filter={filter}
                onFilterChange={setFilter}
                onSelectPath={scrollToPath}
                storageAvailable={storageAvailable}
                reviewedCount={reviewedCount}
                unreviewedCount={unreviewedCount}
                highRiskCount={highRiskCount}
              />
            </div>
          </aside>
        </div>
      ) : null}

      {/* Main Full-Bleed Layout */}
      <div className="flex w-full">
        {/* Sticky Desktop Left Sidebar */}
        <aside className="sticky top-12 hidden h-[calc(100vh-3rem)] w-60 shrink-0 border-r border-[#262626] bg-[#0A0A0A] lg:block xl:w-64">
          <SidebarContent
            paths={sortedPaths}
            filteredPaths={filteredPaths}
            pathStates={reviewState.paths}
            activePathId={activePathId}
            filter={filter}
            onFilterChange={setFilter}
            onSelectPath={scrollToPath}
            storageAvailable={storageAvailable}
            reviewedCount={reviewedCount}
            unreviewedCount={unreviewedCount}
            highRiskCount={highRiskCount}
            onRegisterItemRef={registerSidebarItemRef}
          />
        </aside>

        {/* Main Walkthrough Column */}
        <main className="min-w-0 flex-1 px-3 py-4 sm:px-4 lg:px-5 xl:px-6">
          <div className="mx-auto w-full max-w-[1360px] space-y-3.5">
            {/* Compact 1-Banner PR Header (~110px) */}
            <section className="rounded-[6px] border border-[#262626] bg-[#111111] p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono font-semibold text-[#F5F5F5] tabular-nums">
                    #{pr.number}
                  </span>
                  <span className="rounded-[4px] border border-[#404040] bg-[#1A1A1A] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#F5F5F5]">
                    {pr.state}
                  </span>
                  {pr.ciStatus ? (
                    <span
                      className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${
                        pr.ciStatus === "passing"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                          : pr.ciStatus === "failing"
                            ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                            : "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3]"
                      }`}
                    >
                      CI {pr.ciStatus}
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[#A3A3A3]">
                    <GitBranch className="h-3 w-3 text-[#737373]" />
                    <span className="text-[#D4D4D4]">{pr.baseBranch}</span>
                    <span className="text-[#737373]">←</span>
                    <span className="text-[#F5F5F5]">{pr.headBranch}</span>
                  </span>
                  <span className="text-[#737373]">
                    @{pr.author} ·{" "}
                    <span className="tabular-nums">{formatDateShort(pr.createdAt)}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] tabular-nums">
                  <span className="text-[#A3A3A3]">
                    <strong className="font-medium text-[#F5F5F5]">{pr.stats.filesChanged}</strong>{" "}
                    files
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#A3A3A3]">
                    <GitCommitHorizontal className="h-3 w-3 text-[#737373]" />
                    <strong className="font-medium text-[#F5F5F5]">{pr.stats.commits}</strong>
                  </span>
                  <span className="text-emerald-400">+{pr.stats.additions}</span>
                  <span className="text-rose-400">-{pr.stats.deletions}</span>
                </div>
              </div>

              <h1 className="mt-1.5 text-[16px] font-semibold leading-snug tracking-[-0.015em] text-[#F5F5F5] sm:text-[17px]">
                {pr.title}
              </h1>

              <p className="mt-1 text-[13px] leading-snug text-[#D4D4D4]">{overview.tldr}</p>

              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#A3A3A3]">
                <span>
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#737373]">
                    Blast radius:{" "}
                  </span>
                  <span className="text-[#D4D4D4]">{overview.blastRadius}</span>
                </span>
                {overview.verdictHint ? (
                  <>
                    <span className="text-[#404040]">·</span>
                    <span>
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[#737373]">
                        Focus:{" "}
                      </span>
                      <span className="text-[#D4D4D4]">{overview.verdictHint}</span>
                    </span>
                  </>
                ) : null}
              </div>

              {(overview.bullets && overview.bullets.length > 0) ||
              (overview.hotspots && overview.hotspots.length > 0) ? (
                <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[#262626] pt-3 md:grid-cols-2">
                  {overview.bullets && overview.bullets.length > 0 ? (
                    <div className="min-w-0">
                      <div className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                        Summary of Changes
                      </div>
                      <ul className="space-y-1">
                        {overview.bullets.map((bullet, idx) => (
                          <li
                            key={`bullet-${idx}`}
                            className="flex items-start gap-2 text-[12.5px] leading-snug text-[#D4D4D4]"
                          >
                            <span
                              aria-hidden="true"
                              className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#737373]"
                            />
                            <span>{bullet}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {overview.hotspots && overview.hotspots.length > 0 ? (
                    <div className="min-w-0">
                      <div className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-amber-300/90">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        <span>Human Review Hotspots</span>
                      </div>
                      <div className="space-y-1.5">
                        {overview.hotspots.map((hotspot) => {
                          const linkedPath = hotspot.pathId
                            ? sortedPaths.find((p) => p.id === hotspot.pathId)
                            : undefined;
                          const isClickable = Boolean(linkedPath);
                          const Wrapper = isClickable ? "button" : "div";
                          return (
                            <Wrapper
                              key={hotspot.id}
                              {...(isClickable
                                ? {
                                    type: "button" as const,
                                    onClick: () => {
                                      if (hotspot.pathId) {
                                        jumpFromMap(hotspot.pathId);
                                      }
                                    },
                                  }
                                : {})}
                              className={`flex w-full items-start gap-2 rounded-[4px] border px-2.5 py-1.5 text-left transition-colors ${
                                hotspot.risk === "high"
                                  ? "border-rose-500/25 bg-rose-500/[0.04]"
                                  : hotspot.risk === "medium"
                                    ? "border-amber-500/25 bg-amber-500/[0.04]"
                                    : "border-[#262626] bg-[#0A0A0A]"
                              } ${isClickable ? "cursor-pointer hover:border-[#525252] hover:bg-[#161616]" : ""}`}
                            >
                              <span
                                className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${riskDotClass(hotspot.risk)}`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate text-[12px] font-medium text-[#F5F5F5]">
                                    {hotspot.title}
                                  </span>
                                  {linkedPath ? (
                                    <span className="shrink-0 rounded-[3px] border border-[#262626] bg-[#141414] px-1 py-0.5 font-mono text-[9.5px] tabular-nums text-[#A3A3A3]">
                                      {formatOrder(linkedPath.order)} ↗
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 text-[11.5px] leading-snug text-[#A3A3A3]">
                                  {hotspot.reason}
                                </p>
                              </div>
                            </Wrapper>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            {/* Interactive PR Map (Architecture / Mind Map) */}
            {data.visualMap && (data.visualMap.architecture || data.visualMap.mindMap) ? (
              <PrVisualMapPanel
                visualMap={data.visualMap}
                paths={sortedPaths}
                pathStates={reviewState.paths}
                activePathId={activePathId}
                isOpen={mapOpen}
                onToggleOpen={() => setMapOpen((prev) => !prev)}
                onJumpToPath={jumpFromMap}
              />
            ) : null}

            {/* Ordered Critical Path Cards */}
            <section aria-labelledby="critical-paths-heading" className="space-y-3.5">
              <div className="flex items-center justify-between px-0.5">
                <h2
                  id="critical-paths-heading"
                  className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]"
                >
                  Critical Walkthrough Paths
                </h2>
                <span className="font-mono text-[11px] text-[#737373] tabular-nums">
                  {filteredPaths.length} of {sortedPaths.length}
                </span>
              </div>

              {filteredPaths.length === 0 ? (
                <div className="rounded-[6px] border border-dashed border-[#262626] bg-[#0A0A0A] p-8 text-center">
                  <p className="text-[13px] text-[#A3A3A3]">
                    No critical paths match the current filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => setFilter("all")}
                    className="mt-3 rounded-[4px] border border-[#404040] bg-[#111111] px-3 py-1.5 text-[12px] text-[#F5F5F5] hover:bg-[#1A1A1A]"
                  >
                    Show all paths
                  </button>
                </div>
              ) : (
                filteredPaths.map((path) => {
                  const pState = reviewState.paths[path.id] ?? createDefaultPathState();
                  const isActive = activePathId === path.id;
                  const isCollapsedReviewed = pState.reviewed && !expandedReviewedIds.has(path.id);
                  const noteOpen = openNoteIds.has(path.id) || pState.note.length > 0;

                  return (
                    <article
                      key={path.id}
                      id={path.id}
                      ref={(el) => {
                        cardRefs.current[path.id] = el;
                      }}
                      onClick={() => setActivePathId(path.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.target === e.currentTarget) {
                          setActivePathId(path.id);
                        }
                      }}
                      className={`scroll-mt-16 overflow-hidden rounded-[6px] border transition-colors ${
                        isCollapsedReviewed ? "bg-[#0E1411]" : "bg-[#111111]"
                      } ${
                        isActive
                          ? "border-[#525252] shadow-[inset_2px_0_0_0_#F5F5F5]"
                          : isCollapsedReviewed
                            ? "border-emerald-500/25"
                            : "border-[#262626]"
                      }`}
                    >
                      {isCollapsedReviewed ? (
                        /* Collapsed Reviewed Summary Bar */
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActivePathId(path.id);
                              toggleReviewedExpansion(path.id);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <ChevronRight className="h-4 w-4 shrink-0 text-emerald-400/80" />
                            <span className="rounded-[4px] border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300 tabular-nums">
                              {formatOrder(path.order)}
                            </span>
                            <h3 className="truncate text-[14px] font-medium text-[#D4D4D4]">
                              {path.title}
                            </h3>
                            <span
                              className={`hidden shrink-0 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] sm:inline-block ${riskPillClasses(path.risk)}`}
                            >
                              {riskShortLabel(path.risk)}
                            </span>
                            <span className="hidden shrink-0 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10.5px] text-[#737373] md:inline-block">
                              {path.category}
                            </span>
                            {pState.note.trim() ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 text-[10.5px] text-[#A3A3A3]">
                                <MessageSquare className="h-3 w-3" />
                                {pState.stance}
                              </span>
                            ) : null}
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleReviewed(path.id);
                            }}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[12px] font-medium text-emerald-200 transition-colors hover:bg-emerald-500/20"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            Reviewed
                          </button>
                        </div>
                      ) : (
                        <>
                          {/* Expanded Card Header (no flex-wrap on outer row) */}
                          <div className="flex items-start justify-between gap-3 border-b border-[#262626] px-4 py-2.5">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                {pState.reviewed ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleReviewedExpansion(path.id);
                                    }}
                                    aria-label="Collapse reviewed path"
                                    title="Collapse reviewed path"
                                    className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-emerald-400 hover:bg-emerald-500/10"
                                  >
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </button>
                                ) : null}
                                <span className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#F5F5F5] tabular-nums">
                                  {formatOrder(path.order)}
                                </span>
                                <h3 className="text-[14.5px] font-semibold text-[#F5F5F5]">
                                  {path.title}
                                </h3>
                                <span
                                  className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${riskPillClasses(path.risk)}`}
                                >
                                  {riskShortLabel(path.risk)}
                                </span>
                                <span className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[10.5px] text-[#A3A3A3]">
                                  {path.category}
                                </span>
                              </div>

                              {/* Inline File Chips */}
                              {path.files.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {path.files.map((file) => (
                                    <a
                                      key={file.path}
                                      href={file.githubDiffUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={file.path}
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[11px] text-[#D4D4D4] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
                                    >
                                      <span
                                        className={`inline-flex h-4 w-4 items-center justify-center rounded-[3px] border text-[9.5px] font-semibold ${fileStatusClasses(file.status)}`}
                                      >
                                        {file.status}
                                      </span>
                                      <span className="max-w-[200px] truncate">
                                        {fileBasename(file.path)}
                                      </span>
                                      <span className="text-emerald-400 tabular-nums">
                                        +{file.additions}
                                      </span>
                                      <span className="text-rose-400 tabular-nums">
                                        -{file.deletions}
                                      </span>
                                      <ArrowUpRight className="h-3 w-3 text-[#737373]" />
                                    </a>
                                  ))}
                                </div>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleReviewed(path.id);
                              }}
                              className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                                pState.reviewed
                                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20"
                                  : "border-[#404040] bg-[#0A0A0A] text-[#D4D4D4] hover:border-[#737373] hover:text-[#F5F5F5]"
                              }`}
                            >
                              {pState.reviewed ? (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                  Reviewed
                                </>
                              ) : (
                                <>
                                  <Circle className="h-3.5 w-3.5 text-[#737373]" />
                                  Mark Reviewed
                                </>
                              )}
                            </button>
                          </div>

                          {/* Code-First Card Body */}
                          <div className="space-y-3 p-4">
                            {/* 1. 1-line Intent */}
                            <p className="text-[13px] leading-snug text-[#D4D4D4]">{path.intent}</p>

                            {/* 2. Compact Watchouts Strip */}
                            {path.watchouts.length > 0 ? (
                              <div className="divide-y divide-[#1F1F1F] overflow-hidden rounded-[6px] border border-[#262626] bg-[#0A0A0A]">
                                {path.watchouts.map((watchout, wIdx) => {
                                  const isCheckable = watchout.checkable !== false;
                                  const checked =
                                    isCheckable && pState.checkedWatchouts.includes(wIdx);

                                  if (isCheckable) {
                                    return (
                                      <label
                                        key={`${watchout.tag}-${watchout.finding}`}
                                        className="flex cursor-pointer items-start gap-2 px-2.5 py-1.5 text-[12.5px] transition-colors hover:bg-[#111111]"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleWatchout(path.id, wIdx)}
                                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#F5F5F5]"
                                        />
                                        <span
                                          className={`mt-0.5 shrink-0 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase leading-none tracking-[0.04em] ${riskPillClasses(watchout.severity)}`}
                                        >
                                          {watchout.tag}
                                        </span>
                                        <span
                                          className={
                                            checked
                                              ? "text-[#737373] line-through"
                                              : "text-[#D4D4D4]"
                                          }
                                        >
                                          {watchout.finding}
                                        </span>
                                      </label>
                                    );
                                  }

                                  return (
                                    <div
                                      key={`${watchout.tag}-${watchout.finding}`}
                                      className="flex items-start gap-2 px-2.5 py-1.5 text-[12.5px]"
                                    >
                                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737373]" />
                                      <span
                                        className={`mt-0.5 shrink-0 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase leading-none tracking-[0.04em] ${riskPillClasses(watchout.severity)}`}
                                      >
                                        {watchout.tag}
                                      </span>
                                      <span className="text-[#D4D4D4]">{watchout.finding}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : null}

                            {/* 3. Diff Snippets */}
                            {path.snippets.length > 0 ? (
                              <div className="space-y-2.5">
                                {path.snippets.map((snippet) => (
                                  <DiffSnippetBlock key={snippet.id} snippet={snippet} />
                                ))}
                              </div>
                            ) : null}

                            {/* 4. Collapsed / Inline Reviewer Note */}
                            <div className="border-t border-[#1F1F1F] pt-2.5">
                              {noteOpen ? (
                                <div>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <label
                                      htmlFor={`note-${path.id}`}
                                      className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]"
                                    >
                                      <MessageSquare className="h-3 w-3" />
                                      Reviewer Note
                                    </label>
                                    <div className="flex items-center gap-1">
                                      {STANCES.map((stance) => (
                                        <button
                                          key={stance}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            updateStance(path.id, stance);
                                          }}
                                          className={`rounded-[4px] border px-2 py-0.5 text-[11px] font-medium transition-colors ${stanceClasses(stance, pState.stance === stance)}`}
                                        >
                                          {stance}
                                        </button>
                                      ))}
                                      {pState.note.trim().length === 0 ? (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenNoteIds((prev) => {
                                              const next = new Set(prev);
                                              next.delete(path.id);
                                              return next;
                                            });
                                          }}
                                          aria-label="Hide empty note"
                                          className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[#737373] hover:text-[#D4D4D4]"
                                        >
                                          <X className="h-3.5 w-3.5" />
                                        </button>
                                      ) : null}
                                    </div>
                                  </div>
                                  <textarea
                                    id={`note-${path.id}`}
                                    ref={(el) => {
                                      noteRefs.current[path.id] = el;
                                    }}
                                    rows={2}
                                    value={pState.note}
                                    onChange={(e) => updateNote(path.id, e.target.value)}
                                    placeholder="Capture observations, questions, or blockers (included in Markdown export)..."
                                    className="mt-1.5 w-full resize-y rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2.5 py-1.5 text-[12.5px] text-[#F5F5F5] placeholder-[#525252] outline-none transition-colors focus:border-[#525252]"
                                  />
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActivePathId(path.id);
                                    openAndFocusNote(path.id);
                                  }}
                                  className="inline-flex items-center gap-1 text-[12px] text-[#737373] transition-colors hover:text-[#D4D4D4]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  Add note (n)
                                </button>
                              )}
                            </div>
                          </div>
                        </>
                      )}
                    </article>
                  );
                })
              )}
            </section>

            {/* Collapsed Low-Priority / Filtered Files Ledger */}
            {lowPriorityFiles && lowPriorityFiles.length > 0 ? (
              <section className="overflow-hidden rounded-[6px] border border-[#262626] bg-[#111111]">
                <button
                  type="button"
                  onClick={() => setLowPriorityOpen((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#161616]"
                >
                  <div className="flex items-center gap-2">
                    {lowPriorityOpen ? (
                      <ChevronDown className="h-4 w-4 text-[#737373]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#737373]" />
                    )}
                    <span className="text-[13px] font-medium text-[#F5F5F5]">
                      Low-Priority &amp; Supporting Files
                    </span>
                    <span className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[11px] text-[#A3A3A3] tabular-nums">
                      {lowPriorityFiles.length}
                    </span>
                  </div>
                  <span className="text-[11px] text-[#737373]">
                    {lowPriorityOpen ? "Hide" : "Expand"}
                  </span>
                </button>

                {lowPriorityOpen ? (
                  <div className="divide-y divide-[#1F1F1F] border-t border-[#262626] bg-[#0A0A0A]">
                    {lowPriorityFiles.map((file) => (
                      <div
                        key={file.path}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[12px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border font-mono text-[9.5px] font-semibold ${fileStatusClasses(file.status)}`}
                            >
                              {file.status}
                            </span>
                            <span className="truncate font-mono text-[#D4D4D4]">{file.path}</span>
                          </div>
                          <p className="mt-0.5 pl-6 text-[11.5px] text-[#737373]">{file.reason}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px] tabular-nums">
                          <span className="text-emerald-400">+{file.additions}</span>
                          <span className="text-rose-400">-{file.deletions}</span>
                          <a
                            href={file.githubDiffUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 text-[#A3A3A3] hover:text-[#F5F5F5]"
                          >
                            Diff
                            <ArrowUpRight className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
        </main>
      </div>

      {/* Copy Review Markdown Modal */}
      {exportModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close export modal"
            onClick={() => setExportModalOpen(false)}
            className="fixed inset-0 bg-black/80 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-modal-title"
            className="relative z-10 flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-[6px] border border-[#404040] bg-[#111111]"
          >
            <div className="flex items-center justify-between border-b border-[#262626] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <ClipboardCopy className="h-4 w-4 text-[#A3A3A3]" />
                <h2 id="export-modal-title" className="text-[14px] font-semibold text-[#F5F5F5]">
                  Export PR Review Markdown
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                aria-label="Close"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[#262626] bg-[#0A0A0A] text-[#A3A3A3] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5">
              {/* Verdict Selector */}
              <div>
                <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                  Review Verdict
                </span>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {VERDICTS.map((verdict) => {
                    const active = reviewState.verdict === verdict;
                    return (
                      <button
                        key={verdict}
                        type="button"
                        onClick={() => updateVerdict(verdict)}
                        className={`rounded-[4px] border px-3 py-2 text-[12px] font-medium transition-colors ${
                          active
                            ? verdict === "Approve"
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                              : verdict === "Request Changes"
                                ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                                : "border-[#F5F5F5]/40 bg-[#1F1F1F] text-[#F5F5F5]"
                            : "border-[#262626] bg-[#0A0A0A] text-[#A3A3A3] hover:border-[#404040] hover:text-[#F5F5F5]"
                        }`}
                      >
                        {verdict}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Read-only Markdown Preview / Fallback */}
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="markdown-export-textarea"
                    className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]"
                  >
                    Generated Markdown
                  </label>
                  {copyStatus === "fallback" ? (
                    <span className="text-[11px] text-amber-300">
                      Clipboard blocked — select &amp; copy below
                    </span>
                  ) : null}
                </div>
                <textarea
                  id="markdown-export-textarea"
                  readOnly
                  rows={14}
                  value={markdownExport}
                  onFocus={(e) => e.currentTarget.select()}
                  className="mt-2 w-full rounded-[4px] border border-[#262626] bg-[#0A0A0A] p-3 font-mono text-[12px] leading-relaxed text-[#D4D4D4] outline-none focus:border-[#525252]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#262626] bg-[#0A0A0A] px-5 py-3">
              <a
                href={pr.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[12px] text-[#A3A3A3] hover:text-[#F5F5F5]"
              >
                Open PR on GitHub
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  className="rounded-[4px] border border-[#262626] bg-[#111111] px-3 py-1.5 text-[12px] text-[#A3A3A3] hover:border-[#404040] hover:text-[#F5F5F5]"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-[#F5F5F5]/20 bg-[#F5F5F5] px-3.5 py-1.5 text-[12px] font-medium text-[#000000] transition-colors hover:bg-[#D4D4D4]"
                >
                  {copyStatus === "copied" ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied to Clipboard
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy Markdown
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Keyboard Shortcuts Modal */}
      {shortcutsModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close shortcuts modal"
            onClick={() => setShortcutsModalOpen(false)}
            className="fixed inset-0 bg-black/80 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-modal-title"
            className="relative z-10 w-full max-w-md overflow-hidden rounded-[6px] border border-[#404040] bg-[#111111]"
          >
            <div className="flex items-center justify-between border-b border-[#262626] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Keyboard className="h-4 w-4 text-[#A3A3A3]" />
                <h2 id="shortcuts-modal-title" className="text-[14px] font-semibold text-[#F5F5F5]">
                  Keyboard Shortcuts
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShortcutsModalOpen(false)}
                aria-label="Close"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[#262626] bg-[#0A0A0A] text-[#A3A3A3] hover:text-[#F5F5F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-[#1F1F1F] p-5 text-[12.5px]">
              {[
                { key: "j / k", desc: "Jump to next / previous critical path" },
                { key: "r", desc: "Toggle reviewed state on active path" },
                { key: "n", desc: "Open & focus reviewer note on active path" },
                { key: "m", desc: "Toggle PR Map panel" },
                { key: "o", desc: "Open Pull Request on GitHub" },
                { key: "c", desc: "Open Copy Review Markdown modal" },
                { key: "?", desc: "Toggle this shortcuts reference" },
                { key: "Esc", desc: "Close active modal or mobile drawer" },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between py-2.5">
                  <span className="text-[#D4D4D4]">{item.desc}</span>
                  <kbd className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[11px] text-[#F5F5F5]">
                    {item.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
