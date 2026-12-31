import { API_SCOPES, type ApiKeySummary, type ApiScope, workspaceAliasSchema } from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, Copy, KeyRound, LogOut, Plug, Plus, Shield, Terminal, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Button, Card, cn, Input, Modal } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";

type McpClientId = "chatgpt" | "claude-code" | "antigravity" | "cursor" | "codex" | "api-key-cli";
type HttpAuthMode = "oauth" | "api-key";

interface McpClientTab {
  readonly id: McpClientId;
  readonly label: string;
}

const MCP_CLIENT_TABS: readonly McpClientTab[] = [
  { id: "chatgpt", label: "ChatGPT" },
  { id: "claude-code", label: "Claude Code" },
  { id: "antigravity", label: "Antigravity" },
  { id: "cursor", label: "Cursor" },
  { id: "codex", label: "Codex" },
  { id: "api-key-cli", label: "API Key / CLI" },
];

function resolveMcpEndpoint(): string {
  if (typeof window === "undefined") {
    return "http://localhost:4002/mcp";
  }
  const { hostname } = window.location;
  if (hostname === "" || hostname === "localhost" || hostname === "127.0.0.1") {
    return "http://localhost:4002/mcp";
  }
  return `https://mcp.${hostname}/mcp`;
}

function resolveApiOrigin(): string {
  if (typeof window === "undefined") {
    return "http://localhost:4000";
  }
  if (window.location.port === "5173") {
    return "http://localhost:4000";
  }
  return window.location.origin;
}

function formatShortDate(iso: string | null): string {
  if (iso === null) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  className,
}: {
  readonly value: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void handleCopy()}
      className={cn("shrink-0", className)}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      <span>{copied ? copiedLabel : label}</span>
    </Button>
  );
}

function CopyableSnippet({
  title,
  pathHint,
  description,
  code,
}: {
  readonly title: string;
  readonly pathHint?: string;
  readonly description?: string;
  readonly code: string;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-950/70">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-3.5 py-2.5 dark:border-zinc-800">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
            {pathHint !== undefined && (
              <code className="rounded bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                {pathHint}
              </code>
            )}
          </div>
          {description !== undefined && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
          )}
        </div>
        <CopyButton value={code} />
      </div>
      <pre className="overflow-x-auto bg-white p-3.5 font-mono text-xs leading-relaxed text-zinc-800 dark:bg-black/70 dark:text-zinc-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function AuthModeToggle({
  value,
  onChange,
}: {
  readonly value: HttpAuthMode;
  readonly onChange: (next: HttpAuthMode) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950">
      <span className="text-xs text-zinc-600 dark:text-zinc-400">Authentication method</span>
      <fieldset
        aria-label="MCP authentication method"
        className="inline-flex rounded-md border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <button
          type="button"
          onClick={() => onChange("oauth")}
          className={cn(
            "cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors",
            value === "oauth"
              ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-black"
              : "text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100",
          )}
        >
          OAuth 2.1 (Recommended)
        </button>
        <button
          type="button"
          onClick={() => onChange("api-key")}
          className={cn(
            "cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors",
            value === "api-key"
              ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-black"
              : "text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100",
          )}
        >
          API Key Header
        </button>
      </fieldset>
    </div>
  );
}

export function SettingsPage() {
  const { authMode, config, user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeClient, setActiveClient] = useState<McpClientId>("chatgpt");
  const [httpAuthMode, setHttpAuthMode] = useState<HttpAuthMode>("oauth");

  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<readonly ApiScope[]>([
    "artifacts:read",
    "artifacts:write",
  ]);
  const [expiresDays, setExpiresDays] = useState<string>("90");
  const [formError, setFormError] = useState<string | null>(null);
  const [createdPlaintextKey, setCreatedPlaintextKey] = useState<string | null>(null);
  const [showCreatedKeyModal, setShowCreatedKeyModal] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const apiKeysQuery = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => apiClient.listApiKeys(),
    enabled: isAuthenticated,
  });

  const workspaceQuery = useQuery({
    queryKey: ["workspace"],
    queryFn: () => apiClient.getWorkspace(),
  });
  const workspace = workspaceQuery.data;
  const [aliasDraft, setAliasDraft] = useState<string | null>(null);
  const alias = aliasDraft ?? workspace?.alias ?? "";
  const aliasMutation = useMutation({
    mutationFn: () => apiClient.setWorkspaceAlias(alias),
    onSuccess: (updated) => {
      queryClient.setQueryData(["workspace"], updated);
      setAliasDraft(null);
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: async () => {
      const days = Number(expiresDays);
      const expiresAt =
        Number.isFinite(days) && days > 0
          ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
          : undefined;
      return apiClient.createApiKey({
        name: keyName.trim(),
        scopes: [...selectedScopes],
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
    },
    onSuccess: (created) => {
      setCreatedPlaintextKey(created.plaintextKey);
      setShowCreatedKeyModal(true);
      setCreateOpen(false);
      setKeyName("");
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : "Failed to create API key");
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: (id: string) => apiClient.revokeApiKey(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    },
  });

  const toggleScope = (scope: ApiScope): void => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (keyName.trim().length === 0) {
      setFormError("Provide a descriptive key name");
      return;
    }
    if (selectedScopes.length === 0) {
      setFormError("Select at least one scope");
      return;
    }
    setFormError(null);
    createKeyMutation.mutate();
  };

  const handleCopyPlaintext = async (): Promise<void> => {
    if (createdPlaintextKey === null) return;
    try {
      await navigator.clipboard.writeText(createdPlaintextKey);
      setCopiedKey(true);
      window.setTimeout(() => setCopiedKey(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const mcpEndpoint = useMemo(() => resolveMcpEndpoint(), []);
  const apiOrigin = useMemo(() => resolveApiOrigin(), []);
  const effectiveApiKey = createdPlaintextKey ?? "arti_sk_YOUR_API_KEY";
  const useApiKeyHeader = authMode === "multi-user" && httpAuthMode === "api-key";

  const claudeCodeCommand = `claude mcp add --scope user --transport http arti ${mcpEndpoint}`;

  const httpJsonSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            arti: useApiKeyHeader
              ? {
                  url: mcpEndpoint,
                  headers: {
                    Authorization: `Bearer ${effectiveApiKey}`,
                  },
                }
              : {
                  url: mcpEndpoint,
                },
          },
        },
        null,
        2,
      ),
    [mcpEndpoint, useApiKeyHeader, effectiveApiKey],
  );

  const codexTomlSnippet = useApiKeyHeader
    ? `[mcp_servers.arti]
url = "${mcpEndpoint}"
http_headers = { Authorization = "Bearer ${effectiveApiKey}" }`
    : `[mcp_servers.arti]
url = "${mcpEndpoint}"`;

  const codexStdioTomlSnippet = `[mcp_servers.arti]
command = "npx"
args = ["-y", "@arti/mcp"]

[mcp_servers.arti.env]
ARTI_API_URL = "${apiOrigin}"
ARTI_API_KEY = "${effectiveApiKey}"`;

  const bearerHttpMcpSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            arti: {
              url: mcpEndpoint,
              headers: {
                Authorization: `Bearer ${effectiveApiKey}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpoint, effectiveApiKey],
  );

  const stdioMcpSnippet = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            arti: {
              command: "npx",
              args: ["-y", "@arti/mcp"],
              env: {
                ARTI_API_URL: apiOrigin,
                ARTI_API_KEY: effectiveApiKey,
              },
            },
          },
        },
        null,
        2,
      ),
    [apiOrigin, effectiveApiKey],
  );

  const cliSnippet = `export ARTI_API_URL="${apiOrigin}"
export ARTI_API_KEY="${effectiveApiKey}"
npx @arti/cli create --title "Hello" --type text/markdown --file README.md`;

  const keys: readonly ApiKeySummary[] = apiKeysQuery.data?.items ?? [];

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
              Settings
            </h1>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
              Connect AI agents over MCP, manage scoped API keys, and inspect workspace runtime
              configuration.
            </p>
          </div>
          {authMode === "multi-user" && isAuthenticated && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void logout().then(() => navigate({ to: "/login" }));
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out</span>
            </Button>
          )}
        </div>

        {/* Workspace & Authentication */}
        <Card className="p-6 dark:bg-zinc-950">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                  Workspace &amp; Authentication
                </h2>
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Current runtime configuration reported by{" "}
                <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
                  GET /v1/config
                </code>
                .
              </p>
            </div>
            <Badge
              variant={authMode === "local" ? "success" : "outline"}
              className="gap-1.5 font-mono text-[11px]"
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  authMode === "local" ? "bg-emerald-500" : "bg-zinc-500 dark:bg-zinc-400",
                )}
              />
              AUTH_MODE={authMode}
            </Badge>
          </div>

          <dl className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Active User
              </dt>
              <dd className="mt-1 text-sm font-medium text-zinc-950 dark:text-zinc-100">
                {user?.name ?? "Local Workspace Owner"}
              </dd>
              {user !== null && (
                <dd className="truncate text-xs text-zinc-500 dark:text-zinc-400">{user.email}</dd>
              )}
            </div>
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Workspace ID
              </dt>
              <dd className="mt-1 truncate font-mono text-xs text-zinc-800 dark:text-zinc-200">
                {user?.workspaceId ?? "default"}
              </dd>
            </div>
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
              <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Preview Origin
              </dt>
              <dd className="mt-1 truncate font-mono text-xs text-zinc-800 dark:text-zinc-200">
                {config?.previewOrigin ?? "http://localhost:4001"}
              </dd>
            </div>
          </dl>

          {workspace !== undefined && workspace.sitesHost !== null && (
            <form
              className="mt-5 space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                aliasMutation.mutate();
              }}
            >
              <label htmlFor="workspace-alias" className="block text-sm font-medium">
                Workspace alias
              </label>
              <div className="flex items-center gap-2">
                <Input
                  id="workspace-alias"
                  value={alias}
                  onChange={(e) => setAliasDraft(e.target.value.trim().toLowerCase())}
                  placeholder="medicamenta"
                  className="h-8 max-w-xs font-mono text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    aliasMutation.isPending ||
                    alias === workspace.alias ||
                    !workspaceAliasSchema.safeParse(alias).success
                  }
                >
                  Save
                </Button>
              </div>
              {aliasMutation.isError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {aliasMutation.error instanceof ApiClientError
                    ? aliasMutation.error.message
                    : "Failed to save alias"}
                </p>
              )}
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Ends your site addresses: storefront-{alias || "medicamenta"}.{workspace.sitesHost}.
                2-30 lowercase letters or digits. Changing it changes every site address.
              </p>
            </form>
          )}
        </Card>

        {/* Connect AI Agents (MCP) Hero Card */}
        <Card className="overflow-hidden p-6 dark:bg-zinc-950">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Plug className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                  Connect AI Agents (MCP)
                </h2>
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Connect ChatGPT, Claude Code, Antigravity, Cursor, Codex, or CLI workflows to your
                Arti workspace.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-800 dark:border-emerald-900/80 dark:bg-emerald-950/60 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>OAuth 2.1 Ready</span>
            </span>
          </div>

          {/* Prominent MCP Server URL Copy Bar */}
          <div className="mt-5 rounded-lg border border-zinc-200 bg-zinc-50/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/60">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    MCP Server URL
                  </span>
                  <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                    Streamable HTTP
                  </span>
                </div>
                <code className="block truncate font-mono text-sm font-medium text-zinc-950 dark:text-zinc-50">
                  {mcpEndpoint}
                </code>
              </div>
              <CopyButton value={mcpEndpoint} label="Copy URL" />
            </div>
            <p className="mt-2.5 border-t border-zinc-200/80 pt-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
              {authMode === "multi-user"
                ? "Automatic OAuth 2.1 discovery (DCR + PKCE S256 + rotating refresh tokens) — no API key needed for OAuth clients."
                : "Local mode — zero-login. Connect any local or remote MCP client without credentials."}
            </p>
          </div>

          {/* Client Segmented Control */}
          <div className="mt-6">
            <div
              role="tablist"
              aria-label="MCP client setup guides"
              className="flex items-center gap-1 overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-100/80 p-1 dark:border-zinc-800 dark:bg-zinc-900"
            >
              {MCP_CLIENT_TABS.map((tab) => {
                const isSelected = activeClient === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveClient(tab.id)}
                    className={cn(
                      "inline-flex shrink-0 cursor-pointer items-center rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                      isSelected
                        ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-black"
                        : "text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Tab Panels */}
            <div role="tabpanel" className="mt-4 space-y-4">
              {activeClient === "chatgpt" && (
                <div className="space-y-4">
                  <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      ChatGPT Web &amp; Desktop (Developer Mode)
                    </h3>
                    <ol className="mt-3 space-y-2.5 text-sm text-zinc-700 dark:text-zinc-300">
                      <li className="flex items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-white font-mono text-[11px] font-semibold text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100">
                          1
                        </span>
                        <span>
                          Open{" "}
                          <span className="font-medium text-zinc-950 dark:text-zinc-50">
                            Settings → Apps &amp; Connectors → Advanced settings
                          </span>{" "}
                          and enable{" "}
                          <span className="font-medium text-zinc-950 dark:text-zinc-50">
                            Developer mode
                          </span>
                          .
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-white font-mono text-[11px] font-semibold text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100">
                          2
                        </span>
                        <span>
                          Return to{" "}
                          <span className="font-medium text-zinc-950 dark:text-zinc-50">
                            Apps &amp; Connectors
                          </span>{" "}
                          and click{" "}
                          <span className="font-medium text-zinc-950 dark:text-zinc-50">
                            Create
                          </span>
                          , then paste the fields below.
                        </span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-white font-mono text-[11px] font-semibold text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100">
                          3
                        </span>
                        <span>
                          Save and complete the OAuth sign-in prompt to authorize your Arti
                          workspace.
                        </span>
                      </li>
                    </ol>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-black/60">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          MCP Server URL
                        </span>
                        <CopyButton value={mcpEndpoint} />
                      </div>
                      <code className="mt-2 block truncate font-mono text-xs text-zinc-900 dark:text-zinc-100">
                        {mcpEndpoint}
                      </code>
                    </div>

                    <div className="rounded-lg border border-zinc-200 bg-white p-3.5 dark:border-zinc-800 dark:bg-black/60">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Authentication
                        </span>
                        <Badge variant="success" className="font-mono text-[10px]">
                          Auto-discovered
                        </Badge>
                      </div>
                      <p className="mt-2 font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100">
                        OAuth
                      </p>
                      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                        Leave Client ID / Secret blank — auto-discovered via OAuth 2.1 DCR.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {activeClient === "claude-code" && (
                <div className="space-y-3">
                  <CopyableSnippet
                    title="Register Arti in Claude Code"
                    description="Adds Arti as a user-scoped Streamable HTTP MCP server."
                    code={claudeCodeCommand}
                  />
                  <div className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
                    <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />
                    <p>
                      Run{" "}
                      <code className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[11px] text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                        /mcp
                      </code>{" "}
                      inside Claude Code and select{" "}
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">arti</span> to
                      sign in via OAuth 2.1.
                    </p>
                  </div>
                </div>
              )}

              {activeClient === "antigravity" && (
                <div className="space-y-3">
                  {authMode === "multi-user" && (
                    <AuthModeToggle value={httpAuthMode} onChange={setHttpAuthMode} />
                  )}
                  <CopyableSnippet
                    title="Antigravity MCP Configuration"
                    pathHint="~/.gemini/config/mcp_config.json"
                    description={
                      useApiKeyHeader
                        ? "Authenticates with a static Bearer API key header."
                        : "Uses OAuth 2.1 automatically over Streamable HTTP."
                    }
                    code={httpJsonSnippet}
                  />
                  {!useApiKeyHeader && (
                    <div className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
                      <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />
                      <p>
                        After saving, run{" "}
                        <code className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[11px] text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100">
                          /mcp
                        </code>{" "}
                        in Antigravity to authenticate via OAuth.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {activeClient === "cursor" && (
                <div className="space-y-3">
                  {authMode === "multi-user" && (
                    <AuthModeToggle value={httpAuthMode} onChange={setHttpAuthMode} />
                  )}
                  <CopyableSnippet
                    title="Cursor MCP Configuration"
                    pathHint="~/.cursor/mcp.json"
                    description={
                      useApiKeyHeader
                        ? "Authenticates with a static Bearer API key header."
                        : "Cursor discovers OAuth 2.1 metadata automatically on connect."
                    }
                    code={httpJsonSnippet}
                  />
                </div>
              )}

              {activeClient === "codex" && (
                <div className="space-y-3">
                  {authMode === "multi-user" && (
                    <AuthModeToggle value={httpAuthMode} onChange={setHttpAuthMode} />
                  )}
                  <CopyableSnippet
                    title="Codex MCP Configuration (Streamable HTTP)"
                    pathHint="~/.codex/config.toml"
                    description={
                      useApiKeyHeader
                        ? "Authenticates with a static Bearer API key header."
                        : "Recommended remote Streamable HTTP setup with OAuth 2.1."
                    }
                    code={codexTomlSnippet}
                  />
                  <CopyableSnippet
                    title="Optional Stdio Alternative"
                    pathHint="~/.codex/config.toml"
                    description="Local stdio bridge via npx @arti/mcp if your environment prefers API key stdio."
                    code={codexStdioTomlSnippet}
                  />
                </div>
              )}

              {activeClient === "api-key-cli" && (
                <div className="space-y-3">
                  {createdPlaintextKey !== null && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Snippets below are pre-filled with your newly minted API key.
                      </span>
                      <button
                        type="button"
                        onClick={() => setCreatedPlaintextKey(null)}
                        className="cursor-pointer font-medium underline underline-offset-2 hover:opacity-80"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                  <CopyableSnippet
                    title="Streamable HTTP MCP (Bearer API Key)"
                    description="Universal JSON config for MCP hosts using static Authorization headers."
                    code={bearerHttpMcpSnippet}
                  />
                  <CopyableSnippet
                    title="Stdio MCP (npx @arti/mcp)"
                    description="Local stdio bridge for desktop MCP hosts and scripts."
                    code={stdioMcpSnippet}
                  />
                  <CopyableSnippet
                    title="Arti CLI (npx @arti/cli)"
                    description="Create, diff, and share artifacts directly from your terminal."
                    code={cliSnippet}
                  />
                </div>
              )}
            </div>
          </div>
        </Card>

        {/* API Keys */}
        <Card className="p-6 dark:bg-zinc-950">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
                <h2 className="text-base font-semibold text-zinc-950 dark:text-zinc-50">
                  API Keys
                </h2>
              </div>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                Scoped Bearer tokens for static-header MCP clients, CLI automation, and CI
                pipelines.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setFormError(null);
                setCreateOpen(true);
              }}
              disabled={!isAuthenticated}
            >
              <Plus className="h-4 w-4" />
              <span>Create API Key</span>
            </Button>
          </div>

          <div className="mt-5">
            {apiKeysQuery.isLoading ? (
              <p className="text-sm text-zinc-500">Loading API keys…</p>
            ) : apiKeysQuery.isError ? (
              <p className="text-sm text-red-600 dark:text-red-400">Failed to load API keys.</p>
            ) : keys.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                No API keys created yet. OAuth 2.1 clients don&apos;t need one — create a scoped key
                for CLI or static Bearer header workflows.
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {keys.map((key) => {
                  const isRevoked = key.revokedAt !== null;
                  return (
                    <div
                      key={key.id}
                      className="flex flex-wrap items-center justify-between gap-4 p-4"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-zinc-950 dark:text-zinc-50">
                            {key.name}
                          </span>
                          <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                            {key.keyPrefix}…
                          </code>
                          {isRevoked ? (
                            <Badge variant="destructive">Revoked</Badge>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              Active
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {key.scopes.map((scope) => (
                            <Badge key={scope} variant="outline" className="font-mono text-[11px]">
                              {scope}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          Created {formatShortDate(key.createdAt)} · Last used{" "}
                          {formatShortDate(key.lastUsedAt)} · Expires{" "}
                          {formatShortDate(key.expiresAt)}
                        </p>
                      </div>

                      {!isRevoked && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => revokeKeyMutation.mutate(key.id)}
                          disabled={revokeKeyMutation.isPending}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          <span>Revoke</span>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Scoped API Key"
        description="Choose a name and the minimum scopes required for this token."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {formError !== null && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {formError}
            </p>
          )}

          <div className="space-y-1.5">
            <label htmlFor="api-key-name" className="block text-sm font-medium">
              Key Name
            </label>
            <Input
              id="api-key-name"
              required
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="e.g. CI Pipeline or Local CLI"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium">Scopes</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {API_SCOPES.map((scope) => {
                const checked = selectedScopes.includes(scope);
                return (
                  <label
                    key={scope}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 font-mono text-xs hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(scope)}
                      className="rounded border-zinc-300 accent-zinc-900 dark:border-zinc-700 dark:accent-zinc-100"
                    />
                    <span>{scope}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="api-key-expiry" className="block text-sm font-medium">
              Expires in (days, leave empty for no expiry)
            </label>
            <Input
              id="api-key-expiry"
              type="number"
              min={1}
              max={3650}
              value={expiresDays}
              onChange={(e) => setExpiresDays(e.target.value)}
              placeholder="90"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={createKeyMutation.isPending}>
              {createKeyMutation.isPending ? "Creating…" : "Create Key"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={showCreatedKeyModal && createdPlaintextKey !== null}
        onClose={() => {
          setShowCreatedKeyModal(false);
          setCopiedKey(false);
        }}
        title="Copy Your New API Key"
        description="This plaintext key is shown only once. Store it securely now — it is also temporarily pre-filled in the MCP & CLI snippets on this page."
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
            <code className="flex-1 break-all font-mono text-xs text-zinc-900 dark:text-zinc-100">
              {createdPlaintextKey ?? ""}
            </code>
            <Button variant="outline" size="sm" onClick={() => void handleCopyPlaintext()}>
              {copiedKey ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedKey ? "Copied" : "Copy"}</span>
            </Button>
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              onClick={() => {
                setShowCreatedKeyModal(false);
                setCopiedKey(false);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </AppShell>
  );
}
