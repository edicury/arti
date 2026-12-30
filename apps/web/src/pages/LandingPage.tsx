import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  FileText,
  FolderGit2,
  GitPullRequest,
  Kanban,
  Layers,
  Moon,
  Plug,
  ShieldCheck,
  Sun,
  Terminal,
} from "lucide-react";
import { type ComponentType, useMemo, useState } from "react";
import { ArtiLogoMark } from "../components/ArtiLogo";
import { Badge, Button, cn } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";

const GITHUB_URL = "https://github.com/edicury/arti";

type PreviewTabId = "pr-review" | "design-system" | "spec" | "agent-board";

interface PreviewTab {
  readonly id: PreviewTabId;
  readonly label: string;
  readonly path: string;
  readonly version: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
}

const DEFAULT_PREVIEW_TAB: PreviewTab = {
  id: "pr-review",
  label: "PR Review",
  path: "reviews/pr-418-oauth-pkce.tsx",
  version: "v4",
  icon: GitPullRequest,
};

const PREVIEW_TABS: readonly PreviewTab[] = [
  DEFAULT_PREVIEW_TAB,
  {
    id: "design-system",
    label: "Design System",
    path: "design/monochrome-kit.tsx",
    version: "v7",
    icon: Layers,
  },
  {
    id: "spec",
    label: "Spec",
    path: "specs/rfc-agent-boards.md",
    version: "v3",
    icon: FileText,
  },
  {
    id: "agent-board",
    label: "Agent Board",
    path: "boards/release-v2-sprint",
    version: "live",
    icon: Kanban,
  },
];

interface CapabilityItem {
  readonly title: string;
  readonly description: string;
  readonly icon: ComponentType<{ readonly className?: string }>;
  readonly tag: string;
}

const CAPABILITIES: readonly CapabilityItem[] = [
  {
    title: "Sandboxed Live Previews",
    description:
      "React 19 + Tailwind v4 + shadcn/ui, HTML/JS, Mermaid, Vega-Lite, SVG, Slides, and CSV/JSON rendered on an isolated preview origin.",
    icon: Code2,
    tag: "Isolated origin",
  },
  {
    title: "Universal MCP & OAuth 2.1",
    description:
      "Works with ChatGPT, Claude, Cursor, Codex, Windsurf, and Antigravity over Streamable HTTP or local stdio.",
    icon: Plug,
    tag: "Streamable HTTP",
  },
  {
    title: "Agent Interaction Boards",
    description:
      "Multi-agent Kanban with atomic card claiming, inline Needs Input gates, heartbeats, and spec phase sync.",
    icon: Kanban,
    tag: "Atomic claims",
  },
  {
    title: "PR Walkthroughs & Maps",
    description:
      "Risk-ranked code reviews with architecture deltas, goal mind maps, focused diff hunks, and human hotspots.",
    icon: GitPullRequest,
    tag: "Risk-ranked",
  },
  {
    title: "Living Specs & Design Systems",
    description:
      "Co-editable PRDs/RFCs, W3C DTCG token mockups with @agent threads, and 1-click agent handover bundles.",
    icon: Layers,
    tag: "DTCG + ADRs",
  },
  {
    title: "Versioned Folders & Sharing",
    description:
      "Immutable version history, N-level nested folders, public share links, and standalone HTML & PDF export.",
    icon: FolderGit2,
    tag: "Immutable v1..vN",
  },
];

function GitHubIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function PrReviewPreview() {
  return (
    <div className="grid gap-4 md:grid-cols-[220px_1fr]">
      <div className="space-y-2 border-b border-zinc-200 pb-4 md:border-r md:border-b-0 md:pr-4 md:pb-0 dark:border-zinc-800">
        <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <span>Risk Queue</span>
          <span className="font-mono">3 files</span>
        </div>
        <div className="space-y-1.5">
          <div className="rounded-md border border-zinc-300 bg-zinc-100/80 px-2.5 py-2 dark:border-zinc-700 dark:bg-zinc-900">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs font-medium text-zinc-950 dark:text-zinc-50">
                oauth/pkce.ts
              </span>
              <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white dark:bg-zinc-100 dark:text-black">
                HIGH
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Token exchange &amp; S256 verifier
            </p>
          </div>
          <div className="rounded-md border border-transparent px-2.5 py-2 text-zinc-600 dark:text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs">boards/claim.ts</span>
              <span className="rounded border border-zinc-300 px-1.5 py-0.5 font-mono text-[10px] dark:border-zinc-700">
                MED
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">Atomic lease renewal</p>
          </div>
          <div className="rounded-md border border-transparent px-2.5 py-2 text-zinc-600 dark:text-zinc-400">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-mono text-xs">web/router.tsx</span>
              <span className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10px] dark:border-zinc-800">
                LOW
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">Public landing route</p>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-mono text-xs font-medium text-zinc-950 dark:text-zinc-100">
              PR #418 · Enforce PKCE S256 for remote MCP clients
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Architecture delta: MCP Auth Gateway → OAuth 2.1 Consent Flow
            </p>
          </div>
          <Badge variant="outline" className="font-mono text-[10px]">
            +142 −28
          </Badge>
        </div>

        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 font-mono text-[11px] leading-relaxed dark:border-zinc-800 dark:bg-black">
          <div className="border-b border-zinc-200 px-3 py-1.5 text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            @@ -44,6 +44,9 @@ verifyCodeChallenge(verifier, challenge)
          </div>
          <div className="divide-y divide-zinc-200/50 dark:divide-zinc-900">
            <div className="px-3 py-1 text-zinc-500 dark:text-zinc-500">
              &nbsp; const digest = sha256Base64Url(verifier);
            </div>
            <div className="bg-red-500/10 px-3 py-1 text-red-700 dark:text-red-300">
              − return digest === challenge;
            </div>
            <div className="bg-emerald-500/10 px-3 py-1 text-emerald-700 dark:text-emerald-300">
              + return timingSafeEqual(Buffer.from(digest), Buffer.from(challenge));
            </div>
            <div className="bg-emerald-500/10 px-3 py-1 text-emerald-700 dark:text-emerald-300">
              {"+ // Reject plain method when client registers as public"}
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />
          <p className="text-zinc-600 dark:text-zinc-300">
            <span className="font-medium text-zinc-950 dark:text-zinc-50">Human hotspot:</span>{" "}
            Confirm legacy CLI clients send{" "}
            <code className="rounded bg-zinc-100 px-1 py-0.5 text-[11px] dark:bg-zinc-900">
              code_challenge_method=S256
            </code>{" "}
            before enforcing strict rejection.
          </p>
        </div>
      </div>
    </div>
  );
}

function DesignSystemPreview() {
  const tokens = [
    { name: "surface.canvas", value: "#000000", swatch: "bg-black" },
    { name: "surface.elevated", value: "#111111", swatch: "bg-zinc-900" },
    { name: "border.subtle", value: "#262626", swatch: "bg-zinc-800" },
    { name: "text.primary", value: "#F5F5F5", swatch: "bg-zinc-100" },
  ];

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_1.15fr]">
      <div className="space-y-3">
        <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          <span>W3C DTCG Tokens</span>
          <span className="font-mono">dark / light</span>
        </div>
        <div className="space-y-2">
          {tokens.map((token) => (
            <div
              key={token.name}
              className="flex items-center justify-between rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-2 dark:border-zinc-800 dark:bg-black"
            >
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    "h-4 w-4 rounded-sm border border-zinc-300 dark:border-zinc-700",
                    token.swatch,
                  )}
                />
                <span className="font-mono text-xs text-zinc-800 dark:text-zinc-200">
                  {token.name}
                </span>
              </div>
              <span className="font-mono text-[11px] text-zinc-500">{token.value}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-black">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Component Kit
          </span>
          <span className="rounded border border-zinc-300 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            @container · 1280px
          </span>
        </div>
        <div className="rounded-md border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              Deployment Gate
            </span>
            <Badge variant="outline" className="font-mono text-[10px]">
              Ready
            </Badge>
          </div>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Zero-runtime CSS variables extracted into Tailwind v4 theme.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <span className="inline-flex h-7 items-center rounded-[4px] bg-zinc-900 px-2.5 text-[11px] font-medium text-white dark:bg-white dark:text-black">
              Approve release
            </span>
            <span className="inline-flex h-7 items-center rounded-[4px] border border-zinc-300 px-2.5 text-[11px] font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
              Export bundle
            </span>
          </div>
        </div>
        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-500">
          <span>tokens.json · theme.css</span>
          <span>1-click handover</span>
        </div>
      </div>
    </div>
  );
}

function SpecPreview() {
  return (
    <div className="grid gap-4 md:grid-cols-[180px_1fr]">
      <div className="space-y-1.5 border-b border-zinc-200 pb-3 md:border-r md:border-b-0 md:pr-4 md:pb-0 dark:border-zinc-800">
        <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Outline
        </p>
        <div className="space-y-1 font-mono text-xs">
          <div className="rounded px-2 py-1 text-zinc-500 dark:text-zinc-400">01 Context</div>
          <div className="rounded bg-zinc-100 px-2 py-1 font-medium text-zinc-950 dark:bg-zinc-900 dark:text-zinc-50">
            02 Atomic Claims
          </div>
          <div className="rounded px-2 py-1 text-zinc-500 dark:text-zinc-400">03 Failure Modes</div>
          <div className="rounded px-2 py-1 text-zinc-500 dark:text-zinc-400">04 Board Sync</div>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            02. Atomic Card Claiming &amp; Heartbeats
          </h3>
          <Badge variant="secondary" className="font-mono text-[10px]">
            ADR-04 · Accepted
          </Badge>
        </div>
        <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
          Agents call{" "}
          <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] dark:bg-zinc-900">
            claim_card
          </code>{" "}
          with a lease TTL. Conflicting claims return HTTP 409 with the active worker handle so
          parallel agents never duplicate work.
        </p>
        <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-black">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
              @agent comment · §02
            </span>
            <span className="font-mono text-zinc-500">Resolved in v3</span>
          </div>
          <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
            &ldquo;Sync each spec phase directly into board columns so reviewers can approve before
            implementation starts.&rdquo;
          </p>
        </div>
      </div>
    </div>
  );
}

function AgentBoardPreview() {
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-black">
        <div className="flex items-center justify-between px-1 text-[11px] font-medium text-zinc-500">
          <span>QUEUED</span>
          <span className="font-mono">2</span>
        </div>
        <div className="rounded-md border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
            Generate OpenAPI client types
          </p>
          <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-zinc-500">
            <span>Phase 2</span>
            <span>unclaimed</span>
          </div>
        </div>
        <div className="rounded-md border border-zinc-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
            Export PDF print stylesheet
          </p>
          <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-zinc-500">
            <span>Phase 3</span>
            <span>unclaimed</span>
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-black">
        <div className="flex items-center justify-between px-1 text-[11px] font-medium text-zinc-500">
          <span>IN PROGRESS</span>
          <span className="font-mono">1</span>
        </div>
        <div className="rounded-md border border-zinc-300 bg-white p-2.5 dark:border-zinc-700 dark:bg-zinc-950">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-zinc-500">@codex</span>
            <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              lease 4m
            </span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-zinc-900 dark:text-zinc-100">
            Build landing page &amp; route guard
          </p>
          <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            Running typecheck &amp; Biome verification…
          </p>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5 dark:border-zinc-800 dark:bg-black">
        <div className="flex items-center justify-between px-1 text-[11px] font-medium text-zinc-900 dark:text-zinc-100">
          <span>NEEDS INPUT</span>
          <span className="rounded-full bg-amber-100 px-1.5 py-0.2 font-mono text-[10px] text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            1
          </span>
        </div>
        <div className="rounded-md border border-amber-300/80 bg-white p-2.5 dark:border-amber-800/70 dark:bg-zinc-950">
          <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
            <span>@claude</span>
            <span>blocked</span>
          </div>
          <p className="mt-1.5 text-xs font-medium text-zinc-900 dark:text-zinc-100">
            Allow self-signup on public instance?
          </p>
          <div className="mt-2.5 flex gap-1.5">
            <span className="rounded bg-zinc-900 px-2 py-1 text-[10px] font-medium text-white dark:bg-zinc-100 dark:text-black">
              Enable
            </span>
            <span className="rounded border border-zinc-300 px-2 py-1 text-[10px] font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300">
              Invite only
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

interface QuickConnectSnippet {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly command: string;
}

export function LandingPage() {
  const { theme, toggleTheme } = useTheme();
  const { config } = useAuth();
  const [activeTab, setActiveTab] = useState<PreviewTabId>("pr-review");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const allowRegistration = config?.registrationEnabled !== false;

  const mcpEndpoint = useMemo(() => {
    if (typeof window !== "undefined") {
      const host = window.location.hostname;
      if (
        host !== "" &&
        host !== "localhost" &&
        host !== "127.0.0.1" &&
        host !== "arti.oudapp.io"
      ) {
        return `${window.location.origin}/mcp`;
      }
    }
    return "https://mcp.arti.oudapp.io/mcp";
  }, []);

  const snippets = useMemo<readonly QuickConnectSnippet[]>(
    () => [
      {
        id: "remote-mcp",
        label: "ChatGPT / Remote MCP",
        badge: "OAuth 2.1",
        command: mcpEndpoint,
      },
      {
        id: "cli-mcp",
        label: "Codex / Claude / Cursor",
        badge: "Streamable HTTP",
        command: `claude mcp add --transport http arti ${mcpEndpoint}`,
      },
      {
        id: "self-host",
        label: "Self-Host",
        badge: "Docker",
        command: "docker compose up -d",
      },
    ],
    [mcpEndpoint],
  );

  const currentTab = PREVIEW_TABS.find((tab) => tab.id === activeTab) ?? DEFAULT_PREVIEW_TAB;

  const handleCopy = async (snippet: QuickConnectSnippet): Promise<void> => {
    try {
      await navigator.clipboard.writeText(snippet.command);
      setCopiedId(snippet.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === snippet.id ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
  };

  return (
    <div className="min-h-screen bg-white text-zinc-950 selection:bg-zinc-900 selection:text-white dark:bg-black dark:text-zinc-50 dark:selection:bg-zinc-100 dark:selection:text-black">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/85 backdrop-blur-md dark:border-zinc-900 dark:bg-black/85">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            to="/"
            aria-label="arti home"
            className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
          >
            <ArtiLogoMark className="h-7 w-7" />
            <span>arti</span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Arti on GitHub"
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-50"
            >
              <GitHubIcon className="h-4 w-4" />
              <span className="hidden sm:inline">GitHub</span>
            </a>

            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            <Link
              to="/login"
              className="inline-flex h-8 items-center rounded-[4px] px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-zinc-50"
            >
              Sign in
            </Link>

            {allowRegistration && (
              <Link
                to="/register"
                className="inline-flex h-8 items-center rounded-[4px] bg-zinc-900 px-3 text-xs font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                Get started
              </Link>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-zinc-200/80 dark:border-zinc-900">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(24,24,27,0.06),transparent_55%)] dark:bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.07),transparent_55%)]"
          />

          <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-16 sm:px-6 sm:pt-20 sm:pb-20">
            <div className="mx-auto max-w-3xl text-center">
              <Badge
                variant="outline"
                className="border-zinc-300 bg-zinc-50 px-3 py-1 font-mono text-[11px] font-medium tracking-tight text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300"
              >
                Open-source · Agent-agnostic · MCP Native
              </Badge>

              <h1 className="mt-6 text-4xl font-semibold tracking-tight text-zinc-950 sm:text-5xl md:text-[54px] md:leading-[1.06] dark:text-white">
                Live artifacts &amp; boards for every AI agent.
              </h1>

              <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-zinc-600 sm:text-lg dark:text-zinc-400">
                Give ChatGPT, Claude, Cursor, Codex, and Antigravity a shared visual workspace —
                sandboxed React, HTML, PR walkthroughs, living specs, design systems, diagrams, and
                multi-agent Kanban boards.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                {allowRegistration ? (
                  <Link
                    to="/register"
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[4px] bg-zinc-900 px-5 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                  >
                    <span>Create free account</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <Link
                    to="/login"
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-[4px] bg-zinc-900 px-5 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                  >
                    <span>Sign in</span>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}

                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-[4px] border border-zinc-300 bg-white px-5 text-sm font-medium text-zinc-900 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
                >
                  <GitHubIcon className="h-4 w-4" />
                  <span>View on GitHub</span>
                </a>
              </div>
            </div>

            {/* Interactive Arti Studio Visual Preview */}
            <div className="mx-auto mt-14 max-w-4xl">
              <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl shadow-zinc-950/5 dark:border-zinc-800 dark:bg-zinc-950 dark:shadow-black/60">
                {/* Studio Window Chrome */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5 dark:border-zinc-800 dark:bg-[#0A0A0A]">
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                      <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                    </div>
                    <div className="flex items-center gap-2 font-mono text-xs text-zinc-600 dark:text-zinc-400">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        arti studio
                      </span>
                      <span className="text-zinc-400 dark:text-zinc-600">/</span>
                      <span className="truncate">{currentTab.path}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 dark:border-zinc-800 dark:bg-zinc-900">
                      {currentTab.version}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      sandboxed
                    </span>
                  </div>
                </div>

                {/* Interactive Mode Tabs */}
                <div
                  role="tablist"
                  aria-label="Arti Studio preview modes"
                  className="flex items-center gap-1 overflow-x-auto border-b border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950"
                >
                  {PREVIEW_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const isSelected = tab.id === activeTab;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors",
                          isSelected
                            ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-black"
                            : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Preview Canvas Body */}
                <div className="min-h-[250px] bg-white p-5 dark:bg-zinc-950">
                  {activeTab === "pr-review" && <PrReviewPreview />}
                  {activeTab === "design-system" && <DesignSystemPreview />}
                  {activeTab === "spec" && <SpecPreview />}
                  {activeTab === "agent-board" && <AgentBoardPreview />}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Grid */}
        <section className="border-b border-zinc-200/80 py-16 sm:py-20 dark:border-zinc-900">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Capabilities
              </p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-950 sm:text-3xl dark:text-white">
                One workspace for artifacts, reviews, specs, and agent coordination.
              </h2>
            </div>

            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITIES.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="group flex flex-col justify-between rounded-xl border border-zinc-200 bg-zinc-50/50 p-5 transition-colors hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800/90 dark:bg-zinc-950 dark:hover:border-zinc-700 dark:hover:bg-[#0D0D0D]"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 bg-white text-zinc-900 dark:border-zinc-800 dark:bg-black dark:text-zinc-100">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                          {item.tag}
                        </span>
                      </div>
                      <h3 className="mt-4 text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {item.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Quick Connect Strip */}
        <section className="py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-6 sm:p-8 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
                <div>
                  <div className="inline-flex items-center gap-1.5 font-mono text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Quick Connect</span>
                  </div>
                  <h2 className="mt-2 text-xl font-semibold tracking-tight text-zinc-950 sm:text-2xl dark:text-white">
                    Connect any MCP client or self-host in seconds.
                  </h2>
                </div>
                {allowRegistration && (
                  <Link
                    to="/register"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-900 underline-offset-4 hover:underline dark:text-zinc-100"
                  >
                    <span>Create an account to get started</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>

              <div className="mt-6 grid gap-3 lg:grid-cols-3">
                {snippets.map((snippet) => {
                  const isCopied = copiedId === snippet.id;
                  return (
                    <div
                      key={snippet.id}
                      className="flex flex-col justify-between rounded-lg border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-black"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                          {snippet.label}
                        </span>
                        <span className="font-mono text-[10px] text-zinc-500">{snippet.badge}</span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-2 dark:border-zinc-800/80 dark:bg-zinc-950">
                        <code className="truncate font-mono text-xs text-zinc-800 dark:text-zinc-200">
                          {snippet.command}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy(snippet)}
                          aria-label={`Copy ${snippet.label} snippet`}
                          className="shrink-0 cursor-pointer rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
                        >
                          {isCopied ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-zinc-200/80 py-8 dark:border-zinc-900">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-zinc-500 sm:flex-row sm:px-6 dark:text-zinc-400">
          <div className="flex items-center gap-2.5">
            <ArtiLogoMark className="h-5 w-5" />
            <span className="font-semibold text-zinc-900 dark:text-zinc-100">arti</span>
            <span className="text-zinc-300 dark:text-zinc-700">·</span>
            <span>MIT License</span>
          </div>

          <div className="flex items-center gap-5">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="transition-colors hover:text-zinc-950 dark:hover:text-zinc-100"
            >
              GitHub
            </a>
            <Link
              to="/login"
              className="transition-colors hover:text-zinc-950 dark:hover:text-zinc-100"
            >
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
