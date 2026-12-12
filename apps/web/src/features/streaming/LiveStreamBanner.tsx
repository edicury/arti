import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, Pause, Radio, X } from "lucide-react";
import { useState } from "react";
import { Badge, Button, cn } from "../../components/ui";
import type { ArtifactStreamState } from "./useArtifactStream";

export interface LiveStreamBannerProps {
  readonly state: ArtifactStreamState;
  readonly followLive: boolean;
  readonly onToggleFollowLive: () => void;
  readonly onDismiss?: (() => void) | undefined;
}

export function LiveStreamBanner({
  state,
  followLive,
  onToggleFollowLive,
  onDismiss,
}: LiveStreamBannerProps) {
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  const isVisible =
    state.status === "streaming" ||
    state.status === "aborted" ||
    state.status === "error" ||
    state.compileStatus === "compiling" ||
    state.compileStatus === "failed";

  if (!isVisible) {
    return null;
  }

  const hasDiagnostics = state.diagnostics.length > 0;
  const isStreaming = state.status === "streaming";
  const isAborted = state.status === "aborted";

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "relative flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs",
        state.compileStatus === "failed"
          ? "border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-100"
          : isAborted
            ? "border-zinc-300 bg-zinc-100 text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
            : "border-emerald-200 bg-emerald-50/80 text-emerald-950 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-100",
      )}
    >
      {/* Left: Live pulse badge + compile status pill */}
      <div className="flex flex-wrap items-center gap-2">
        {isStreaming ? (
          <Badge
            variant="success"
            className="inline-flex items-center gap-1.5 px-2 py-0.5 font-mono text-[11px] font-semibold"
          >
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600 dark:bg-emerald-400" />
            </span>
            <span>Live</span>
          </Badge>
        ) : (
          <Badge
            variant={isAborted ? "secondary" : "warning"}
            className="font-mono text-[11px] font-semibold"
          >
            {isAborted ? "Stream Aborted" : "Stream Notice"}
          </Badge>
        )}

        {/* Active compile status pill */}
        {state.compileStatus === "compiling" && (
          <Badge variant="secondary" className="inline-flex items-center gap-1 text-[11px]">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>Compiling…</span>
          </Badge>
        )}

        {state.compileStatus === "succeeded" && (
          <Badge variant="success" className="inline-flex items-center gap-1 text-[11px]">
            <CheckCircle2 className="h-3 w-3" />
            <span>
              Compiled
              {state.lastCompileDurationMs !== null
                ? ` (${Math.round(state.lastCompileDurationMs)}ms)`
                : ""}
            </span>
          </Badge>
        )}

        {state.compileStatus === "failed" && (
          <Badge variant="warning" className="inline-flex items-center gap-1 text-[11px]">
            <AlertTriangle className="h-3 w-3" />
            <span>
              Compile error
              {state.lastGoodBundleUrl !== null ? " · keeping last good preview" : ""}
            </span>
          </Badge>
        )}

        {state.compileStatus === "idle" && isStreaming && (
          <span className="text-[11px] text-zinc-600 dark:text-zinc-400">
            Streaming updates ({state.totalBytes.toLocaleString()} B)
          </span>
        )}

        {isAborted && state.abortReason !== null && (
          <span className="text-[11px] text-zinc-600 dark:text-zinc-400">{state.abortReason}</span>
        )}
      </div>

      {/* Right: Diagnostics popover trigger + Follow live toggle */}
      <div className="flex items-center gap-1.5">
        {hasDiagnostics && (
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              className="h-6 border-amber-400/70 bg-white/80 px-2 text-[11px] text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-zinc-900 dark:text-amber-200 dark:hover:bg-amber-950/60"
              aria-expanded={diagnosticsOpen}
              onClick={() => setDiagnosticsOpen((prev) => !prev)}
            >
              <AlertTriangle className="h-3 w-3 text-amber-600 dark:text-amber-400" />
              <span>
                {state.diagnostics.length} {state.diagnostics.length === 1 ? "error" : "errors"}
              </span>
              <ChevronDown
                className={cn("h-3 w-3 transition-transform", diagnosticsOpen && "rotate-180")}
              />
            </Button>

            {diagnosticsOpen && (
              <div
                role="dialog"
                aria-label="Stream compile diagnostics"
                className="absolute right-0 z-40 mt-1.5 w-96 max-w-[calc(100vw-2rem)] rounded-lg border border-amber-300 bg-white p-2.5 text-left text-xs text-zinc-900 shadow-lg dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-100"
              >
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-200 pb-1.5 dark:border-zinc-800">
                  <span className="font-semibold text-amber-900 dark:text-amber-200">
                    Compile Diagnostics ({state.diagnostics.length})
                  </span>
                  <button
                    type="button"
                    aria-label="Close diagnostics"
                    onClick={() => setDiagnosticsOpen(false)}
                    className="rounded p-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="max-h-60 space-y-2 overflow-y-auto font-mono text-[11px]">
                  {state.diagnostics.map((diag) => (
                    <div
                      key={`${diag.file}:${diag.line}:${diag.column}:${diag.message}`}
                      className="rounded border border-amber-200 bg-amber-50/70 p-2 dark:border-amber-900/60 dark:bg-amber-950/40"
                    >
                      <div className="font-semibold text-amber-900 dark:text-amber-200">
                        {diag.file}:{diag.line}:{diag.column}
                      </div>
                      <div className="mt-0.5 text-zinc-800 dark:text-zinc-200">{diag.message}</div>
                      {diag.snippet !== undefined && diag.snippet.length > 0 && (
                        <pre className="mt-1 overflow-x-auto rounded bg-zinc-900/5 p-1.5 text-[10px] text-zinc-700 dark:bg-black/40 dark:text-zinc-300">
                          {diag.snippet}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <Button
          variant={followLive ? "primary" : "outline"}
          size="sm"
          className="h-6 px-2 text-[11px]"
          aria-pressed={followLive}
          onClick={onToggleFollowLive}
        >
          {followLive ? <Radio className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
          <span>{followLive ? "Follow live" : "Paused"}</span>
        </Button>

        {!isStreaming && onDismiss !== undefined && (
          <button
            type="button"
            aria-label="Dismiss stream status"
            onClick={onDismiss}
            className="rounded p-1 text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
