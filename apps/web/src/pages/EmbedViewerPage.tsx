import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { ArtiLogoMark } from "../components/ArtiLogo";
import { cn } from "../components/ui";
import type { EmbedChrome, EmbedTheme } from "../features/sharing/embed-helpers";
import { useAuth } from "../lib/auth";
import { appendForwardedPreviewParams } from "../lib/preview-query";

export interface EmbedViewerPageProps {
  readonly slugOrId: string;
  readonly theme?: EmbedTheme | undefined;
  readonly chrome?: EmbedChrome | undefined;
}

export function EmbedViewerPage({ slugOrId, theme, chrome = "none" }: EmbedViewerPageProps) {
  const { config } = useAuth();

  const previewOrigin = useMemo(() => {
    const raw = config?.previewOrigin?.trim();
    if (raw !== undefined && raw.length > 0) {
      return raw.replace(/\/+$/, "");
    }
    return "http://localhost:4001";
  }, [config?.previewOrigin]);

  const iframeSrc = useMemo(() => {
    const params = new URLSearchParams();
    if (theme !== undefined) {
      params.set("theme", theme);
    }
    if (chrome !== "none") {
      params.set("chrome", chrome);
    }
    if (typeof window !== "undefined") {
      appendForwardedPreviewParams(params, window.location.search);
    }
    const qs = params.toString();
    const base = `${previewOrigin}/embed/${encodeURIComponent(slugOrId)}`;
    return qs.length > 0 ? `${base}?${qs}` : base;
  }, [chrome, previewOrigin, slugOrId, theme]);

  const isDark = theme === "dark";

  return (
    <div
      className={cn(
        "flex h-screen w-screen flex-col overflow-hidden",
        isDark ? "bg-zinc-950 text-zinc-100" : "bg-white text-zinc-900",
      )}
    >
      <iframe
        title={`Embedded artifact ${slugOrId}`}
        src={iframeSrc}
        sandbox="allow-scripts allow-forms allow-downloads allow-popups"
        className="min-h-0 w-full flex-1 border-0"
      />

      {chrome === "minimal" && (
        <footer
          className={cn(
            "flex h-8 shrink-0 items-center justify-between border-t px-3 text-xs",
            isDark
              ? "border-zinc-800 bg-zinc-950 text-zinc-400"
              : "border-zinc-200 bg-zinc-50 text-zinc-600",
          )}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ArtiLogoMark className="h-4 w-4" />
            <span>Built with arti</span>
          </span>

          <a
            href={`/s/${encodeURIComponent(slugOrId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "inline-flex items-center gap-1 font-medium transition-colors",
              isDark ? "hover:text-zinc-100" : "hover:text-zinc-950",
            )}
          >
            <span>Open in arti</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </footer>
      )}
    </div>
  );
}
