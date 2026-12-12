import { API_SCOPES, type ApiKeySummary, type ApiScope } from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, Copy, KeyRound, LogOut, Plus, Shield, Terminal, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Button, Card, Input, Modal } from "../components/ui";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";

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

function CopyableSnippet({
  title,
  description,
  code,
}: {
  readonly title: string;
  readonly description: string;
  readonly code: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{copied ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-md border border-zinc-200 bg-white p-3 font-mono text-xs text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function SettingsPage() {
  const { authMode, config, user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<readonly ApiScope[]>([
    "artifacts:read",
    "artifacts:write",
  ]);
  const [expiresDays, setExpiresDays] = useState<string>("90");
  const [formError, setFormError] = useState<string | null>(null);
  const [createdPlaintextKey, setCreatedPlaintextKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const apiKeysQuery = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => apiClient.listApiKeys(),
    enabled: isAuthenticated,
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

  const apiOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:4000";

  const httpMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        arti: {
          url: `${apiOrigin}/mcp`,
          headers: {
            Authorization: "Bearer arti_sk_YOUR_API_KEY",
          },
        },
      },
    },
    null,
    2,
  );

  const stdioMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        arti: {
          command: "npx",
          args: ["-y", "@arti/mcp"],
          env: {
            ARTI_API_URL: apiOrigin,
            ARTI_API_KEY: "arti_sk_YOUR_API_KEY",
          },
        },
      },
    },
    null,
    2,
  );

  const cliSnippet = `export ARTI_API_URL="${apiOrigin}"
export ARTI_API_KEY="arti_sk_YOUR_API_KEY"
npx @arti/cli create --title "Hello" --type text/markdown --file README.md`;

  const keys: readonly ApiKeySummary[] = apiKeysQuery.data?.items ?? [];

  return (
    <AppShell>
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Manage authentication, scoped Bearer API keys, and AI agent integrations.
          </p>
        </div>

        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-semibold">Workspace & Authentication</h2>
              </div>
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Current runtime configuration reported by <code>GET /v1/config</code>.
              </p>
            </div>
            <Badge variant={authMode === "local" ? "success" : "default"} className="font-mono">
              AUTH_MODE={authMode}
            </Badge>
          </div>

          <dl className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">Active User</dt>
              <dd className="mt-1 text-sm font-medium">{user?.name ?? "Local Workspace Owner"}</dd>
              {user !== null && (
                <dd className="text-xs text-zinc-500 dark:text-zinc-400">{user.email}</dd>
              )}
            </div>
            <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">Workspace ID</dt>
              <dd className="mt-1 truncate font-mono text-xs">{user?.workspaceId ?? "default"}</dd>
            </div>
            <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <dt className="text-xs text-zinc-500 dark:text-zinc-400">Preview Origin</dt>
              <dd className="mt-1 truncate font-mono text-xs">
                {config?.previewOrigin ?? "http://localhost:4001"}
              </dd>
            </div>
          </dl>

          {authMode === "multi-user" && isAuthenticated && (
            <div className="mt-5 flex justify-end border-t border-zinc-200 pt-4 dark:border-zinc-800">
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
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-semibold">API Keys</h2>
              </div>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                Scoped Bearer tokens for MCP clients, CLI automation, and CI pipelines.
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
              <div className="rounded-lg border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                No API keys created yet. Create a scoped key to connect an agent or CLI.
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
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{key.name}</span>
                          <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                            {key.keyPrefix}…
                          </code>
                          {isRevoked && <Badge variant="destructive">Revoked</Badge>}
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

        <Card className="p-6">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold">MCP & CLI Quick Setup</h2>
          </div>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Connect Claude Desktop, Cursor, Codex, Windsurf, or terminal scripts to Arti.
          </p>

          <div className="mt-5 grid gap-4">
            <CopyableSnippet
              title="Streamable HTTP MCP (/mcp)"
              description="Recommended for remote or self-hosted deployments."
              code={httpMcpSnippet}
            />
            <CopyableSnippet
              title="Stdio MCP (npx @arti/mcp)"
              description="Local stdio bridge for desktop MCP hosts."
              code={stdioMcpSnippet}
            />
            <CopyableSnippet
              title="Arti CLI (npx @arti/cli)"
              description="Create, diff, and share artifacts directly from your terminal."
              code={cliSnippet}
            />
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
              placeholder="e.g. Claude Desktop MCP"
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
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-xs font-mono hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/50"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScope(scope)}
                      className="rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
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
        open={createdPlaintextKey !== null}
        onClose={() => {
          setCreatedPlaintextKey(null);
          setCopiedKey(false);
        }}
        title="Copy Your New API Key"
        description="This plaintext key is shown only once. Store it securely now."
      >
        <div className="space-y-4">
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
            <code className="flex-1 break-all font-mono text-xs text-zinc-900 dark:text-zinc-100">
              {createdPlaintextKey ?? ""}
            </code>
            <Button variant="outline" size="sm" onClick={() => void handleCopyPlaintext()}>
              {copiedKey ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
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
                setCreatedPlaintextKey(null);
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
