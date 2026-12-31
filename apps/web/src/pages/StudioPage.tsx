import {
  BRIDGE_PROTOCOL_VERSION,
  type HostToPreviewMessage,
  MIME_REGISTRY,
  type PreviewSaveFileMessage,
  siteNameSchema,
  sitePasswordSchema,
  siteUrl,
  VISIBILITIES,
  type Visibility,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FilePlus2,
  GitCompare,
  GitFork,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Printer,
  RefreshCw,
  Save,
  Share2,
  Smartphone,
  Sun,
  Tablet,
  Terminal,
  Trash2,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, cn, Input, Modal, Select } from "../components/ui";
import { LiveStreamBanner } from "../features/streaming/LiveStreamBanner";
import { useArtifactStream } from "../features/streaming/useArtifactStream";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "../lib/auth";
import {
  buildZipBytes,
  downloadBytes,
  downloadDataUrl,
  fetchRenderedStandaloneHtml,
  loadAssets,
  partitionVersionFiles,
} from "../lib/exporter";
import {
  type BridgeHostCapabilities,
  type BridgeSaveFileResult,
  usePreviewBridge,
} from "../lib/preview-bridge";
import { previewSandbox } from "../lib/preview-isolation";
import { appendForwardedPreviewParams, isLivePreviewSearch } from "../lib/preview-query";
import { useTheme } from "../lib/theme";

export interface StudioPageProps {
  readonly artifactId: string;
  readonly pinnedVersion?: number;
}

type ViewportPreset = "desktop" | "tablet" | "mobile";
type LayoutMode = "split" | "code" | "preview";

function safeSlugName(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "artifact"
  );
}

function areFileMapsEqual(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

export function StudioPage({ artifactId, pinnedVersion }: StudioPageProps) {
  const { theme, toggleTheme } = useTheme();
  const { config } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const lastExportHandledRef = useRef<number>(0);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>("preview");
  const [viewport, setViewport] = useState<ViewportPreset>("desktop");
  const [fullscreenPreview, setFullscreenPreview] = useState<boolean>(() =>
    typeof window !== "undefined" ? isLivePreviewSearch(window.location.search) : false,
  );
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [iframeReloadCounter, setIframeReloadCounter] = useState(0);
  const [iframeVersionState, setIframeVersionState] = useState<{
    readonly artifactId: string;
    readonly version: number;
  } | null>(pinnedVersion !== undefined ? { artifactId, version: pinnedVersion } : null);
  const [bridgeSaveToast, setBridgeSaveToast] = useState<string | null>(null);
  const bridgeSaveToastTimerRef = useRef<number | null>(null);
  const [followLive, setFollowLive] = useState(true);
  const followLiveRef = useRef(followLive);

  useEffect(() => {
    followLiveRef.current = followLive;
  }, [followLive]);

  // Title inline editing
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // VFS draft state
  const [originalFiles, setOriginalFiles] = useState<Record<string, string>>({});
  const [draftFiles, setDraftFiles] = useState<Record<string, string>>({});
  const [activeFilePath, setActiveFilePath] = useState<string>("");
  const [newFilePath, setNewFilePath] = useState("");
  const [addingFile, setAddingFile] = useState(false);
  const [changeSummary, setChangeSummary] = useState("");
  const [loadingFiles, setLoadingFiles] = useState(false);

  // Conflict & save feedback
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedDiagnostics, setCopiedDiagnostics] = useState(false);

  // Modals
  const [shareOpen, setShareOpen] = useState(false);
  const [sharePinned, setSharePinned] = useState(false);
  const [shareExpiresDays, setShareExpiresDays] = useState("");
  const [copiedShareKey, setCopiedShareKey] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const artifactQuery = useQuery({
    queryKey: ["artifact", artifactId],
    queryFn: () => apiClient.getArtifact(artifactId, { includeFiles: true }),
  });

  const versionsQuery = useQuery({
    queryKey: ["artifact-versions", artifactId],
    queryFn: () => apiClient.listVersions(artifactId),
  });

  const artifact = artifactQuery.data?.artifact;
  const activeVersion = pinnedVersion ?? artifact?.latestVersionNumber ?? 1;
  const iframeVersion =
    iframeVersionState !== null && iframeVersionState.artifactId === artifactId
      ? iframeVersionState.version
      : null;
  const effectiveIframeVersion = iframeVersion ?? activeVersion;

  const setIframeVersion = useCallback(
    (nextVersion: number | null): void => {
      setIframeVersionState(nextVersion !== null ? { artifactId, version: nextVersion } : null);
    },
    [artifactId],
  );

  useEffect(() => {
    setIframeVersion(pinnedVersion ?? null);
  }, [pinnedVersion, setIframeVersion]);

  useEffect(() => {
    if (artifact !== undefined && iframeVersion === null) {
      setIframeVersion(pinnedVersion ?? artifact.latestVersionNumber);
    }
  }, [artifact, iframeVersion, pinnedVersion, setIframeVersion]);

  useEffect(() => {
    return () => {
      if (bridgeSaveToastTimerRef.current !== null) {
        window.clearTimeout(bridgeSaveToastTimerRef.current);
      }
    };
  }, []);

  const versionDetailQuery = useQuery({
    queryKey: ["artifact-version", artifactId, activeVersion],
    queryFn: () => apiClient.getVersion(artifactId, activeVersion),
    enabled: artifact !== undefined,
  });

  const previewTokenQuery = useQuery({
    queryKey: ["preview-token", artifactId, effectiveIframeVersion, iframeReloadCounter],
    queryFn: () => apiClient.mintPreviewToken(artifactId, { version: effectiveIframeVersion }),
    enabled: artifact !== undefined,
    staleTime: 60_000,
  });

  const sharesQuery = useQuery({
    queryKey: ["artifact-shares", artifactId],
    queryFn: () => apiClient.listShares(artifactId),
    enabled: shareOpen,
  });

  // Load VFS file texts whenever versionDetail changes
  useEffect(() => {
    const detail = versionDetailQuery.data;
    if (detail === undefined) return;
    const filesList = partitionVersionFiles(detail.files).textFiles;
    let cancelled = false;

    async function loadAllFiles(): Promise<void> {
      setLoadingFiles(true);
      try {
        const entries = await Promise.all(
          filesList.map(async (f) => {
            const text = await apiClient.getVersionFileText(artifactId, activeVersion, f.path);
            return [f.path, text] as const;
          }),
        );
        if (cancelled) return;
        const loaded: Record<string, string> = {};
        for (const [path, text] of entries) {
          loaded[path] = text;
        }
        setOriginalFiles(loaded);
        setDraftFiles(loaded);
        setConflictMessage(null);
        setSaveError(null);
        const firstPath =
          artifact !== undefined && loaded[artifact.entrypoint] !== undefined
            ? artifact.entrypoint
            : (Object.keys(loaded)[0] ?? "");
        setActiveFilePath(firstPath);
      } finally {
        if (!cancelled) {
          setLoadingFiles(false);
        }
      }
    }

    void loadAllFiles();
    return () => {
      cancelled = true;
    };
  }, [activeVersion, artifact, artifactId, versionDetailQuery.data]);

  const previewOrigin = useMemo(() => {
    if (previewTokenQuery.data !== undefined) {
      try {
        return new URL(previewTokenQuery.data.previewUrl).origin;
      } catch {
        // Fallback below
      }
    }
    const raw = config?.previewOrigin?.trim();
    if (raw !== undefined && raw.length > 0) {
      return raw.replace(/\/+$/, "");
    }
    return "http://localhost:4001";
  }, [config?.previewOrigin, previewTokenQuery.data]);

  const iframeSrc = useMemo(() => {
    if (previewTokenQuery.data === undefined) return null;
    try {
      const url = new URL(previewTokenQuery.data.previewUrl);
      url.searchParams.set("theme", theme);
      if (typeof window !== "undefined") {
        appendForwardedPreviewParams(url.searchParams, window.location.search);
      }
      return url.toString();
    } catch {
      return previewTokenQuery.data.previewUrl;
    }
  }, [previewTokenQuery.data, theme]);

  const forkMutation = useMutation({
    mutationFn: () => apiClient.forkArtifact(artifactId, { version: activeVersion }),
    onSuccess: (forked) => {
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void navigate({ to: "/a/$id", params: { id: forked.artifact.id } });
    },
  });

  const hostCapabilities = useMemo<BridgeHostCapabilities>(
    () => ({
      mode: "studio",
      canSave: pinnedVersion === undefined,
      canFork: true,
      versionNumber: activeVersion,
    }),
    [activeVersion, pinnedVersion],
  );

  useEffect(() => {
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
        setFullscreenPreview(data.active);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewOrigin]);

  const handleBridgeSaveFile = useCallback(
    async (msg: PreviewSaveFileMessage): Promise<BridgeSaveFileResult> => {
      if (pinnedVersion !== undefined) {
        return {
          ok: false,
          code: "FORBIDDEN",
          error: "Cannot save while viewing a pinned version",
        };
      }

      const baseVersion = msg.baseVersion ?? activeVersion;
      try {
        const created = await apiClient.createVersion(
          artifactId,
          {
            baseVersion,
            upsertFiles: { [msg.path]: msg.content },
            changeSummary: msg.changeSummary ?? "Updated file in preview",
          },
          { ifMatch: baseVersion },
        );

        setOriginalFiles((prev) => ({ ...prev, [msg.path]: msg.content }));
        setDraftFiles((prev) => ({ ...prev, [msg.path]: msg.content }));
        setConflictMessage(null);
        setSaveError(null);

        void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
        void queryClient.invalidateQueries({ queryKey: ["artifact-versions", artifactId] });

        const nextVersionNumber = created.version.versionNumber;
        setBridgeSaveToast(`Saved v${nextVersionNumber}`);
        if (bridgeSaveToastTimerRef.current !== null) {
          window.clearTimeout(bridgeSaveToastTimerRef.current);
        }
        bridgeSaveToastTimerRef.current = window.setTimeout(() => {
          setBridgeSaveToast(null);
          bridgeSaveToastTimerRef.current = null;
        }, 2400);

        return { ok: true, versionNumber: nextVersionNumber };
      } catch (err) {
        if (err instanceof ApiClientError) {
          if (err.status === 409) {
            const message =
              err.message ||
              "409 Conflict: A newer version of this artifact was saved concurrently. Reload the latest version to avoid overwriting changes.";
            setConflictMessage(message);
            return { ok: false, code: "CONFLICT", error: message };
          }
          if (err.status === 401 || err.status === 403) {
            return { ok: false, code: "FORBIDDEN", error: err.message };
          }
          if (err.status === 400 || err.status === 422) {
            return { ok: false, code: "VALIDATION_ERROR", error: err.message };
          }
          return { ok: false, code: "NETWORK_ERROR", error: err.message };
        }
        return {
          ok: false,
          code: "NETWORK_ERROR",
          error: err instanceof Error ? err.message : "Failed to save file",
        };
      }
    },
    [activeVersion, artifactId, pinnedVersion, queryClient],
  );

  const handleBridgeRequestFork = useCallback((): void => {
    if (!forkMutation.isPending) {
      forkMutation.mutate();
    }
  }, [forkMutation]);

  const bridge = usePreviewBridge({
    iframeRef,
    expectedOrigin: previewOrigin,
    theme,
    hostCapabilities,
    onSaveFile: handleBridgeSaveFile,
    onRequestFork: handleBridgeRequestFork,
  });

  const handleStreamHotSwap = useCallback(
    ({ ephemeralBundleUrl, compileSeq }: { ephemeralBundleUrl: string; compileSeq: number }) => {
      if (!followLiveRef.current) {
        return;
      }
      const targetWindow = iframeRef.current?.contentWindow;
      if (
        targetWindow === null ||
        targetWindow === undefined ||
        previewOrigin === "*" ||
        previewOrigin === "null"
      ) {
        return;
      }
      const message: HostToPreviewMessage = {
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:preview:hot-swap",
        ephemeralBundleUrl,
        compileSeq,
      };
      targetWindow.postMessage(message, previewOrigin);
    },
    [previewOrigin],
  );

  const handleStreamCompleted = useCallback(
    (event: { readonly versionNumber: number }) => {
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
      void queryClient.invalidateQueries({ queryKey: ["artifact-versions", artifactId] });
      void queryClient.invalidateQueries({
        queryKey: ["artifact-version", artifactId, event.versionNumber],
      });
      void queryClient.invalidateQueries({ queryKey: ["preview-token", artifactId] });
      if (followLiveRef.current) {
        setIframeVersion(event.versionNumber);
        setIframeReloadCounter((c) => c + 1);
      }
    },
    [artifactId, queryClient, setIframeVersion],
  );

  const stream = useArtifactStream({
    artifactId,
    enabled: artifact !== undefined && pinnedVersion === undefined,
    onHotSwap: handleStreamHotSwap,
    onCompleted: handleStreamCompleted,
  });

  useEffect(() => {
    if (!followLive || stream.state.status !== "streaming") {
      return;
    }
    const streamedPaths = Object.keys(stream.state.draftFiles);
    if (streamedPaths.length === 0) {
      return;
    }
    setDraftFiles((prev) => ({
      ...prev,
      ...stream.state.draftFiles,
    }));
    if (activeFilePath.length === 0) {
      setActiveFilePath(streamedPaths[0] ?? "");
    }
  }, [activeFilePath, followLive, stream.state.draftFiles, stream.state.status]);

  // Handle bridge export downloads (SVG / PNG)
  useEffect(() => {
    const exp = bridge.lastExport;
    if (exp === null || exp.timestamp === lastExportHandledRef.current) {
      return;
    }
    lastExportHandledRef.current = exp.timestamp;
    const baseName = safeSlugName(artifact?.title ?? artifactId);
    if (exp.dataUrl !== undefined) {
      downloadDataUrl(exp.dataUrl, `${baseName}-v${activeVersion}.${exp.format}`);
    } else if (exp.text !== undefined) {
      const mime =
        exp.format === "svg" ? "image/svg+xml" : exp.format === "html" ? "text/html" : "text/plain";
      downloadBytes(exp.text, `${baseName}-v${activeVersion}.${exp.format}`, mime);
    }
  }, [activeVersion, artifact?.title, artifactId, bridge.lastExport]);

  const isDirty = useMemo(
    () => !areFileMapsEqual(originalFiles, draftFiles),
    [draftFiles, originalFiles],
  );

  const saveVersionMutation = useMutation({
    mutationFn: async () => {
      const summary = changeSummary.trim();
      return apiClient.createVersion(
        artifactId,
        {
          baseVersion: activeVersion,
          files: draftFiles,
          ...(summary.length > 0 ? { changeSummary: summary } : {}),
        },
        { ifMatch: activeVersion },
      );
    },
    onSuccess: (created) => {
      setConflictMessage(null);
      setSaveError(null);
      setChangeSummary("");
      setOriginalFiles({ ...draftFiles });
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
      void queryClient.invalidateQueries({ queryKey: ["artifact-versions", artifactId] });
      void queryClient.invalidateQueries({ queryKey: ["preview-token", artifactId] });
      setIframeVersion(created.version.versionNumber);
      if (pinnedVersion !== undefined) {
        void navigate({ to: "/a/$id", params: { id: artifactId } });
      } else {
        setIframeReloadCounter((c) => c + 1);
      }
      void queryClient.invalidateQueries({
        queryKey: ["artifact-version", artifactId, created.version.versionNumber],
      });
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.status === 409) {
        setConflictMessage(
          err.message ||
            "409 Conflict: A newer version of this artifact was saved concurrently. Reload the latest version to avoid overwriting changes.",
        );
        return;
      }
      setSaveError(err instanceof ApiClientError ? err.message : "Failed to save new version");
    },
  });

  const handleSave = useCallback((): void => {
    if (saveVersionMutation.isPending || Object.keys(draftFiles).length === 0) {
      return;
    }
    setSaveError(null);
    saveVersionMutation.mutate();
  }, [draftFiles, saveVersionMutation]);

  // Cmd+S / Ctrl+S shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        handleSave();
      } else if (event.key === "Escape" && fullscreenPreview) {
        setFullscreenPreview(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fullscreenPreview, handleSave]);

  const updateTitleMutation = useMutation({
    mutationFn: (title: string) => apiClient.updateArtifact(artifactId, { title }),
    onSuccess: () => {
      setEditingTitle(false);
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
    },
  });

  const updateVisibilityMutation = useMutation({
    mutationFn: (visibility: Visibility) => apiClient.updateArtifact(artifactId, { visibility }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
    },
  });

  const createShareMutation = useMutation({
    mutationFn: () => {
      const days = Number(shareExpiresDays);
      const expiresAt =
        Number.isFinite(days) && days > 0
          ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
          : undefined;
      return apiClient.createShare(artifactId, {
        ...(sharePinned ? { pinnedVersion: activeVersion } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["artifact-shares", artifactId] });
    },
  });

  const workspaceQuery = useQuery({
    queryKey: ["workspace"],
    queryFn: () => apiClient.getWorkspace(),
    enabled: shareOpen,
  });
  const [siteName, setSiteName] = useState<string | null>(null);
  const [siteIsPrivateDraft, setSiteIsPrivateDraft] = useState<boolean | null>(null);
  const siteIsPrivate = siteIsPrivateDraft ?? artifact?.visibility === "private";
  const [sitePassword, setSitePassword] = useState("");
  const publishSiteMutation = useMutation({
    mutationFn: () =>
      apiClient.publishArtifact(artifactId, {
        siteName: siteName ?? artifact?.siteName ?? "",
        visibility: siteIsPrivate
          ? "private"
          : artifact?.visibility === "public"
            ? "public"
            : "unlisted",
        ...(siteIsPrivate && sitePassword.length > 0 ? { sitePassword } : {}),
        version: activeVersion,
      }),
    onSuccess: () => {
      setSiteName(null);
      setSiteIsPrivateDraft(null);
      setSitePassword("");
      void queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] });
    },
  });

  const revokeShareMutation = useMutation({
    mutationFn: (shareId: string) => apiClient.revokeShare(shareId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["artifact-shares", artifactId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.deleteArtifact(artifactId),
    onSuccess: () => {
      setDeleteOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["artifacts"] });
      void navigate({ to: "/" });
    },
  });

  const handleReloadLatest = async (): Promise<void> => {
    setConflictMessage(null);
    setSaveError(null);
    setIframeVersion(null);
    setIframeReloadCounter((c) => c + 1);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["artifact", artifactId] }),
      queryClient.invalidateQueries({ queryKey: ["artifact-versions", artifactId] }),
      queryClient.invalidateQueries({ queryKey: ["artifact-version", artifactId] }),
      queryClient.invalidateQueries({ queryKey: ["preview-token", artifactId] }),
    ]);
    if (pinnedVersion !== undefined) {
      await navigate({ to: "/a/$id", params: { id: artifactId } });
    }
  };

  const handleAddFile = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const cleaned = newFilePath.trim().replace(/^\/+/, "");
    if (cleaned.length === 0 || draftFiles[cleaned] !== undefined) {
      return;
    }
    setDraftFiles((prev) => ({ ...prev, [cleaned]: "" }));
    setActiveFilePath(cleaned);
    setNewFilePath("");
    setAddingFile(false);
  };

  const handleDeleteFile = (path: string): void => {
    const keys = Object.keys(draftFiles);
    if (keys.length <= 1 || path === artifact?.entrypoint) {
      return;
    }
    setDraftFiles((prev) => {
      const next = { ...prev };
      delete next[path];
      return next;
    });
    if (activeFilePath === path) {
      const fallback = keys.find((k) => k !== path) ?? "";
      setActiveFilePath(fallback);
    }
  };

  const handleCopyText = async (key: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShareKey(key);
      window.setTimeout(() => setCopiedShareKey(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyDiagnostics = async (): Promise<void> => {
    const lines = [
      `Artifact: ${artifact?.title ?? artifactId} (${artifactId}) v${activeVersion}`,
      `Errors (${bridge.errors.length}):`,
      ...bridge.errors.map(
        (e) =>
          `- ${e.message}${e.source !== undefined ? ` (${e.source})` : ""}${e.stack !== undefined ? `\n${e.stack}` : ""}`,
      ),
      `Console (${bridge.logs.length}):`,
      ...bridge.logs.map((l) => `[${l.level}] ${l.args.join(" ")}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedDiagnostics(true);
      window.setTimeout(() => setCopiedDiagnostics(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  if (artifactQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 text-sm text-zinc-500 dark:bg-zinc-950 dark:text-zinc-400">
        Loading Studio…
      </div>
    );
  }

  if (artifactQuery.isError || artifact === undefined) {
    return (
      <div className="flex h-screen items-center justify-center bg-zinc-50 p-4 dark:bg-zinc-950">
        <Card className="max-w-md p-6 text-center">
          <h1 className="text-lg font-semibold">Artifact not found</h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            This artifact could not be loaded or you do not have access to it.
          </p>
          <Link to="/" className="mt-4 inline-block">
            <Button variant="primary">Back to Library</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const filePaths = Object.keys(draftFiles).sort((a, b) => {
    if (a === artifact.entrypoint) return -1;
    if (b === artifact.entrypoint) return 1;
    return a.localeCompare(b);
  });

  const { assetFiles } = partitionVersionFiles(versionDetailQuery.data?.files ?? []);
  const loadVersionAssets = () =>
    loadAssets(assetFiles, (path) =>
      apiClient.getVersionFileBytes(artifactId, activeVersion, path),
    );

  const handleDownloadZip = async (): Promise<void> => {
    setExportMenuOpen(false);
    try {
      const assets = await loadVersionAssets();
      const bytes = buildZipBytes({
        ...draftFiles,
        ...Object.fromEntries(assets.map((asset) => [asset.path, asset.bytes])),
      });
      downloadBytes(
        bytes,
        `${safeSlugName(artifact.title)}-v${activeVersion}.zip`,
        "application/zip",
      );
    } catch (err) {
      setSaveError(err instanceof ApiClientError ? err.message : "Failed to export ZIP archive");
    }
  };

  const handleDownloadHtml = async (): Promise<void> => {
    setExportMenuOpen(false);
    try {
      const html = await fetchRenderedStandaloneHtml({
        previewUrl: iframeSrc,
        theme,
        fallback: {
          title: artifact.title,
          mimeType: artifact.mimeType,
          content: draftFiles[artifact.entrypoint] ?? Object.values(draftFiles)[0] ?? "",
        },
        assets: await loadVersionAssets(),
      });
      downloadBytes(
        html,
        `${safeSlugName(artifact.title)}-v${activeVersion}.html`,
        "text/html;charset=utf-8",
      );
    } catch (err) {
      setSaveError(err instanceof ApiClientError ? err.message : "Failed to export HTML");
    }
  };

  const workspace = workspaceQuery.data;
  const siteNameValue = siteName ?? artifact.siteName ?? "";
  const publishedSiteUrl =
    workspace?.sitesHost != null &&
    workspace.alias !== null &&
    typeof artifact.siteName === "string"
      ? siteUrl(
          `${window.location.protocol}//${workspace.sitesHost}`,
          artifact.siteName,
          workspace.alias,
        )
      : null;

  const versions = [...(versionsQuery.data?.items ?? [])].sort(
    (a, b) => b.versionNumber - a.versionNumber,
  );
  const activeContent = draftFiles[activeFilePath] ?? "";
  const viewportMaxWidth =
    viewport === "mobile" ? "390px" : viewport === "tablet" ? "768px" : "100%";

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-white text-zinc-950 dark:bg-[#000000] dark:text-[#F5F5F5]">
      {/* Subtle top-edge hover reveal when in chromeless fullscreen/live preview */}
      {fullscreenPreview && (
        <div className="group fixed top-0 left-1/2 z-50 flex h-4 w-48 -translate-x-1/2 items-start justify-center">
          <button
            type="button"
            onClick={() => setFullscreenPreview(false)}
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-zinc-700/80 bg-zinc-950/90 px-3 py-1 text-[11px] font-medium text-zinc-100 opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
          >
            <Minimize2 className="h-3 w-3" />
            <span>Show Studio bar</span>
            <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1 font-mono text-[9.5px] text-zinc-400">
              Esc
            </kbd>
          </button>
        </div>
      )}

      {/* Top Studio Bar */}
      {!fullscreenPreview && (
        <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-zinc-200 bg-white px-4 dark:border-[#262626] dark:bg-[#0A0A0A]">
          <div className="flex min-w-0 items-center gap-2">
            <Link to="/" aria-label="Back to Library">
              <Button variant="ghost" size="icon" className="h-8 w-8">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>

            {editingTitle ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (titleDraft.trim().length > 0) {
                    updateTitleMutation.mutate(titleDraft.trim());
                  }
                }}
                className="flex items-center gap-1.5"
              >
                <Input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="h-8 w-56 rounded-[4px] text-sm"
                  autoFocus
                  onBlur={() => setEditingTitle(false)}
                />
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(artifact.title);
                  setEditingTitle(true);
                }}
                title="Click to rename"
                className="max-w-[260px] truncate rounded-[4px] px-2 py-1 text-[13.5px] font-medium tracking-[-0.01em] text-zinc-950 transition-colors hover:bg-zinc-100 dark:text-[#F5F5F5] dark:hover:bg-[#1A1A1A] cursor-pointer"
              >
                {artifact.title}
              </button>
            )}

            <span
              aria-hidden="true"
              className="hidden h-4 w-px shrink-0 bg-zinc-200 xl:inline-block dark:bg-[#262626]"
            />

            <span className="hidden h-6 shrink-0 items-center whitespace-nowrap rounded-[3px] border border-zinc-200 bg-zinc-50 px-2 font-mono text-[11px] font-medium text-zinc-600 xl:inline-flex dark:border-[#262626] dark:bg-[#111111] dark:text-[#A3A3A3]">
              {MIME_REGISTRY[artifact.mimeType].label}
            </span>

            <Select
              aria-label="Select artifact version"
              value={activeVersion}
              onChange={(e) => {
                const nextVersion = Number(e.target.value);
                setIframeVersion(nextVersion);
                if (nextVersion === artifact.latestVersionNumber) {
                  void navigate({ to: "/a/$id", params: { id: artifactId } });
                } else {
                  void navigate({
                    to: "/a/$id/v/$version",
                    params: { id: artifactId, version: String(nextVersion) },
                  });
                }
              }}
              className="h-7 w-[72px] px-2 font-mono text-xs tabular-nums"
            >
              {versions.length > 0 ? (
                versions.map((v) => (
                  <option key={v.id} value={v.versionNumber}>
                    v{v.versionNumber}
                  </option>
                ))
              ) : (
                <option value={activeVersion}>v{activeVersion}</option>
              )}
            </Select>

            <Link to="/a/$id/diff" params={{ id: artifactId }}>
              <Button variant="ghost" size="sm" className="hidden h-7 px-2 text-xs sm:inline-flex">
                <GitCompare className="h-3.5 w-3.5" />
                <span>Diff</span>
              </Button>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden h-8 items-center rounded-[4px] border border-zinc-200 bg-zinc-100/80 p-0.5 md:inline-flex dark:border-[#262626] dark:bg-[#111111]">
              {(["preview", "split", "code"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setLayoutMode(mode)}
                  className={cn(
                    "h-full rounded-[3px] px-2.5 text-xs font-medium capitalize transition-colors cursor-pointer",
                    layoutMode === mode
                      ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                      : "text-zinc-500 hover:text-zinc-900 dark:text-[#A3A3A3] dark:hover:text-[#F5F5F5]",
                  )}
                >
                  {mode}
                </button>
              ))}
            </div>

            {(layoutMode !== "preview" || isDirty) && (
              <Button
                variant={isDirty ? "primary" : "outline"}
                size="sm"
                onClick={handleSave}
                disabled={saveVersionMutation.isPending}
                title="Save new version (Cmd+S)"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {saveVersionMutation.isPending ? "Saving…" : isDirty ? "Save *" : "Save"}
                </span>
              </Button>
            )}

            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExportMenuOpen((prev) => !prev)}
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Export</span>
              </Button>
              {exportMenuOpen && (
                <div className="absolute right-0 z-40 mt-1.5 w-52 rounded-lg border border-zinc-200 bg-white p-1.5 shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => {
                      downloadBytes(
                        activeContent,
                        activeFilePath.split("/").pop() ?? "artifact.txt",
                        "text/plain;charset=utf-8",
                      );
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                    <span>Raw ({activeFilePath || artifact.entrypoint})</span>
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
                    onClick={() => void handleDownloadHtml()}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Standalone HTML</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      bridge.requestExport("pdf");
                      setExportMenuOpen(false);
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
                      setExportMenuOpen(false);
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
                      setExportMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Export PNG (Bridge)</span>
                  </button>
                </div>
              )}
            </div>

            <Button variant="primary" size="sm" onClick={() => setShareOpen(true)}>
              <Share2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Share</span>
            </Button>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px bg-zinc-200 sm:inline-block dark:bg-[#262626]"
            />

            <div className="flex items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => forkMutation.mutate()}
                aria-label="Fork artifact"
                title="Fork artifact"
              >
                <GitFork className="h-3.5 w-3.5" />
              </Button>

              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-zinc-500 hover:text-red-500 dark:text-[#8C8C8C] dark:hover:text-red-400"
                onClick={() => setDeleteOpen(true)}
                aria-label="Delete artifact"
                title="Delete artifact"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>

              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                title="Toggle theme"
              >
                {theme === "dark" ? (
                  <Sun className="h-3.5 w-3.5" />
                ) : (
                  <Moon className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>
          </div>
        </header>
      )}

      {/* Live Streaming Status Banner */}
      {!fullscreenPreview && (
        <LiveStreamBanner
          state={stream.state}
          followLive={followLive}
          onToggleFollowLive={() => setFollowLive((prev) => !prev)}
          onDismiss={stream.reset}
        />
      )}

      {/* 409 Conflict Banner */}
      {conflictMessage !== null && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>409 Conflict:</strong> {conflictMessage}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/a/$id/diff" params={{ id: artifactId }}>
              <Button variant="outline" size="sm">
                View Diff
              </Button>
            </Link>
            <Button variant="primary" size="sm" onClick={() => void handleReloadLatest()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload Latest</span>
            </Button>
          </div>
        </div>
      )}

      {saveError !== null && (
        <div
          role="alert"
          className="border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {saveError}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: VFS File Tree + Code Editor */}
        {!fullscreenPreview && layoutMode !== "preview" && (
          <div
            className={cn(
              "flex min-h-0 border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950",
              layoutMode === "code" ? "w-full" : "w-1/2",
            )}
          >
            {/* VFS File Tree */}
            <aside className="flex w-48 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
                <span className="text-[11px] font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
                  Files ({filePaths.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAddingFile((prev) => !prev)}
                  aria-label="Add file"
                  title="Add file"
                  className="rounded p-1 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {addingFile && (
                <form
                  onSubmit={handleAddFile}
                  className="border-b border-zinc-200 p-2 dark:border-zinc-800"
                >
                  <Input
                    value={newFilePath}
                    onChange={(e) => setNewFilePath(e.target.value)}
                    placeholder="components/Chart.tsx"
                    className="h-7 font-mono text-xs"
                    autoFocus
                  />
                  <div className="mt-1.5 flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => {
                        setAddingFile(false);
                        setNewFilePath("");
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                    >
                      Add
                    </Button>
                  </div>
                </form>
              )}

              <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
                {filePaths.map((path) => {
                  const selected = path === activeFilePath;
                  const isEntry = path === artifact.entrypoint;
                  const fileDirty = draftFiles[path] !== originalFiles[path];
                  return (
                    <div
                      key={path}
                      className={cn(
                        "group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs",
                        selected
                          ? "bg-blue-50 font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
                          : "text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveFilePath(path)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono cursor-pointer"
                      >
                        <Code2 className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        <span className="truncate">{path}</span>
                        {fileDirty && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
                        )}
                      </button>
                      {!isEntry && filePaths.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(path)}
                          aria-label={`Delete ${path}`}
                          className="opacity-0 transition-opacity group-hover:opacity-100 text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {assetFiles.map((file) => (
                  <div
                    key={file.path}
                    title={`${file.mimeType}, uploaded asset (kept when you save)`}
                    className="flex items-center gap-1.5 px-2 py-1.5 font-mono text-xs text-zinc-500 dark:text-zinc-400"
                  >
                    <ImageIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    <span className="min-w-0 flex-1 truncate">{file.path}</span>
                    <span className="shrink-0 text-[10px]">
                      {Math.max(1, Math.round(file.sizeBytes / 1024))} KB
                    </span>
                  </div>
                ))}
              </div>
            </aside>

            {/* Code Editor Pane */}
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-3 py-1.5 dark:border-zinc-800">
                <span className="truncate font-mono text-xs text-zinc-600 dark:text-zinc-400">
                  {activeFilePath || artifact.entrypoint}
                </span>
                <input
                  type="text"
                  value={changeSummary}
                  onChange={(e) => setChangeSummary(e.target.value)}
                  placeholder="Optional change summary…"
                  aria-label="Change summary"
                  className="h-7 w-48 rounded border border-zinc-200 bg-transparent px-2 text-xs placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:border-zinc-800"
                />
              </div>

              {loadingFiles ? (
                <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
                  Loading files…
                </div>
              ) : (
                <textarea
                  value={activeContent}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraftFiles((prev) => ({
                      ...prev,
                      [activeFilePath]: value,
                    }));
                  }}
                  spellCheck={false}
                  aria-label={`Code editor for ${activeFilePath}`}
                  className="flex-1 resize-none border-0 bg-white p-4 font-mono text-xs leading-6 text-zinc-900 focus:outline-none dark:bg-zinc-950 dark:text-zinc-100"
                />
              )}
            </div>
          </div>
        )}

        {/* Right: Isolated Preview Pane + Console Drawer */}
        {(fullscreenPreview || layoutMode !== "code") && (
          <div
            className={cn(
              "flex min-h-0 flex-col bg-zinc-100 dark:bg-zinc-900",
              fullscreenPreview || layoutMode === "preview" ? "w-full" : "w-1/2",
            )}
          >
            {/* Preview Toolbar */}
            {!fullscreenPreview && (
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50/70 px-4 dark:border-[#262626] dark:bg-[#000000]">
                <div className="flex items-center gap-2">
                  <div className="inline-flex h-7 items-center rounded-[4px] border border-zinc-200 bg-white p-0.5 dark:border-[#262626] dark:bg-[#111111]">
                    <button
                      type="button"
                      onClick={() => setViewport("desktop")}
                      aria-label="Desktop viewport"
                      title="Desktop (100%)"
                      className={cn(
                        "inline-flex h-full w-7 items-center justify-center rounded-[3px] transition-colors cursor-pointer",
                        viewport === "desktop"
                          ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:text-[#F5F5F5]",
                      )}
                    >
                      <Monitor className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewport("tablet")}
                      aria-label="Tablet viewport 768px"
                      title="Tablet (768px)"
                      className={cn(
                        "inline-flex h-full w-7 items-center justify-center rounded-[3px] transition-colors cursor-pointer",
                        viewport === "tablet"
                          ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:text-[#F5F5F5]",
                      )}
                    >
                      <Tablet className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewport("mobile")}
                      aria-label="Mobile viewport 390px"
                      title="Mobile (390px)"
                      className={cn(
                        "inline-flex h-full w-7 items-center justify-center rounded-[3px] transition-colors cursor-pointer",
                        viewport === "mobile"
                          ? "bg-zinc-900 text-white dark:bg-[#F5F5F5] dark:text-[#000000]"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:text-[#F5F5F5]",
                      )}
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setFullscreenPreview((prev) => !prev)}
                    aria-label={
                      fullscreenPreview ? "Exit fullscreen preview" : "Fullscreen preview"
                    }
                    title="Toggle Fullscreen"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
                  >
                    {fullscreenPreview ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {bridgeSaveToast !== null && (
                    <span
                      role="status"
                      className="inline-flex h-6 items-center gap-1 rounded-[3px] border border-emerald-200 bg-emerald-50 px-2 font-mono text-[10.5px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                    >
                      <Check className="h-3 w-3" />
                      {bridgeSaveToast}
                    </span>
                  )}

                  <span className="inline-flex h-6 items-center gap-1.5 rounded-[3px] border border-zinc-200 bg-white px-2 font-mono text-[10.5px] text-zinc-600 dark:border-[#262626] dark:bg-[#111111] dark:text-[#A3A3A3]">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        bridge.ready
                          ? "bg-emerald-500"
                          : "animate-pulse bg-zinc-400 dark:bg-[#737373]",
                      )}
                    />
                    {bridge.ready ? "Ready" : "Loading"}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setIframeVersion(activeVersion);
                      bridge.reload();
                      setIframeReloadCounter((c) => c + 1);
                    }}
                    aria-label="Reload preview"
                    title="Reload preview"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>

                  {iframeSrc !== null && (
                    <a
                      href={iframeSrc}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open preview in new tab"
                      title="Open preview in new tab"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-[#8C8C8C] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}

                  <span aria-hidden="true" className="h-3.5 w-px bg-zinc-200 dark:bg-[#262626]" />

                  <Button
                    variant={consoleOpen ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => setConsoleOpen((prev) => !prev)}
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    <span>Console</span>
                    {bridge.errors.length > 0 && (
                      <Badge variant="destructive" className="px-1.5 py-0 text-[10px]">
                        {bridge.errors.length}
                      </Badge>
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Sandboxed Preview Iframe Container */}
            <div
              className={cn(
                "flex min-h-0 flex-1 items-center justify-center overflow-auto",
                fullscreenPreview ? "p-0" : "p-2",
              )}
            >
              {iframeSrc !== null ? (
                <iframe
                  key={iframeReloadCounter}
                  ref={iframeRef}
                  title={`Preview of ${artifact.title}`}
                  src={iframeSrc}
                  sandbox={previewSandbox(
                    config,
                    "allow-scripts allow-forms allow-downloads allow-popups allow-modals",
                  )}
                  style={{ width: fullscreenPreview ? "100%" : viewportMaxWidth }}
                  className={cn(
                    "h-full max-w-full bg-white dark:bg-zinc-950",
                    fullscreenPreview
                      ? "w-full border-0"
                      : "rounded-md border border-zinc-200 shadow-xs dark:border-zinc-800",
                  )}
                />
              ) : (
                <p className="text-xs text-zinc-500">Minting preview capability token…</p>
              )}
            </div>

            {/* Console & Errors Drawer */}
            {consoleOpen && (
              <div className="flex h-48 shrink-0 flex-col border-t border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
                <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-1.5 dark:border-zinc-800">
                  <span className="text-xs font-medium">
                    Console ({bridge.logs.length}) · Errors ({bridge.errors.length})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void handleCopyDiagnostics()}
                    >
                      {copiedDiagnostics ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedDiagnostics ? "Copied" : "Copy Diagnostics"}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[11px]"
                      onClick={bridge.clearLogs}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
                <div className="flex-1 space-y-1 overflow-y-auto p-2 font-mono text-xs">
                  {bridge.errors.map((err) => (
                    <div
                      key={err.id}
                      className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                    >
                      <div className="font-semibold">{err.message}</div>
                      {err.stack !== undefined && (
                        <pre className="mt-1 overflow-x-auto text-[10px] opacity-80">
                          {err.stack}
                        </pre>
                      )}
                    </div>
                  ))}
                  {bridge.logs.map((entry) => (
                    <div
                      key={entry.id}
                      className={cn(
                        "rounded px-2 py-1",
                        entry.level === "error" && "bg-red-500/10 text-red-700 dark:text-red-300",
                        entry.level === "warn" &&
                          "bg-amber-500/10 text-amber-800 dark:text-amber-300",
                      )}
                    >
                      <span className="mr-2 text-[10px] uppercase opacity-60">[{entry.level}]</span>
                      <span>{entry.args.join(" ")}</span>
                    </div>
                  ))}
                  {bridge.errors.length === 0 && bridge.logs.length === 0 && (
                    <p className="p-2 text-zinc-400">No console output or runtime errors.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Share Modal */}
      <Modal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Share Artifact"
        description="Manage visibility, create public or pinned share links, and copy embed snippets."
        className="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="share-visibility" className="block text-sm font-medium">
              Artifact Visibility
            </label>
            <Select
              id="share-visibility"
              value={artifact.visibility}
              onChange={(e) => updateVisibilityMutation.mutate(e.target.value as Visibility)}
            >
              {VISIBILITIES.map((vis) => (
                <option key={vis} value={vis}>
                  {vis.charAt(0).toUpperCase() + vis.slice(1)}
                </option>
              ))}
            </Select>
          </div>

          {workspace !== undefined && workspace.sitesHost !== null && (
            <form
              className="space-y-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                publishSiteMutation.mutate();
              }}
            >
              <label htmlFor="site-name" className="block text-sm font-medium">
                Site Address
              </label>
              {workspace.alias === null ? (
                <p className="text-xs text-zinc-500">
                  Choose a workspace alias in{" "}
                  <Link to="/settings" className="text-blue-600 hover:underline dark:text-blue-400">
                    Settings
                  </Link>{" "}
                  first.
                </p>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    <Input
                      id="site-name"
                      value={siteNameValue}
                      onChange={(e) => setSiteName(e.target.value.trim().toLowerCase())}
                      placeholder="storefront"
                      className="h-8 font-mono text-xs"
                    />
                    <span className="shrink-0 font-mono text-xs text-zinc-500">
                      -{workspace.alias}.{workspace.sitesHost}
                    </span>
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={
                        publishSiteMutation.isPending ||
                        !siteNameSchema.safeParse(siteNameValue).success ||
                        (siteIsPrivate &&
                          !sitePasswordSchema.safeParse(sitePassword).success &&
                          !(sitePassword === "" && artifact.hasSitePassword === true))
                      }
                    >
                      {publishSiteMutation.isPending ? "Publishing…" : "Publish"}
                    </Button>
                  </div>
                  <Select
                    aria-label="Who can open the site"
                    value={siteIsPrivate ? "password" : "open"}
                    onChange={(e) => setSiteIsPrivateDraft(e.target.value === "password")}
                  >
                    <option value="open">Anyone with the address</option>
                    <option value="password">Anyone with the password</option>
                  </Select>
                  {siteIsPrivate && (
                    <Input
                      type="password"
                      aria-label="Site password"
                      autoComplete="new-password"
                      maxLength={128}
                      value={sitePassword}
                      onChange={(e) => setSitePassword(e.target.value)}
                      placeholder={
                        artifact.hasSitePassword === true
                          ? "New password (leave empty to keep the current one)"
                          : "Password, at least 8 characters"
                      }
                      className="h-8 text-xs"
                    />
                  )}
                  {publishSiteMutation.isError && (
                    <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                      {publishSiteMutation.error instanceof ApiClientError
                        ? publishSiteMutation.error.message
                        : "Failed to publish"}
                    </p>
                  )}
                  {publishedSiteUrl !== null && (
                    <a
                      href={publishedSiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-mono text-xs text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {publishedSiteUrl}
                    </a>
                  )}
                  <p className="text-xs text-zinc-500">
                    The site shows the version you published, until you publish again.
                    {siteIsPrivate &&
                      " Visitors stay signed in for 7 days. A new password signs everyone out."}
                  </p>
                </>
              )}
            </form>
          )}

          <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={sharePinned}
                  onChange={(e) => setSharePinned(e.target.checked)}
                />
                <span>Pin to current version (v{activeVersion})</span>
              </label>
              <Input
                type="number"
                min={1}
                placeholder="Expires (days)"
                value={shareExpiresDays}
                onChange={(e) => setShareExpiresDays(e.target.value)}
                className="h-8 w-36 text-xs"
              />
            </div>
            <Button
              variant="primary"
              size="sm"
              className="w-full"
              disabled={createShareMutation.isPending}
              onClick={() => createShareMutation.mutate()}
            >
              {createShareMutation.isPending ? "Creating link…" : "Create Share Link"}
            </Button>
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
              Active Share Links
            </h3>
            {sharesQuery.isLoading ? (
              <p className="text-xs text-zinc-500">Loading share links…</p>
            ) : (sharesQuery.data?.items ?? []).filter((s) => s.revokedAt === null).length === 0 ? (
              <p className="text-xs text-zinc-500">No active share links yet.</p>
            ) : (
              <div className="space-y-2">
                {(sharesQuery.data?.items ?? [])
                  .filter((s) => s.revokedAt === null)
                  .map((share) => {
                    const shareUrl = `${window.location.origin}/s/${share.slug}`;
                    const embedCode = `<iframe src="${previewOrigin}/s/${share.slug}" width="100%" height="600" style="border:0" sandbox="${previewSandbox(config, "allow-scripts allow-forms allow-downloads allow-popups")}"></iframe>`;
                    return (
                      <div
                        key={share.id}
                        className="rounded-lg border border-zinc-200 p-3 text-xs dark:border-zinc-800"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Link
                            to="/s/$slug"
                            params={{ slug: share.slug }}
                            className="truncate font-mono font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            /s/{share.slug}
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-red-500"
                            onClick={() => revokeShareMutation.mutate(share.id)}
                          >
                            Revoke
                          </Button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            onClick={() => void handleCopyText(`url-${share.id}`, shareUrl)}
                          >
                            {copiedShareKey === `url-${share.id}` ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>Copy URL</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            onClick={() => void handleCopyText(`embed-${share.id}`, embedCode)}
                          >
                            {copiedShareKey === `embed-${share.id}` ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>Copy Embed</span>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete Artifact"
        description={`Are you sure you want to delete "${artifact.title}"? This action cannot be undone.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setDeleteOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate()}
          >
            {deleteMutation.isPending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
