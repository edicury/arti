import { MIME_REGISTRY } from "@arti/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Code2,
  Download,
  FileArchive,
  FileCode2,
  GitFork,
  Image as ImageIcon,
  Moon,
  Printer,
  Sun,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArtiLogoMark } from "../components/ArtiLogo";
import { Badge, Button, Card, cn } from "../components/ui";
import { applyOgMetaTags, buildOgMetaTags } from "../features/inspector/og-helpers";
import { apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
import {
  buildZipBytes,
  downloadBytes,
  downloadDataUrl,
  fetchRenderedStandaloneHtml,
  loadAssets,
  partitionVersionFiles,
} from "../lib/exporter";
import { type BridgeHostCapabilities, usePreviewBridge } from "../lib/preview-bridge";
import { appendForwardedPreviewParams, isLivePreviewSearch } from "../lib/preview-query";
import { useTheme } from "../lib/theme";

export interface ShareViewerPageProps {
  readonly slug: string;
}

export function ShareViewerPage({ slug }: ShareViewerPageProps) {
  const { theme, toggleTheme } = useTheme();
  const { config, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [chromelessPreview, setChromelessPreview] = useState<boolean>(() =>
    typeof window !== "undefined" ? isLivePreviewSearch(window.location.search) : false,
  );
  const [sourceOpen, setSourceOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [fileContents, setFileContents] = useState<Record<string, string>>({});
  const [loadingFiles, setLoadingFiles] = useState(false);
  const lastExportHandledRef = useRef<number>(0);

  const shareQuery = useQuery({
    queryKey: ["public-share", slug],
    queryFn: () => apiClient.getPublicShare(slug),
  });

  const previewOrigin = useMemo(() => {
    const raw = config?.previewOrigin?.trim();
    if (raw !== undefined && raw.length > 0) {
      return raw.replace(/\/+$/, "");
    }
    return "http://localhost:4001";
  }, [config?.previewOrigin]);

  const previewSrc = useMemo(() => {
    const params = new URLSearchParams();
    params.set("theme", theme);
    if (typeof window !== "undefined") {
      appendForwardedPreviewParams(params, window.location.search);
    }
    return `${previewOrigin}/s/${encodeURIComponent(slug)}?${params.toString()}`;
  }, [previewOrigin, slug, theme]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && chromelessPreview) {
        setChromelessPreview(false);
      }
    };
    const onMessage = (event: MessageEvent): void => {
      const iframeWindow = iframeRef.current?.contentWindow;
      const isFromPreview =
        event.origin === previewOrigin ||
        (event.origin === "null" &&
          iframeWindow !== null &&
          iframeWindow !== undefined &&
          event.source === iframeWindow);
      if (!isFromPreview) return;
      const data = event.data as { type?: unknown; active?: unknown } | null;
      if (data?.type === "arti:live-mode" && typeof data.active === "boolean") {
        setChromelessPreview(data.active);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("message", onMessage);
    };
  }, [chromelessPreview, previewOrigin]);

  useEffect(() => {
    const data = shareQuery.data;
    if (data === undefined || typeof document === "undefined") {
      return;
    }
    const pageUrl = typeof window !== "undefined" ? window.location.href : undefined;
    const origin = typeof window !== "undefined" ? window.location.origin.replace(/\/+$/, "") : "";
    const thumbnailUrl = `${origin}/api/v1/artifacts/${encodeURIComponent(data.artifact.id)}/thumbnail`;

    const tags = buildOgMetaTags({
      title: data.artifact.title,
      description: data.artifact.description,
      thumbnailUrl,
      pageUrl,
    });

    return applyOgMetaTags(document, `${data.artifact.title} — Arti`, tags);
  }, [shareQuery.data]);

  const forkMutation = useMutation({
    mutationFn: () => {
      if (shareQuery.data === undefined) {
        throw new Error("Share not loaded");
      }
      return apiClient.forkArtifact(shareQuery.data.artifact.id, {
        version: shareQuery.data.version.versionNumber,
      });
    },
    onSuccess: (forked) => {
      void navigate({ to: "/a/$id", params: { id: forked.artifact.id } });
    },
  });

  const hostCapabilities = useMemo<BridgeHostCapabilities>(
    () => ({
      mode: "share",
      canSave: false,
      canFork: true,
      versionNumber: shareQuery.data?.version.versionNumber ?? 1,
    }),
    [shareQuery.data?.version.versionNumber],
  );

  const handleRequestFork = useCallback((): void => {
    if (isAuthenticated && shareQuery.data !== undefined && !forkMutation.isPending) {
      forkMutation.mutate();
    }
  }, [forkMutation, isAuthenticated, shareQuery.data]);

  const bridge = usePreviewBridge({
    iframeRef,
    expectedOrigin: previewOrigin,
    theme,
    hostCapabilities,
    onRequestFork: handleRequestFork,
  });

  useEffect(() => {
    const exp = bridge.lastExport;
    if (exp === null || exp.timestamp === lastExportHandledRef.current) {
      return;
    }
    lastExportHandledRef.current = exp.timestamp;
    const baseName = (shareQuery.data?.artifact.title ?? slug)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    if (exp.dataUrl !== undefined) {
      downloadDataUrl(exp.dataUrl, `${baseName || "artifact"}.${exp.format}`);
    } else if (exp.text !== undefined) {
      const mime =
        exp.format === "svg" ? "image/svg+xml" : exp.format === "html" ? "text/html" : "text/plain";
      downloadBytes(exp.text, `${baseName || "artifact"}.${exp.format}`, mime);
    }
  }, [bridge.lastExport, shareQuery.data?.artifact.title, slug]);

  const ensureFilesLoaded = useCallback(async (): Promise<Record<string, string>> => {
    const files = partitionVersionFiles(shareQuery.data?.files ?? []).textFiles;
    if (files.length === 0) return {};
    if (Object.keys(fileContents).length === files.length) {
      return fileContents;
    }
    setLoadingFiles(true);
    try {
      const entries = await Promise.all(
        files.map(async (f) => {
          const text = await apiClient.getPublicShareFileText(slug, f.path);
          return [f.path, text] as const;
        }),
      );
      const map: Record<string, string> = {};
      for (const [path, text] of entries) {
        map[path] = text;
      }
      setFileContents(map);
      if (activeFilePath === null && files[0] !== undefined) {
        setActiveFilePath(shareQuery.data?.artifact.entrypoint ?? files[0].path);
      }
      return map;
    } finally {
      setLoadingFiles(false);
    }
  }, [activeFilePath, fileContents, shareQuery.data, slug]);

  useEffect(() => {
    if (sourceOpen && shareQuery.data !== undefined) {
      void ensureFilesLoaded();
    }
  }, [ensureFilesLoaded, shareQuery.data, sourceOpen]);

  const handleDownloadRaw = async (): Promise<void> => {
    const data = shareQuery.data;
    if (data === undefined) return;
    const loaded = await ensureFilesLoaded();
    const targetPath = activeFilePath ?? data.artifact.entrypoint;
    const content = loaded[targetPath] ?? Object.values(loaded)[0] ?? "";
    downloadBytes(
      content,
      targetPath.split("/").pop() ?? "artifact.txt",
      "text/plain;charset=utf-8",
    );
    setExportOpen(false);
  };

  const loadShareAssets = () =>
    loadAssets(partitionVersionFiles(shareQuery.data?.files ?? []).assetFiles, (path) =>
      apiClient.getPublicShareFileBytes(slug, path),
    );

  const handleDownloadZip = async (): Promise<void> => {
    const data = shareQuery.data;
    if (data === undefined) return;
    const loaded = await ensureFilesLoaded();
    const assets = await loadShareAssets();
    const bytes = buildZipBytes({
      ...loaded,
      ...Object.fromEntries(assets.map((asset) => [asset.path, asset.bytes])),
    });
    downloadBytes(bytes, `${slug}-v${data.version.versionNumber}.zip`, "application/zip");
    setExportOpen(false);
  };

  const handleDownloadStandaloneHtml = async (): Promise<void> => {
    const data = shareQuery.data;
    if (data === undefined) return;
    setExportOpen(false);
    const loaded = await ensureFilesLoaded();
    const entryContent = loaded[data.artifact.entrypoint] ?? Object.values(loaded)[0] ?? "";
    const html = await fetchRenderedStandaloneHtml({
      previewUrl: previewSrc,
      theme,
      fallback: {
        title: data.artifact.title,
        mimeType: data.artifact.mimeType,
        content: entryContent,
      },
      assets: await loadShareAssets(),
    });
    downloadBytes(html, `${slug}-v${data.version.versionNumber}.html`, "text/html;charset=utf-8");
  };

  if (shareQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Loading shared artifact…
      </div>
    );
  }

  if (shareQuery.isError || shareQuery.data === undefined) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        <Card className="max-w-md p-6 text-center">
          <h1 className="text-lg font-semibold">Share link unavailable</h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            This share link does not exist, has been revoked, or has expired.
          </p>
          <Link to="/" className="mt-4 inline-block">
            <Button variant="primary">Go to Arti</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const { artifact, version } = shareQuery.data;
  const files = partitionVersionFiles(shareQuery.data.files).textFiles;
  const selectedPath = activeFilePath ?? artifact.entrypoint;

  return (
    <div className="flex h-screen flex-col bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      {chromelessPreview && (
        <div className="group fixed top-0 left-1/2 z-50 flex h-4 w-48 -translate-x-1/2 items-start justify-center">
          <button
            type="button"
            onClick={() => setChromelessPreview(false)}
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-950/90 px-3 py-1 text-[11px] font-medium text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
          >
            <span>Show Arti bar</span>
            <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 font-mono text-[9.5px] text-zinc-400">
              Esc
            </kbd>
          </button>
        </div>
      )}

      {!chromelessPreview && (
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-zinc-200 bg-white px-4 dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/"
              className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-zinc-950 dark:text-zinc-50"
            >
              <ArtiLogoMark className="h-6 w-6" />
              <span className="hidden sm:inline">arti</span>
            </Link>
            <span className="text-zinc-300 dark:text-zinc-700">/</span>
            <h1 className="truncate text-sm font-semibold">{artifact.title}</h1>
            <Badge
              variant="secondary"
              className="hidden shrink-0 whitespace-nowrap font-mono text-[11px] md:inline-flex"
            >
              {MIME_REGISTRY[artifact.mimeType].label}
            </Badge>
            <Badge variant="outline" className="shrink-0 whitespace-nowrap font-mono text-[11px]">
              v{version.versionNumber}
            </Badge>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={toggleTheme}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>

            <Button
              variant={sourceOpen ? "secondary" : "outline"}
              size="sm"
              onClick={() => setSourceOpen((prev) => !prev)}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Source</span>
            </Button>

            <div className="relative">
              <Button variant="outline" size="sm" onClick={() => setExportOpen((prev) => !prev)}>
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
              </Button>
              {exportOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-lg border border-zinc-200 bg-white p-1.5 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => void handleDownloadRaw()}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    <span>Raw Entrypoint</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadZip()}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <FileArchive className="h-3.5 w-3.5" />
                    <span>ZIP Archive (.zip)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadStandaloneHtml()}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Standalone HTML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bridge.requestExport("pdf");
                      setExportOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Export PDF (.pdf)</span>
                  </button>
                  <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                  <button
                    type="button"
                    onClick={() => {
                      bridge.requestExport("svg");
                      setExportOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Export SVG (Bridge)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bridge.requestExport("png");
                      setExportOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Export PNG (Bridge)</span>
                  </button>
                </div>
              )}
            </div>

            {isAuthenticated ? (
              <Button
                variant="primary"
                size="sm"
                disabled={forkMutation.isPending}
                onClick={() => forkMutation.mutate()}
              >
                <GitFork className="h-3.5 w-3.5" />
                <span>{forkMutation.isPending ? "Forking…" : "Fork"}</span>
              </Button>
            ) : (
              <Link to="/login">
                <Button variant="primary" size="sm">
                  <GitFork className="h-3.5 w-3.5" />
                  <span>Sign in to Fork</span>
                </Button>
              </Link>
            )}
          </div>
        </header>
      )}

      <div className="relative flex min-h-0 flex-1">
        <div className="flex-1 bg-white dark:bg-zinc-950">
          <iframe
            ref={iframeRef}
            title={artifact.title}
            src={previewSrc}
            sandbox="allow-scripts allow-forms allow-downloads allow-popups allow-modals"
            className="h-full w-full border-0"
          />
        </div>

        {sourceOpen && (
          <aside className="flex w-full max-w-xl flex-col border-l border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
              <span className="text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                Read-Only Source ({files.length} {files.length === 1 ? "file" : "files"})
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setSourceOpen(false)}
                aria-label="Close source drawer"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {files.length > 1 && (
              <div className="flex flex-wrap gap-1 border-b border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
                {files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setActiveFilePath(file.path)}
                    className={cn(
                      "rounded px-2 py-1 font-mono text-xs cursor-pointer",
                      selectedPath === file.path
                        ? "bg-blue-600 text-white"
                        : "text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800",
                    )}
                  >
                    {file.path}
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-auto p-4">
              {loadingFiles ? (
                <p className="text-xs text-zinc-500">Loading source…</p>
              ) : (
                <pre className="font-mono text-xs leading-5 whitespace-pre-wrap break-words text-zinc-800 dark:text-zinc-200">
                  <code>{fileContents[selectedPath] ?? ""}</code>
                </pre>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
