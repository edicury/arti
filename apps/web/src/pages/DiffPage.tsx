import type { DiffFileEntry } from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Columns2, GitCompare, GitFork, History, RotateCcw, Rows3 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AppShell } from "../components/AppShell";
import { Badge, Button, Card, cn, Select } from "../components/ui";
import { apiClient } from "../lib/api-client";

interface SideBySideRow {
  readonly id: string;
  readonly leftText: string;
  readonly leftType: "context" | "removed" | "empty" | "meta";
  readonly rightText: string;
  readonly rightType: "context" | "added" | "empty" | "meta";
}

function buildSideBySideRows(path: string, patch: string): readonly SideBySideRow[] {
  const lines = patch.split("\n");
  const rows: SideBySideRow[] = [];
  let index = 0;
  let rowSeq = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (
      line.startsWith("@@") ||
      line.startsWith("---") ||
      line.startsWith("+++") ||
      line.startsWith("Index:") ||
      line.startsWith("===")
    ) {
      rowSeq += 1;
      rows.push({
        id: `${path}:s:${rowSeq}`,
        leftText: line,
        leftType: "meta",
        rightText: line,
        rightType: "meta",
      });
      index += 1;
      continue;
    }

    if (line.startsWith("-")) {
      const removed: string[] = [];
      while (index < lines.length && (lines[index] ?? "").startsWith("-")) {
        removed.push((lines[index] ?? "").slice(1));
        index += 1;
      }
      const added: string[] = [];
      while (index < lines.length && (lines[index] ?? "").startsWith("+")) {
        added.push((lines[index] ?? "").slice(1));
        index += 1;
      }
      const maxLen = Math.max(removed.length, added.length);
      for (let i = 0; i < maxLen; i += 1) {
        const left = removed[i];
        const right = added[i];
        rowSeq += 1;
        rows.push({
          id: `${path}:s:${rowSeq}`,
          leftText: left ?? "",
          leftType: left !== undefined ? "removed" : "empty",
          rightText: right ?? "",
          rightType: right !== undefined ? "added" : "empty",
        });
      }
      continue;
    }

    if (line.startsWith("+")) {
      rowSeq += 1;
      rows.push({
        id: `${path}:s:${rowSeq}`,
        leftText: "",
        leftType: "empty",
        rightText: line.slice(1),
        rightType: "added",
      });
      index += 1;
      continue;
    }

    const content = line.startsWith(" ") ? line.slice(1) : line;
    rowSeq += 1;
    rows.push({
      id: `${path}:s:${rowSeq}`,
      leftText: content,
      leftType: "context",
      rightText: content,
      rightType: "context",
    });
    index += 1;
  }

  return rows;
}

function DiffFileCard({
  entry,
  mode,
}: {
  readonly entry: DiffFileEntry;
  readonly mode: "unified" | "split";
}) {
  const unifiedLines = useMemo(
    () =>
      entry.patch.split("\n").map((text, offset) => ({
        id: `${entry.path}:u:${offset + 1}`,
        text,
      })),
    [entry.patch, entry.path],
  );
  const splitRows = useMemo(
    () => buildSideBySideRows(entry.path, entry.patch),
    [entry.patch, entry.path],
  );

  const statusVariant =
    entry.status === "added" ? "success" : entry.status === "removed" ? "destructive" : "warning";

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
        <div className="flex items-center gap-2">
          <Badge variant={statusVariant} className="uppercase text-[10px]">
            {entry.status}
          </Badge>
          <span className="font-mono text-xs font-medium">{entry.path}</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
          <span>{entry.oldSha256 !== null ? entry.oldSha256.slice(0, 8) : "∅"}</span>
          <span>→</span>
          <span>{entry.newSha256 !== null ? entry.newSha256.slice(0, 8) : "∅"}</span>
        </div>
      </div>

      {mode === "unified" ? (
        <pre className="overflow-x-auto p-0 font-mono text-xs leading-5">
          {unifiedLines.map((line) => {
            const isAdd = line.text.startsWith("+") && !line.text.startsWith("+++");
            const isDel = line.text.startsWith("-") && !line.text.startsWith("---");
            const isMeta =
              line.text.startsWith("@@") ||
              line.text.startsWith("---") ||
              line.text.startsWith("+++");
            return (
              <div
                key={line.id}
                className={cn(
                  "px-4 py-0.5 whitespace-pre",
                  isAdd && "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
                  isDel && "bg-red-500/15 text-red-900 dark:text-red-200",
                  isMeta && "bg-zinc-100 text-zinc-500 dark:bg-zinc-800/70 dark:text-zinc-400",
                )}
              >
                {line.text || " "}
              </div>
            );
          })}
        </pre>
      ) : (
        <div className="overflow-x-auto font-mono text-xs leading-5">
          <table className="w-full border-collapse table-fixed">
            <tbody>
              {splitRows.map((row) => (
                <tr key={row.id} className="border-b border-zinc-100 dark:border-zinc-900">
                  <td
                    className={cn(
                      "w-1/2 border-r border-zinc-200 px-3 py-0.5 whitespace-pre-wrap break-all align-top dark:border-zinc-800",
                      row.leftType === "removed" && "bg-red-500/15 text-red-900 dark:text-red-200",
                      row.leftType === "empty" && "bg-zinc-50/60 dark:bg-zinc-950/40",
                      row.leftType === "meta" &&
                        "bg-zinc-100 text-zinc-500 dark:bg-zinc-800/70 dark:text-zinc-400",
                    )}
                  >
                    {row.leftText || " "}
                  </td>
                  <td
                    className={cn(
                      "w-1/2 px-3 py-0.5 whitespace-pre-wrap break-all align-top",
                      row.rightType === "added" &&
                        "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200",
                      row.rightType === "empty" && "bg-zinc-50/60 dark:bg-zinc-950/40",
                      row.rightType === "meta" &&
                        "bg-zinc-100 text-zinc-500 dark:bg-zinc-800/70 dark:text-zinc-400",
                    )}
                  >
                    {row.rightText || " "}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export interface DiffPageProps {
  readonly artifactId: string;
}

export function DiffPage({ artifactId }: DiffPageProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [fromVersion, setFromVersion] = useState<number | null>(null);
  const [toVersion, setToVersion] = useState<number | null>(null);
  const [diffMode, setDiffMode] = useState<"unified" | "split">("unified");

  const artifactQuery = useQuery({
    queryKey: ["artifact", artifactId],
    queryFn: () => apiClient.getArtifact(artifactId),
  });

  const versionsQuery = useQuery({
    queryKey: ["artifact-versions", artifactId],
    queryFn: () => apiClient.listVersions(artifactId),
  });

  const versions = useMemo(() => {
    const items = versionsQuery.data?.items ?? [];
    return [...items].sort((a, b) => b.versionNumber - a.versionNumber);
  }, [versionsQuery.data]);

  useEffect(() => {
    if (versions.length === 0) return;
    const latest = versions[0];
    const previous = versions[1] ?? versions[0];
    if (latest !== undefined && toVersion === null) {
      setToVersion(latest.versionNumber);
    }
    if (previous !== undefined && fromVersion === null) {
      setFromVersion(previous.versionNumber);
    }
  }, [fromVersion, toVersion, versions]);

  const diffQuery = useQuery({
    queryKey: ["artifact-diff", artifactId, fromVersion, toVersion],
    queryFn: () => apiClient.getDiff(artifactId, fromVersion ?? 1, toVersion ?? 1),
    enabled: fromVersion !== null && toVersion !== null,
  });

  const restoreMutation = useMutation({
    mutationFn: (targetVersion: number) =>
      apiClient.restoreVersion(artifactId, {
        targetVersion,
        changeSummary: `Restored from v${targetVersion}`,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
      void queryClient.invalidateQueries({ queryKey: ["artifact-versions", artifactId] });
      void navigate({ to: "/a/$id", params: { id: artifactId } });
    },
  });

  const forkMutation = useMutation({
    mutationFn: (version: number) => apiClient.forkArtifact(artifactId, { version }),
    onSuccess: (forked) => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void navigate({ to: "/a/$id", params: { id: forked.artifact.id } });
    },
  });

  const artifactTitle = artifactQuery.data?.artifact.title ?? "Artifact Diff";

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link to="/a/$id" params={{ id: artifactId }}>
              <Button variant="outline" size="sm">
                <ArrowLeft className="h-4 w-4" />
                <span>Studio</span>
              </Button>
            </Link>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">{artifactTitle}</h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Version history, file-level diff, restore, and fork.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <Select
                aria-label="From version"
                value={fromVersion ?? ""}
                onChange={(e) => setFromVersion(Number(e.target.value))}
                className="w-28 font-mono text-xs"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                  </option>
                ))}
              </Select>
              <span className="text-xs text-zinc-500">→</span>
              <Select
                aria-label="To version"
                value={toVersion ?? ""}
                onChange={(e) => setToVersion(Number(e.target.value))}
                className="w-28 font-mono text-xs"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                  </option>
                ))}
              </Select>
            </div>

            <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
              <button
                type="button"
                onClick={() => setDiffMode("unified")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer",
                  diffMode === "unified"
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-400",
                )}
              >
                <Rows3 className="h-3.5 w-3.5" />
                <span>Unified</span>
              </button>
              <button
                type="button"
                onClick={() => setDiffMode("split")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium cursor-pointer",
                  diffMode === "split"
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-400",
                )}
              >
                <Columns2 className="h-3.5 w-3.5" />
                <span>Split</span>
              </button>
            </div>

            {toVersion !== null && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={restoreMutation.isPending}
                  onClick={() => restoreMutation.mutate(toVersion)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Restore v{toVersion}</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={forkMutation.isPending}
                  onClick={() => forkMutation.mutate(toVersion)}
                >
                  <GitFork className="h-3.5 w-3.5" />
                  <span>Fork v{toVersion}</span>
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          <Card className="h-fit p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              <History className="h-3.5 w-3.5" />
              <span>Version Timeline ({versions.length})</span>
            </div>
            <div className="space-y-2">
              {versions.map((v) => {
                const isFrom = v.versionNumber === fromVersion;
                const isTo = v.versionNumber === toVersion;
                return (
                  <div
                    key={v.id}
                    className={cn(
                      "rounded-lg border p-3 text-xs transition-colors",
                      isFrom || isTo
                        ? "border-blue-500 bg-blue-50/50 dark:border-blue-500/60 dark:bg-blue-950/30"
                        : "border-zinc-200 dark:border-zinc-800",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">v{v.versionNumber}</span>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {v.fileCount} {v.fileCount === 1 ? "file" : "files"}
                      </span>
                    </div>
                    <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                      {v.changeSummary ?? "Version snapshot"}
                    </p>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      {new Date(v.createdAt).toLocaleString()}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFromVersion(v.versionNumber)}
                        className="rounded border border-zinc-300 px-1.5 py-0.5 text-[10px] hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Set From
                      </button>
                      <button
                        type="button"
                        onClick={() => setToVersion(v.versionNumber)}
                        className="rounded border border-zinc-300 px-1.5 py-0.5 text-[10px] hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Set To
                      </button>
                      <button
                        type="button"
                        onClick={() => restoreMutation.mutate(v.versionNumber)}
                        className="rounded border border-zinc-300 px-1.5 py-0.5 text-[10px] hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => forkMutation.mutate(v.versionNumber)}
                        className="rounded border border-zinc-300 px-1.5 py-0.5 text-[10px] hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Fork
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          <div className="space-y-4">
            {diffQuery.isLoading ? (
              <Card className="p-8 text-center text-sm text-zinc-500">Computing diff…</Card>
            ) : diffQuery.isError ? (
              <Card className="p-8 text-center text-sm text-red-600 dark:text-red-400">
                Failed to compute version diff.
              </Card>
            ) : diffQuery.data === undefined || diffQuery.data.files.length === 0 ? (
              <Card className="p-8 text-center">
                <GitCompare className="mx-auto h-6 w-6 text-zinc-400" />
                <p className="mt-2 text-sm font-medium">
                  No differences between v{fromVersion} and v{toVersion}
                </p>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  Select two different versions from the timeline to compare their files.
                </p>
              </Card>
            ) : (
              diffQuery.data.files.map((entry) => (
                <DiffFileCard key={entry.path} entry={entry} mode={diffMode} />
              ))
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
