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
  Layers,
  Menu,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// =============================================================================
// Schema Types
// =============================================================================

export type RiskLevel = "high" | "medium" | "low";
export type FileStatus = "A" | "M" | "D" | "R";
export type DiffLineType = "context" | "add" | "del" | "hunk";
export type NoteStance = "Note" | "Question" | "Blocker" | "Nit";
export type ReviewVerdict = "Comment" | "Approve" | "Request Changes";
export type FilterMode = "all" | "unreviewed" | "high";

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

export interface ExecutiveSummary {
  tldr: string;
  recommendedFocus: string;
  keyChanges: string[];
  nonGoals?: string[];
}

export interface ArchitectureCallout {
  id: string;
  title: string;
  severity: RiskLevel;
  scope: string;
  detail: string;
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
  summary: string;
  whyItMatters: string;
  aiWatchouts: string[];
  files: TouchedFile[];
  snippets: DiffSnippet[];
  reviewQuestions: string[];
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
  executiveSummary: ExecutiveSummary;
  architectureCallouts: ArchitectureCallout[];
  criticalPaths: CriticalPath[];
  lowPriorityFiles?: LowPriorityFile[];
}

interface PathReviewState {
  reviewed: boolean;
  checkedQuestions: number[];
  note: string;
  stance: NoteStance;
}

interface PersistedReviewState {
  version: 1;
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
  executiveSummary: {
    tldr: "Replaces the fire-and-forget webhook dispatcher with a Postgres-backed claim loop using SKIP LOCKED, deterministic idempotency keys, and capped exponential backoff with dead-letter promotion after 8 attempts.",
    recommendedFocus:
      "Start with the SQL claim query and lease timeout semantics in Path 01, then verify signature header stability across retries in Path 02 before checking migration lock safety in Path 03.",
    keyChanges: [
      "Introduces `webhook_deliveries` lease columns (`locked_until`, `attempt_count`, `idempotency_key`) with a partial index on pending rows.",
      "Moves outbound HTTP delivery into a bounded concurrency worker with per-attempt `AbortController` timeouts and HMAC-SHA256 replay-safe timestamps.",
      "Adds dead-letter transition and structured metrics counters without blocking the main API request path.",
    ],
    nonGoals: [
      "Multi-region webhook fan-out or tenant-configurable retry curves (tracked in #491).",
      "Backfilling historical `webhook_events` rows created before this migration.",
    ],
  },
  architectureCallouts: [
    {
      id: "arch-lease-clock",
      title: "Lease expiry vs. HTTP timeout window",
      severity: "high",
      scope: "worker/claim-loop",
      detail:
        "Row lease duration is 45s while the outbound fetch timeout is 30s. If GC pauses or post-response DB writes exceed 15s, a second worker can claim the same delivery and trigger duplicate external POSTs.",
    },
    {
      id: "arch-partial-index",
      title: "Concurrent index creation on hot table",
      severity: "medium",
      scope: "db/migrations",
      detail:
        "Migration uses `CREATE INDEX CONCURRENTLY` outside a transaction block. Verify the migration runner honors the `-- no-transaction` pragma in staging and production.",
    },
    {
      id: "arch-hmac-retry",
      title: "Signature timestamp re-minted per attempt",
      severity: "low",
      scope: "webhooks/signer",
      detail:
        "Each retry re-signs with the current epoch timestamp while preserving `X-Ledger-Delivery-Id`, avoiding false 5-minute replay rejections on delayed retries.",
    },
  ],
  criticalPaths: [
    {
      id: "path-claim-loop",
      order: 1,
      title: "Transactional Row Claiming & Lease Recovery",
      risk: "high",
      category: "db / concurrency",
      summary:
        "Claims up to `batchSize` eligible deliveries in a single `UPDATE ... FROM (SELECT ... FOR UPDATE SKIP LOCKED)` statement and stamps `locked_until` so crashed workers do not wedge rows forever.",
      whyItMatters:
        "This query runs on every poll tick across all worker replicas. A wrong predicate or missing index turns into a full-table scan or causes double-delivery under load.",
      aiWatchouts: [
        "Confirm `locked_until IS NULL OR locked_until < NOW()` matches the partial index predicate exactly; otherwise Postgres falls back to a sequential scan.",
        "Check whether `attempt_count` is incremented on claim vs. on failure—incrementing on claim means crashed workers burn an attempt, which is safer against poison pills.",
        "Ensure `RETURNING` projections do not serialize large JSON payloads unnecessarily when only IDs and headers are needed.",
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
          lineRange: "L28–L54",
          caption: "Atomic batch claim using FOR UPDATE SKIP LOCKED with 45s lease window",
          githubUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-claim-deliveriesR28",
          lines: [
            {
              type: "hunk",
              content: "@@ -0,0 +28,24 @@ export async function claimPendingDeliveries(",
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
      reviewQuestions: [
        "Is the 15s headroom between fetch timeout (30s) and lease duration (45s) sufficient under DB failover?",
        "Should `status = 'dead_letter'` transition happen inside `markDeliveryFailed` when `attempt_count >= MAX_ATTEMPTS`?",
      ],
    },
    {
      id: "path-backoff-signer",
      order: 2,
      title: "Bounded Backoff, HTTP Timeout & Replay-Safe Signing",
      risk: "medium",
      category: "runtime / http",
      summary:
        "Dispatches claimed rows with a strict 30s `AbortSignal.timeout`, treats 429 and 5xx as retryable while failing fast on 4xx (except 408/429), and re-signs each attempt with a fresh timestamp.",
      whyItMatters:
        "Misclassifying 4xx errors causes retry storms against broken tenant endpoints, while reusing stale signatures breaks receivers enforcing 5-minute replay windows.",
      aiWatchouts: [
        "Verify `Retry-After` header parsing caps tenant-supplied delays so a malicious endpoint cannot schedule a retry 10 years in the future.",
        "Confirm response bodies are drained or cancelled (`res.body?.cancel()`) to prevent socket leaks in Node 22 undici.",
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
          lineRange: "L71–L96",
          caption: "Retry classification and jittered exponential backoff calculation",
          githubUrl:
            "https://github.com/acme-labs/ledger-core/pull/482/files#diff-dispatch-httpR71",
          lines: [
            {
              type: "hunk",
              content: "@@ -68,12 +71,22 @@ export function computeNextRetryDelayMs(",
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
      reviewQuestions: [
        "Should 3xx redirects be disabled (`redirect: 'manual'`) to prevent SSRF redirect chains?",
      ],
    },
    {
      id: "path-migration",
      order: 3,
      title: "Zero-Downtime Migration & Partial Index",
      risk: "low",
      category: "db / schema",
      summary:
        "Adds nullable `locked_until`, `idempotency_key`, and `attempt_count DEFAULT 0 NOT NULL` columns alongside a concurrent partial index scoped to pending deliveries.",
      whyItMatters:
        "Postgres 11+ handles `ADD COLUMN ... DEFAULT 0 NOT NULL` as metadata-only, so table rewrites are avoided, while the partial index keeps index bloat bounded as delivered rows age out.",
      aiWatchouts: [
        "Double-check that `idempotency_key` uniqueness is scoped per `(tenant_id, idempotency_key)` rather than globally across tenants.",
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
          lineRange: "L1–L16",
          caption: "Metadata-only columns + concurrent partial index",
          githubUrl: "https://github.com/acme-labs/ledger-core/pull/482/files#diff-migrationR1",
          lines: [
            {
              type: "hunk",
              content: "@@ -0,0 +1,16 @@",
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
      reviewQuestions: [
        "Does the rollback script drop `idx_webhook_deliveries_claimable` concurrently as well?",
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
const COLLAPSE_LINE_THRESHOLD = 16;

function createDefaultPathState(): PathReviewState {
  return {
    reviewed: false,
    checkedQuestions: [],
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
    version: 1,
    verdict: "Comment",
    paths,
  };
}

function getStorageKey(pr: PrMeta): string {
  return `arti:pr-review:v1:${pr.url}@${pr.headSha}`;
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
    if (parsed.version !== 1 || typeof parsed.paths !== "object" || parsed.paths === null) {
      return fallback;
    }
    const mergedPaths: Record<string, PathReviewState> = {};
    for (const path of data.criticalPaths) {
      const saved = parsed.paths[path.id];
      if (saved && typeof saved === "object") {
        mergedPaths[path.id] = {
          reviewed: Boolean(saved.reviewed),
          checkedQuestions: Array.isArray(saved.checkedQuestions)
            ? saved.checkedQuestions.filter((n): n is number => typeof n === "number")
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
      version: 1,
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

  const openQuestions: string[] = [];
  for (const path of criticalPaths) {
    const checked = new Set(state.paths[path.id]?.checkedQuestions ?? []);
    path.reviewQuestions.forEach((q, idx) => {
      if (!checked.has(idx)) {
        openQuestions.push(`- [ ] (${formatOrder(path.order)} · ${path.title}) ${q}`);
      }
    });
  }

  if (openQuestions.length > 0) {
    lines.push("### Open Review Questions", "", ...openQuestions, "");
  }

  lines.push("### Critical Path Checklist", "");
  for (const path of criticalPaths) {
    const done = state.paths[path.id]?.reviewed ? "x" : " ";
    lines.push(
      `- [${done}] **${formatOrder(path.order)}. ${path.title}** (\`${path.risk}\` · \`${path.category}\`)`,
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

  const visibleLines = collapsed ? snippet.lines.slice(0, 10) : snippet.lines;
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] bg-[#111111] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#737373]" />
          <span className="truncate font-mono text-[12px] text-[#F5F5F5]">{snippet.filePath}</span>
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
              onClick={() => setCollapsed((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-1 text-[11px] text-[#A3A3A3] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
            >
              {collapsed ? (
                <>
                  <ChevronRight className="h-3 w-3" />
                  Expand ({snippet.lines.length} lines)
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
            onClick={handleCopySnippet}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-1 text-[11px] text-[#A3A3A3] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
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
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-1 text-[11px] text-[#D4D4D4] transition-colors hover:border-[#404040] hover:text-[#F5F5F5]"
          >
            View on GitHub
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      </div>

      {snippet.caption ? (
        <div className="border-b border-[#262626] bg-[#0D0D0D] px-3 py-1.5 text-[12px] text-[#A3A3A3]">
          {snippet.caption}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[12px] leading-[1.55]">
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
                  <td className="w-10 select-none border-r border-[#1F1F1F] px-2 py-0.5 text-right text-[11px] text-[#525252] tabular-nums">
                    {line.type === "hunk" ? "…" : (line.oldLine ?? "")}
                  </td>
                  <td className="w-10 select-none border-r border-[#1F1F1F] px-2 py-0.5 text-right text-[11px] text-[#525252] tabular-nums">
                    {line.type === "hunk" ? "…" : (line.newLine ?? "")}
                  </td>
                  <td
                    className={`w-6 select-none px-1.5 py-0.5 text-center font-semibold ${markerColor}`}
                  >
                    {marker}
                  </td>
                  <td className={`whitespace-pre pr-4 py-0.5 ${textColor}`}>{line.content}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {collapsed && hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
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
}: SidebarContentProps) {
  const total = paths.length;
  const pct = total === 0 ? 0 : Math.round((reviewedCount / total) * 100);

  return (
    <div className="flex h-full flex-col">
      {/* Progress Header */}
      <div className="border-b border-[#262626] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
            Walkthrough Progress
          </span>
          <span className="rounded-[4px] border border-[#262626] bg-[#111111] px-1.5 py-0.5 text-[10px] text-[#A3A3A3]">
            {storageAvailable ? "Saved locally" : "Session only"}
          </span>
        </div>
        <div className="mt-2 flex items-baseline justify-between">
          <span className="text-[15px] font-medium text-[#F5F5F5] tabular-nums">
            {reviewedCount} / {total} reviewed
          </span>
          <span className="font-mono text-[12px] text-[#A3A3A3] tabular-nums">{pct}%</span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-[4px] bg-[#1A1A1A]">
          <div
            className="h-full rounded-[4px] bg-[#F5F5F5] transition-all duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Filter Segmented Control */}
        <div className="mt-3 grid grid-cols-3 gap-1 rounded-[6px] border border-[#262626] bg-[#000000] p-1">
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
                className={`flex items-center justify-center gap-1 rounded-[4px] px-1.5 py-1 text-[11px] font-medium transition-colors ${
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

      {/* Section Index */}
      <nav aria-label="Critical path index" className="flex-1 overflow-y-auto p-2">
        {filteredPaths.length === 0 ? (
          <div className="rounded-[6px] border border-dashed border-[#262626] px-3 py-6 text-center text-[12px] text-[#737373]">
            No paths match this filter.
          </div>
        ) : (
          <ul className="space-y-1">
            {filteredPaths.map((path) => {
              const pState = pathStates[path.id];
              const reviewed = Boolean(pState?.reviewed);
              const hasNote = Boolean(pState?.note.trim());
              const isActive = activePathId === path.id;

              return (
                <li key={path.id}>
                  <button
                    type="button"
                    onClick={() => onSelectPath(path.id)}
                    className={`group flex w-full items-center gap-2 rounded-[4px] border px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "border-[#404040] bg-[#161616] text-[#F5F5F5]"
                        : "border-transparent bg-transparent text-[#D4D4D4] hover:border-[#262626] hover:bg-[#111111]"
                    }`}
                  >
                    <span className="font-mono text-[11px] text-[#737373] tabular-nums">
                      {formatOrder(path.order)}
                    </span>
                    {reviewed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-[#404040] group-hover:text-[#737373]" />
                    )}
                    <span
                      className={`min-w-0 flex-1 truncate text-[12px] ${
                        reviewed ? "text-[#A3A3A3]" : "text-[#F5F5F5]"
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
                      className={`h-2 w-2 shrink-0 rounded-full ${riskDotClass(path.risk)}`}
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
      <div className="border-t border-[#262626] bg-[#080808] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-[#737373]">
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
            review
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
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState<boolean>(false);
  const [lowPriorityOpen, setLowPriorityOpen] = useState<boolean>(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "fallback">("idle");

  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const noteRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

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

  const scrollToPath = useCallback((id: string) => {
    setActivePathId(id);
    setMobileDrawerOpen(false);
    const el = cardRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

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
  }, []);

  const toggleQuestion = useCallback((pathId: string, qIndex: number) => {
    setReviewState((prev) => {
      const current = prev.paths[pathId] ?? createDefaultPathState();
      const exists = current.checkedQuestions.includes(qIndex);
      const nextChecked = exists
        ? current.checkedQuestions.filter((i) => i !== qIndex)
        : [...current.checkedQuestions, qIndex];
      return {
        ...prev,
        paths: {
          ...prev.paths,
          [pathId]: { ...current, checkedQuestions: nextChecked },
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
        const textarea = noteRefs.current[targetId];
        if (textarea) {
          textarea.scrollIntoView({ behavior: "smooth", block: "center" });
          textarea.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activePathId, data.pr.url, filteredPaths, scrollToPath, toggleReviewed]);

  const { pr, executiveSummary, architectureCallouts, lowPriorityFiles } = data;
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
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[#262626] bg-[#0A0A0A]">
            <div className="flex h-12 items-center justify-between border-b border-[#262626] px-4">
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

      {/* Main Layout */}
      <div className="mx-auto flex w-full max-w-[1440px]">
        {/* Sticky Desktop Left Sidebar */}
        <aside className="sticky top-12 hidden h-[calc(100vh-3rem)] w-72 shrink-0 border-r border-[#262626] bg-[#0A0A0A] lg:block">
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
        </aside>

        {/* Main Walkthrough Column */}
        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-4xl space-y-6">
            {/* PR Header & Executive Summary */}
            <section className="rounded-[6px] border border-[#262626] bg-[#111111] p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#404040] bg-[#1A1A1A] px-2 py-0.5 font-mono uppercase tracking-[0.06em] text-[#F5F5F5]">
                  {pr.state}
                </span>
                {pr.ciStatus ? (
                  <span
                    className={`inline-flex items-center gap-1 rounded-[4px] border px-2 py-0.5 font-mono uppercase tracking-[0.06em] ${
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
                <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[#A3A3A3]">
                  <GitBranch className="h-3 w-3 text-[#737373]" />
                  <span className="text-[#D4D4D4]">{pr.baseBranch}</span>
                  <span className="text-[#737373]">←</span>
                  <span className="text-[#F5F5F5]">{pr.headBranch}</span>
                </span>
                <span className="text-[#737373]">
                  by <span className="text-[#D4D4D4]">@{pr.author}</span> ·{" "}
                  <span className="tabular-nums">{formatDateShort(pr.createdAt)}</span>
                </span>
              </div>

              <h1 className="mt-3 text-[20px] font-semibold leading-snug tracking-[-0.015em] text-[#F5F5F5] sm:text-[22px]">
                {pr.title}
              </h1>

              {/* Stats & Labels Row */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-[#262626] py-3">
                <div className="flex flex-wrap items-center gap-4 font-mono text-[12px] tabular-nums">
                  <span className="text-[#A3A3A3]">
                    <strong className="font-medium text-[#F5F5F5]">{pr.stats.filesChanged}</strong>{" "}
                    files
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#A3A3A3]">
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-[#737373]" />
                    <strong className="font-medium text-[#F5F5F5]">{pr.stats.commits}</strong>{" "}
                    commits
                  </span>
                  <span className="text-emerald-400">+{pr.stats.additions}</span>
                  <span className="text-rose-400">-{pr.stats.deletions}</span>
                </div>
                {pr.labels && pr.labels.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {pr.labels.map((label) => (
                      <span
                        key={label}
                        className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[11px] text-[#A3A3A3]"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Executive Summary */}
              <div className="mt-4 space-y-4">
                <div>
                  <h2 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                    TL;DR
                  </h2>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-[#F5F5F5]">
                    {executiveSummary.tldr}
                  </p>
                </div>

                <div className="rounded-[6px] border border-[#262626] bg-[#0A0A0A] p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#A3A3A3]">
                    <Sparkles className="h-3.5 w-3.5 text-[#F5F5F5]" />
                    Recommended Review Focus
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#D4D4D4]">
                    {executiveSummary.recommendedFocus}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                      Key Changes
                    </h3>
                    <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-[#D4D4D4]">
                      {executiveSummary.keyChanges.map((item) => (
                        <li key={item} className="flex items-start gap-2">
                          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#737373]" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {executiveSummary.nonGoals && executiveSummary.nonGoals.length > 0 ? (
                    <div>
                      <h3 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                        Explicit Non-Goals
                      </h3>
                      <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-[#A3A3A3]">
                        {executiveSummary.nonGoals.map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-[#404040]" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            {/* Architecture & Blast-Radius Callouts */}
            {architectureCallouts.length > 0 ? (
              <section aria-labelledby="arch-callouts-heading" className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2
                    id="arch-callouts-heading"
                    className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.08em] text-[#A3A3A3]"
                  >
                    <Layers className="h-3.5 w-3.5 text-[#737373]" />
                    Architecture &amp; Blast-Radius Callouts
                  </h2>
                  <span className="font-mono text-[11px] text-[#737373] tabular-nums">
                    {architectureCallouts.length} callouts
                  </span>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  {architectureCallouts.map((callout) => (
                    <div
                      key={callout.id}
                      className="flex flex-col rounded-[6px] border border-[#262626] bg-[#111111] p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-[#737373]">
                          {callout.scope}
                        </span>
                        <span
                          className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] ${riskPillClasses(callout.severity)}`}
                        >
                          {callout.severity}
                        </span>
                      </div>
                      <h3 className="mt-2 text-[13px] font-medium text-[#F5F5F5]">
                        {callout.title}
                      </h3>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-[#A3A3A3]">
                        {callout.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Ordered Critical Path Cards */}
            <section aria-labelledby="critical-paths-heading" className="space-y-4">
              <div className="flex items-center justify-between">
                <h2
                  id="critical-paths-heading"
                  className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#A3A3A3]"
                >
                  Critical Walkthrough Paths
                </h2>
                <span className="font-mono text-[11px] text-[#737373] tabular-nums">
                  Showing {filteredPaths.length} of {sortedPaths.length}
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
                      className={`scroll-mt-16 rounded-[6px] border bg-[#111111] transition-colors ${
                        isActive ? "border-[#525252]" : "border-[#262626]"
                      }`}
                    >
                      {/* Card Header */}
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262626] px-5 py-4">
                        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                          <span className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-2 py-0.5 font-mono text-[12px] font-medium text-[#F5F5F5] tabular-nums">
                            {formatOrder(path.order)}
                          </span>
                          <h3 className="text-[15px] font-semibold text-[#F5F5F5]">{path.title}</h3>
                          <span
                            className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${riskPillClasses(path.risk)}`}
                          >
                            {path.risk} risk
                          </span>
                          <span className="rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-1.5 py-0.5 font-mono text-[11px] text-[#737373]">
                            {path.category}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleReviewed(path.id);
                          }}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border px-3 py-1.5 text-[12px] font-medium transition-colors ${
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

                      {/* Card Body */}
                      <div className="space-y-5 p-5">
                        {/* What Changed & Why It Matters */}
                        <div className="grid gap-4 md:grid-cols-2">
                          <div>
                            <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                              What Changed
                            </h4>
                            <p className="mt-1.5 text-[13px] leading-relaxed text-[#D4D4D4]">
                              {path.summary}
                            </p>
                          </div>
                          <div>
                            <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                              Why It Matters
                            </h4>
                            <p className="mt-1.5 text-[13px] leading-relaxed text-[#D4D4D4]">
                              {path.whyItMatters}
                            </p>
                          </div>
                        </div>

                        {/* AI Watch-outs */}
                        {path.aiWatchouts.length > 0 ? (
                          <div className="rounded-[6px] border border-[#262626] bg-[#0A0A0A] p-3.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#F5F5F5]">
                              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                              AI Watch-outs
                            </div>
                            <ul className="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-[#D4D4D4]">
                              {path.aiWatchouts.map((watchout) => (
                                <li key={watchout} className="flex items-start gap-2">
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#737373]" />
                                  <span>{watchout}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {/* Touched Files Strip */}
                        {path.files.length > 0 ? (
                          <div>
                            <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                              Touched Files
                            </h4>
                            <div className="mt-2 divide-y divide-[#1F1F1F] overflow-hidden rounded-[6px] border border-[#262626] bg-[#0A0A0A]">
                              {path.files.map((file) => (
                                <div
                                  key={file.path}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span
                                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border font-mono text-[10px] font-semibold ${fileStatusClasses(file.status)}`}
                                    >
                                      {file.status}
                                    </span>
                                    <span className="truncate font-mono text-[#D4D4D4]">
                                      {file.path}
                                    </span>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums">
                                    <span className="text-emerald-400">+{file.additions}</span>
                                    <span className="text-rose-400">-{file.deletions}</span>
                                    <a
                                      href={file.githubDiffUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="inline-flex items-center gap-0.5 text-[#A3A3A3] transition-colors hover:text-[#F5F5F5]"
                                    >
                                      Diff
                                      <ArrowUpRight className="h-3 w-3" />
                                    </a>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {/* Diff Snippets */}
                        {path.snippets.length > 0 ? (
                          <div className="space-y-3">
                            {path.snippets.map((snippet) => (
                              <DiffSnippetBlock key={snippet.id} snippet={snippet} />
                            ))}
                          </div>
                        ) : null}

                        {/* Checkable Review Questions */}
                        {path.reviewQuestions.length > 0 ? (
                          <div>
                            <h4 className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]">
                              Review Questions
                            </h4>
                            <ul className="mt-2 space-y-1.5">
                              {path.reviewQuestions.map((question, qIdx) => {
                                const checked = pState.checkedQuestions.includes(qIdx);
                                return (
                                  <li key={question}>
                                    <label className="flex cursor-pointer items-start gap-2.5 rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-[12.5px] transition-colors hover:border-[#404040]">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleQuestion(path.id, qIdx)}
                                        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#F5F5F5]"
                                      />
                                      <span
                                        className={
                                          checked ? "text-[#737373] line-through" : "text-[#D4D4D4]"
                                        }
                                      >
                                        {question}
                                      </span>
                                    </label>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ) : null}

                        {/* Inline Reviewer Note */}
                        <div className="border-t border-[#262626] pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor={`note-${path.id}`}
                              className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#737373]"
                            >
                              <MessageSquare className="h-3.5 w-3.5" />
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
                            placeholder="Capture observations, questions, or blockers for this path (included in Markdown export)..."
                            className="mt-2 w-full resize-y rounded-[4px] border border-[#262626] bg-[#0A0A0A] px-3 py-2 text-[13px] text-[#F5F5F5] placeholder-[#525252] outline-none transition-colors focus:border-[#525252]"
                          />
                        </div>
                      </div>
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
                  className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#161616]"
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
                    {lowPriorityOpen ? "Hide ledger" : "Expand ledger"}
                  </span>
                </button>

                {lowPriorityOpen ? (
                  <div className="divide-y divide-[#1F1F1F] border-t border-[#262626] bg-[#0A0A0A]">
                    {lowPriorityFiles.map((file) => (
                      <div
                        key={file.path}
                        className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[12px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border font-mono text-[10px] font-semibold ${fileStatusClasses(file.status)}`}
                            >
                              {file.status}
                            </span>
                            <span className="truncate font-mono text-[#D4D4D4]">{file.path}</span>
                          </div>
                          <p className="mt-1 pl-7 text-[11.5px] text-[#737373]">{file.reason}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums">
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
                { key: "n", desc: "Focus reviewer note on active path" },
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
