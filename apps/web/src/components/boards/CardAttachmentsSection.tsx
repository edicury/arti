import {
  type BoardCardAttachment,
  type BoardCardDetailResponse,
  type BoardDetailResponse,
  type ListBoardCardAttachmentsResponse,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
} from "@arti/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileCode,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { apiClient } from "../../lib/api-client";
import { Button, cn } from "../ui";
import {
  ATTACHMENT_ACCEPT_ATTRIBUTE,
  createObjectUrlStore,
  extractPastedImageFiles,
  formatAttachmentUploadError,
  formatFileSize,
  getAdjacentAttachmentId,
  getAttachmentPreviewKind,
  isRasterImageMimeType,
  isTextPreviewMimeType,
  MAX_TEXT_PREVIEW_BYTES,
  type ObjectUrlStore,
} from "./attachment-helpers";
import { formatRelativeTime } from "./board-helpers";

export interface CardAttachmentsSectionProps {
  readonly boardId: string;
  readonly cardId: string;
  readonly initialAttachmentCount?: number | undefined;
  readonly onPreviewOpenChange?: ((open: boolean) => void) | undefined;
}

interface CachedTextPreview {
  readonly content: string;
  readonly truncated: boolean;
}

interface UploadProgressState {
  readonly currentIndex: number;
  readonly total: number;
  readonly filename: string;
}

function renderAttachmentTypeIcon(mimeType: string) {
  if (isRasterImageMimeType(mimeType)) {
    return <ImageIcon className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />;
  }
  if (mimeType === "text/csv") {
    return <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
  }
  if (mimeType === "application/json") {
    return <FileCode className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
  }
  if (mimeType === "application/pdf" || mimeType === "text/plain" || mimeType === "text/markdown") {
    return <FileText className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />;
  }
  return <Paperclip className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />;
}

export function CardAttachmentsSection({
  boardId,
  cardId,
  initialAttachmentCount = 0,
  onPreviewOpenChange,
}: CardAttachmentsSectionProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const urlStoreRef = useRef<ObjectUrlStore | null>(null);
  if (urlStoreRef.current === null) {
    urlStoreRef.current = createObjectUrlStore();
  }

  const [isDragActive, setIsDragActive] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  // Authenticated object URLs for raster image thumbnails
  const [thumbnailUrls, setThumbnailUrls] = useState<Readonly<Record<string, string>>>({});
  const [failedThumbnailIds, setFailedThumbnailIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const loadingThumbnailIdsRef = useRef<Set<string>>(new Set());

  // Unified attachment preview modal state
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);
  const [textPreviews, setTextPreviews] = useState<Readonly<Record<string, CachedTextPreview>>>({});
  const [previewLoadError, setPreviewLoadError] = useState<string | null>(null);

  const attachmentsQuery = useQuery({
    queryKey: ["board-card-attachments", boardId, cardId],
    queryFn: () =>
      apiClient.listCardAttachments(boardId, cardId, { limit: MAX_BOARD_ATTACHMENTS_PER_CARD }),
  });

  const attachments = attachmentsQuery.data?.attachments ?? [];
  const totalCount = attachmentsQuery.data?.total ?? initialAttachmentCount;

  const previewIndex = useMemo(() => {
    if (previewAttachmentId === null) return -1;
    return attachments.findIndex((att) => att.id === previewAttachmentId);
  }, [attachments, previewAttachmentId]);

  const activePreviewAttachment = previewIndex >= 0 ? (attachments[previewIndex] ?? null) : null;
  const isPreviewOpen = activePreviewAttachment !== null;
  const canNavigatePreview = attachments.length > 1;

  useEffect(() => {
    onPreviewOpenChange?.(isPreviewOpen);
  }, [isPreviewOpen, onPreviewOpenChange]);

  // Synchronize parent caches so BoardDetailPage tiles & CardDetailDrawer reflect count immediately
  const syncCardAttachmentCount = useCallback(
    (nextCount: number): void => {
      queryClient.setQueryData<BoardDetailResponse>(["board", boardId], (prev) => {
        if (prev === undefined) return prev;
        return {
          ...prev,
          cards: prev.cards.map((c) =>
            c.id === cardId ? { ...c, attachmentCount: nextCount } : c,
          ),
        };
      });

      queryClient.setQueryData<BoardCardDetailResponse>(["board-card", boardId, cardId], (prev) => {
        if (prev === undefined) return prev;
        return {
          ...prev,
          card: {
            ...prev.card,
            attachmentCount: nextCount,
          },
        };
      });
    },
    [queryClient, boardId, cardId],
  );

  // Reset per-card state & revoke object URLs on card switch or unmount
  const cardScopeKey = `${boardId}:${cardId}`;
  const activeScopeRef = useRef(cardScopeKey);
  useEffect(() => {
    activeScopeRef.current = cardScopeKey;
    const store = urlStoreRef.current;
    loadingThumbnailIdsRef.current.clear();
    setThumbnailUrls({});
    setFailedThumbnailIds(new Set());
    setPreviewAttachmentId(null);
    setTextPreviews({});
    setPreviewLoadError(null);
    setConfirmDeleteId(null);
    setErrorMsg(null);
    setStatusMessage(null);
    setIsDragActive(false);
    dragDepthRef.current = 0;

    return () => {
      store?.revokeAll();
      loadingThumbnailIdsRef.current.clear();
    };
  }, [cardScopeKey]);

  const handleStepPreview = useCallback(
    (direction: "prev" | "next"): void => {
      if (previewAttachmentId === null) return;
      const nextId = getAdjacentAttachmentId(attachments, previewAttachmentId, direction);
      if (nextId !== null) {
        setPreviewLoadError(null);
        setPreviewAttachmentId(nextId);
      }
    },
    [attachments, previewAttachmentId],
  );

  // Keyboard navigation while attachment preview is open: Escape, ArrowLeft, ArrowRight, Home, End
  useEffect(() => {
    if (!isPreviewOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPreviewAttachmentId(null);
        setPreviewLoadError(null);
        return;
      }
      if (!canNavigatePreview) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        handleStepPreview("prev");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        handleStepPreview("next");
      } else if (event.key === "Home") {
        const first = attachments[0];
        if (first !== undefined) {
          event.preventDefault();
          event.stopPropagation();
          setPreviewLoadError(null);
          setPreviewAttachmentId(first.id);
        }
      } else if (event.key === "End") {
        const last = attachments[attachments.length - 1];
        if (last !== undefined) {
          event.preventDefault();
          event.stopPropagation();
          setPreviewLoadError(null);
          setPreviewAttachmentId(last.id);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [attachments, canNavigatePreview, handleStepPreview, isPreviewOpen]);

  // Load image blob or text content on demand whenever the active preview attachment changes
  useEffect(() => {
    if (activePreviewAttachment === null) return;
    const kind = getAttachmentPreviewKind(activePreviewAttachment.detectedMimeType);
    if (kind === "unsupported") {
      setLoadingPreviewId(null);
      setPreviewLoadError(null);
      return;
    }

    if (kind === "image") {
      const store = urlStoreRef.current;
      if (store?.has(activePreviewAttachment.id)) {
        setLoadingPreviewId(null);
        setPreviewLoadError(null);
        return;
      }
      const controller = new AbortController();
      setLoadingPreviewId(activePreviewAttachment.id);
      setPreviewLoadError(null);
      void apiClient
        .downloadCardAttachmentBlob(boardId, cardId, activePreviewAttachment.id, {
          signal: controller.signal,
        })
        .then(({ blob }) => {
          if (controller.signal.aborted || urlStoreRef.current === null) return;
          const objectUrl = urlStoreRef.current.set(activePreviewAttachment.id, blob);
          setThumbnailUrls((prev) => ({ ...prev, [activePreviewAttachment.id]: objectUrl }));
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setPreviewLoadError(formatAttachmentUploadError(err));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingPreviewId((current) =>
              current === activePreviewAttachment.id ? null : current,
            );
          }
        });
      return () => controller.abort();
    }

    if (kind === "text") {
      if (textPreviews[activePreviewAttachment.id] !== undefined) {
        setLoadingPreviewId(null);
        setPreviewLoadError(null);
        return;
      }
      const controller = new AbortController();
      setLoadingPreviewId(activePreviewAttachment.id);
      setPreviewLoadError(null);
      void apiClient
        .downloadCardAttachmentBlob(boardId, cardId, activePreviewAttachment.id, {
          signal: controller.signal,
        })
        .then(async ({ blob }) => {
          if (controller.signal.aborted) return;
          const truncated = blob.size > MAX_TEXT_PREVIEW_BYTES;
          const slice = truncated ? blob.slice(0, MAX_TEXT_PREVIEW_BYTES) : blob;
          const content = await slice.text();
          if (controller.signal.aborted) return;
          setTextPreviews((prev) => ({
            ...prev,
            [activePreviewAttachment.id]: { content, truncated },
          }));
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setPreviewLoadError(formatAttachmentUploadError(err));
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoadingPreviewId((current) =>
              current === activePreviewAttachment.id ? null : current,
            );
          }
        });
      return () => controller.abort();
    }
  }, [activePreviewAttachment, boardId, cardId, textPreviews]);

  // Fetch authenticated blobs for raster image thumbnails and revoke stale ones
  const rasterImageAttachments = useMemo(
    () => attachments.filter((att) => isRasterImageMimeType(att.detectedMimeType)),
    [attachments],
  );

  useEffect(() => {
    const store = urlStoreRef.current;
    if (store === null) return;

    const activeIds = new Set(rasterImageAttachments.map((att) => att.id));
    const revoked = store.retainOnly(activeIds);
    if (revoked.length > 0) {
      setThumbnailUrls((prev) => {
        const next = { ...prev };
        for (const id of revoked) {
          delete next[id];
        }
        return next;
      });
    }

    const controller = new AbortController();

    for (const att of rasterImageAttachments) {
      if (
        store.has(att.id) ||
        loadingThumbnailIdsRef.current.has(att.id) ||
        failedThumbnailIds.has(att.id)
      ) {
        continue;
      }

      loadingThumbnailIdsRef.current.add(att.id);
      void apiClient
        .downloadCardAttachmentBlob(boardId, cardId, att.id, { signal: controller.signal })
        .then(({ blob }) => {
          if (controller.signal.aborted) return;
          const objectUrl = store.set(att.id, blob);
          setThumbnailUrls((prev) => ({ ...prev, [att.id]: objectUrl }));
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setFailedThumbnailIds((prev) => {
            const next = new Set(prev);
            next.add(att.id);
            return next;
          });
        })
        .finally(() => {
          loadingThumbnailIdsRef.current.delete(att.id);
        });
    }

    return () => {
      controller.abort();
    };
  }, [boardId, cardId, rasterImageAttachments, failedThumbnailIds]);

  const uploadFiles = useCallback(
    async (files: readonly File[]): Promise<void> => {
      if (files.length === 0) return;

      setErrorMsg(null);
      setStatusMessage(null);

      const errors: string[] = [];
      let uploadedCount = 0;

      try {
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          if (file === undefined) continue;
          setUploadProgress({
            currentIndex: i + 1,
            total: files.length,
            filename: file.name || "attachment",
          });

          try {
            const created = await apiClient.uploadCardAttachment(boardId, cardId, file);
            uploadedCount += 1;

            // Update local attachments cache immediately
            let nextTotal = totalCount + uploadedCount;
            queryClient.setQueryData<ListBoardCardAttachmentsResponse>(
              ["board-card-attachments", boardId, cardId],
              (prev) => {
                if (prev === undefined) {
                  nextTotal = 1;
                  return {
                    attachments: [created],
                    total: 1,
                    limit: MAX_BOARD_ATTACHMENTS_PER_CARD,
                    offset: 0,
                  };
                }
                const alreadyPresent = prev.attachments.some((a) => a.id === created.id);
                if (alreadyPresent) {
                  nextTotal = prev.total;
                  return prev;
                }
                nextTotal = prev.total + 1;
                return {
                  ...prev,
                  attachments: [created, ...prev.attachments],
                  total: nextTotal,
                };
              },
            );
            syncCardAttachmentCount(nextTotal);
          } catch (err) {
            const formatted = formatAttachmentUploadError(err);
            errors.push(`${file.name || "File"}: ${formatted}`);
          }
        }
      } finally {
        setUploadProgress(null);
      }

      if (uploadedCount > 0) {
        setStatusMessage(
          uploadedCount === 1 ? "Uploaded 1 attachment." : `Uploaded ${uploadedCount} attachments.`,
        );
        void queryClient.invalidateQueries({
          queryKey: ["board-card-attachments", boardId, cardId],
        });
        void queryClient.invalidateQueries({ queryKey: ["board-card", boardId, cardId] });
        void queryClient.invalidateQueries({ queryKey: ["board", boardId] });
      }

      if (errors.length > 0) {
        setErrorMsg(errors.join(" "));
      }
    },
    [boardId, cardId, queryClient, syncCardAttachmentCount, totalCount],
  );

  // Clipboard image paste handler (active only while drawer / section is mounted)
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent): void => {
      const imageFiles = extractPastedImageFiles(event.clipboardData, {
        target: event.target,
      });
      if (imageFiles.length === 0) {
        return;
      }
      event.preventDefault();
      void uploadFiles(imageFiles);
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [uploadFiles]);

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      apiClient.deleteCardAttachment(boardId, cardId, attachmentId),
    onSuccess: (_data, attachmentId) => {
      urlStoreRef.current?.revoke(attachmentId);
      setThumbnailUrls((prev) => {
        if (!(attachmentId in prev)) return prev;
        const next = { ...prev };
        delete next[attachmentId];
        return next;
      });
      if (previewAttachmentId === attachmentId) {
        const nextId = getAdjacentAttachmentId(attachments, attachmentId, "next");
        setPreviewAttachmentId(nextId !== attachmentId ? nextId : null);
      }
      setTextPreviews((prev) => {
        if (!(attachmentId in prev)) return prev;
        const next = { ...prev };
        delete next[attachmentId];
        return next;
      });
      setConfirmDeleteId(null);
      setErrorMsg(null);
      setStatusMessage("Attachment removed.");

      let nextTotal = Math.max(0, totalCount - 1);
      queryClient.setQueryData<ListBoardCardAttachmentsResponse>(
        ["board-card-attachments", boardId, cardId],
        (prev) => {
          if (prev === undefined) return prev;
          const remaining = prev.attachments.filter((a) => a.id !== attachmentId);
          nextTotal = Math.max(0, prev.total - 1);
          return {
            ...prev,
            attachments: remaining,
            total: nextTotal,
          };
        },
      );
      syncCardAttachmentCount(nextTotal);

      void queryClient.invalidateQueries({
        queryKey: ["board-card-attachments", boardId, cardId],
      });
      void queryClient.invalidateQueries({ queryKey: ["board-card", boardId, cardId] });
      void queryClient.invalidateQueries({ queryKey: ["board", boardId] });
    },
    onError: (err) => {
      setErrorMsg(formatAttachmentUploadError(err));
    },
  });

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = event.target.files;
    if (selected !== null && selected.length > 0) {
      void uploadFiles(Array.from(selected));
    }
    event.target.value = "";
  };

  const handleDragEnter = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    if (!isDragActive) {
      setIsDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    const droppedFiles = event.dataTransfer.files;
    if (droppedFiles !== null && droppedFiles.length > 0) {
      void uploadFiles(Array.from(droppedFiles));
    }
  };

  const handleDownload = async (attachment: BoardCardAttachment): Promise<void> => {
    setErrorMsg(null);
    setDownloadingId(attachment.id);
    try {
      const { blob, filename } = await apiClient.downloadCardAttachmentBlob(
        boardId,
        cardId,
        attachment.id,
      );
      const downloadUrl = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = downloadUrl;
        anchor.download = filename ?? attachment.filename;
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        URL.revokeObjectURL(downloadUrl);
      }
    } catch (err) {
      setErrorMsg(formatAttachmentUploadError(err));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleOpenPreview = (attachment: BoardCardAttachment): void => {
    setErrorMsg(null);
    setPreviewLoadError(null);
    setPreviewAttachmentId(attachment.id);
  };

  const isUploading = uploadProgress !== null;

  return (
    <section
      aria-label="Attachments"
      className="space-y-3 border-t border-zinc-200 pt-5 dark:border-zinc-800"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase dark:text-zinc-400">
          <Paperclip className="h-3.5 w-3.5" />
          <span>Attachments ({totalCount})</span>
        </h3>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT_ATTRIBUTE}
          onChange={handleFileInputChange}
          className="sr-only"
          aria-label="Choose files to attach"
        />

        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
          className="h-7 px-2.5 text-xs"
        >
          {isUploading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Upload className="h-3 w-3" />
          )}
          <span>{isUploading ? "Uploading…" : "Upload file"}</span>
        </Button>
      </div>

      {/* Drag-and-drop zone */}
      <button
        type="button"
        disabled={isUploading}
        aria-label="Drop files here, press Enter to browse, or paste an image"
        onClick={() => {
          if (!isUploading) {
            fileInputRef.current?.click();
          }
        }}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex w-full cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-300",
          isDragActive
            ? "border-indigo-500 bg-indigo-50/70 text-indigo-700 dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-200"
            : "border-zinc-300 bg-zinc-50/60 text-zinc-600 hover:border-zinc-400 hover:bg-zinc-100/60 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-zinc-400 dark:hover:border-zinc-600 dark:hover:bg-zinc-900/70",
          isUploading && "pointer-events-none opacity-70",
        )}
      >
        <div className="flex items-center gap-2 text-xs font-medium">
          <Upload className="h-3.5 w-3.5 shrink-0" />
          <span>
            {isDragActive
              ? "Drop files to attach to this card"
              : "Drop files here, click to browse, or paste an image (⌘V / Ctrl+V)"}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
          PNG, JPEG, WebP, GIF, PDF, TXT, Markdown, CSV, JSON · Max 20 MB per file
        </p>
      </button>

      {/* Live status & error announcements */}
      <div role="status" aria-live="polite" className="space-y-2">
        {uploadProgress !== null && (
          <div className="flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            <span className="truncate">
              Uploading {uploadProgress.currentIndex} of {uploadProgress.total}:{" "}
              <span className="font-medium">{uploadProgress.filename}</span>
            </span>
          </div>
        )}

        {statusMessage !== null && uploadProgress === null && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              aria-label="Dismiss status message"
              className="cursor-pointer rounded p-0.5 hover:bg-emerald-200/60 dark:hover:bg-emerald-900/60"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {errorMsg !== null && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Dismiss attachment error"
              className="cursor-pointer rounded p-0.5 hover:bg-red-200/60 dark:hover:bg-red-900/60"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Attachment list */}
      {attachmentsQuery.isLoading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-zinc-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Loading attachments…</span>
        </div>
      ) : attachmentsQuery.isError ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          Failed to load attachments. Try reopening the card.
        </p>
      ) : attachments.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">No attachments yet.</p>
      ) : (
        <ul className="space-y-2">
          {attachments.map((att) => {
            const isImage = isRasterImageMimeType(att.detectedMimeType);
            const isText = isTextPreviewMimeType(att.detectedMimeType);
            const thumbUrl = thumbnailUrls[att.id];
            const isConfirmingDelete = confirmDeleteId === att.id;
            const isDeletingThis =
              deleteAttachmentMutation.isPending && deleteAttachmentMutation.variables === att.id;
            const isDownloadingThis = downloadingId === att.id;
            const isLoadingPreviewThis = loadingPreviewId === att.id;

            return (
              <li
                key={att.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-xs dark:border-zinc-800 dark:bg-zinc-900/60"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {/* Thumbnail or file icon */}
                  {isImage ? (
                    <button
                      type="button"
                      onClick={() => handleOpenPreview(att)}
                      title={`Preview ${att.filename}`}
                      aria-label={`Preview image ${att.filename}`}
                      className="relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-zinc-200 bg-zinc-100 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:focus-visible:ring-zinc-300"
                    >
                      {thumbUrl !== undefined ? (
                        <img
                          src={thumbUrl}
                          alt={att.filename}
                          className="h-full w-full object-cover"
                        />
                      ) : failedThumbnailIds.has(att.id) ? (
                        <ImageIcon className="h-4 w-4 text-zinc-400" />
                      ) : (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />
                      )}
                    </button>
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                      {renderAttachmentTypeIcon(att.detectedMimeType)}
                    </div>
                  )}

                  {/* Filename & metadata */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Paperclip className="h-3 w-3 shrink-0 text-zinc-400" />
                      <span
                        title={att.filename}
                        className="truncate font-medium text-zinc-900 dark:text-zinc-100"
                      >
                        {att.filename}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono">{formatFileSize(att.sizeBytes)}</span>
                      <span>·</span>
                      <span className="truncate">{att.createdBy}</span>
                      <span>·</span>
                      <span title={new Date(att.createdAt).toLocaleString()}>
                        {formatRelativeTime(att.createdAt)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {isImage && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isLoadingPreviewThis}
                      onClick={() => handleOpenPreview(att)}
                      aria-label={`Preview ${att.filename}`}
                      title="Preview image"
                      className="h-7 px-2 text-[11px]"
                    >
                      {isLoadingPreviewThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden sm:inline">Preview</span>
                    </Button>
                  )}

                  {isText && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isLoadingPreviewThis}
                      onClick={() => handleOpenPreview(att)}
                      aria-label={`Preview text of ${att.filename}`}
                      title="Preview as plain text"
                      className="h-7 px-2 text-[11px]"
                    >
                      {isLoadingPreviewThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      <span className="hidden sm:inline">Preview</span>
                    </Button>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isDownloadingThis}
                    onClick={() => void handleDownload(att)}
                    aria-label={`Download ${att.filename}`}
                    title="Download"
                    className="h-7 px-2 text-[11px]"
                  >
                    {isDownloadingThis ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span className="hidden sm:inline">Download</span>
                  </Button>

                  {isConfirmingDelete ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        disabled={isDeletingThis}
                        onClick={() => deleteAttachmentMutation.mutate(att.id)}
                        className="h-7 px-2 text-[11px]"
                      >
                        {isDeletingThis ? "Removing…" : "Remove"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isDeletingThis}
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-7 px-1.5 text-[11px]"
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setConfirmDeleteId(att.id)}
                      aria-label={`Remove ${att.filename}`}
                      title="Remove attachment"
                      className="h-7 w-7 text-zinc-400 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Unified Attachment Preview Modal with < / > and keyboard navigation */}
      {activePreviewAttachment !== null &&
        (() => {
          const previewKind = getAttachmentPreviewKind(activePreviewAttachment.detectedMimeType);
          const activeText = textPreviews[activePreviewAttachment.id];
          const activeImageUrl = thumbnailUrls[activePreviewAttachment.id];
          const isDarkSurface = previewKind === "image";

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Attachment preview: ${activePreviewAttachment.filename}`}
              className="fixed inset-0 z-[60] flex items-center justify-center p-4 sm:px-16"
            >
              <button
                type="button"
                aria-label="Close attachment preview"
                onClick={() => {
                  setPreviewAttachmentId(null);
                  setPreviewLoadError(null);
                }}
                className="fixed inset-0 bg-black/75 backdrop-blur-xs"
              />

              {canNavigatePreview && (
                <button
                  type="button"
                  aria-label="Previous attachment"
                  title="Previous attachment (←)"
                  onClick={() => handleStepPreview("prev")}
                  className="fixed left-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-zinc-700/80 bg-zinc-950/90 text-zinc-100 shadow-lg backdrop-blur-xs transition-colors hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:left-5 sm:h-11 sm:w-11"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              <div
                className={cn(
                  "relative z-10 flex max-h-[90vh] flex-col overflow-hidden rounded-xl border shadow-2xl",
                  previewKind === "text"
                    ? "w-full max-w-3xl border-zinc-200 bg-white text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50"
                    : previewKind === "image"
                      ? "max-w-[90vw] border-zinc-700 bg-zinc-950 text-zinc-50"
                      : "w-full max-w-md border-zinc-200 bg-white text-zinc-950 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50",
                )}
              >
                <div
                  className={cn(
                    "flex items-center justify-between gap-4 border-b px-4 py-2.5 text-xs",
                    isDarkSurface ? "border-zinc-800" : "border-zinc-200 dark:border-zinc-800",
                  )}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium">{activePreviewAttachment.filename}</p>
                      {canNavigatePreview && (
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium",
                            isDarkSurface
                              ? "bg-zinc-800 text-zinc-300"
                              : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
                          )}
                        >
                          {previewIndex + 1} / {attachments.length}
                        </span>
                      )}
                    </div>
                    <p
                      className={cn(
                        "font-mono text-[11px]",
                        isDarkSurface ? "text-zinc-400" : "text-zinc-500 dark:text-zinc-400",
                      )}
                    >
                      {formatFileSize(activePreviewAttachment.sizeBytes)} ·{" "}
                      {activePreviewAttachment.detectedMimeType}
                      {previewKind === "text" && activeText?.truncated
                        ? " · showing first 200 KB"
                        : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownload(activePreviewAttachment)}
                      className={cn(
                        "h-7 px-2.5 text-[11px]",
                        isDarkSurface &&
                          "border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800",
                      )}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download</span>
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Close preview"
                      onClick={() => {
                        setPreviewAttachmentId(null);
                        setPreviewLoadError(null);
                      }}
                      className={cn(
                        "h-7 w-7",
                        isDarkSurface && "text-zinc-300 hover:bg-zinc-800 hover:text-white",
                      )}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {previewLoadError !== null ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center text-xs text-red-400">
                    <AlertCircle className="h-5 w-5" />
                    <p>{previewLoadError}</p>
                  </div>
                ) : previewKind === "image" ? (
                  <div className="flex items-center justify-center overflow-auto bg-zinc-900/60 p-4">
                    {activeImageUrl !== undefined ? (
                      <img
                        src={activeImageUrl}
                        alt={activePreviewAttachment.filename}
                        className="max-h-[75vh] max-w-[80vw] rounded object-contain"
                      />
                    ) : (
                      <div className="flex items-center gap-2 py-12 text-xs text-zinc-400">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Loading image…</span>
                      </div>
                    )}
                  </div>
                ) : previewKind === "text" ? (
                  activeText !== undefined ? (
                    <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-zinc-50 p-4 font-mono text-xs leading-relaxed text-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-200">
                      {activeText.content}
                    </pre>
                  ) : (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-500 dark:text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Loading text preview…</span>
                    </div>
                  )
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                      {renderAttachmentTypeIcon(activePreviewAttachment.detectedMimeType)}
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-medium">{activePreviewAttachment.filename}</p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Inline preview isn&apos;t available for{" "}
                        <span className="font-mono">
                          {activePreviewAttachment.detectedMimeType}
                        </span>
                        .
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownload(activePreviewAttachment)}
                      className="h-8 px-3 text-xs"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download file</span>
                    </Button>
                  </div>
                )}
              </div>

              {canNavigatePreview && (
                <button
                  type="button"
                  aria-label="Next attachment"
                  title="Next attachment (→)"
                  onClick={() => handleStepPreview("next")}
                  className="fixed right-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-zinc-700/80 bg-zinc-950/90 text-zinc-100 shadow-lg backdrop-blur-xs transition-colors hover:border-zinc-500 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:right-5 sm:h-11 sm:w-11"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>
          );
        })()}
    </section>
  );
}
