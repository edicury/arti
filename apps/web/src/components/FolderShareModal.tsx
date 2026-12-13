import type { FolderSummary, Visibility } from "@arti/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, Globe, Info, Link2, Lock } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ApiClientError, apiClient } from "../lib/api-client";
import { Badge, Button, cn, Input, Modal } from "./ui";

export interface FolderShareModalProps {
  readonly open: boolean;
  readonly folder: FolderSummary | null;
  readonly onClose: () => void;
}

const VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly value: Visibility;
  readonly label: string;
  readonly description: string;
}> = [
  {
    value: "private",
    label: "Private",
    description: "Only visible to your workspace.",
  },
  {
    value: "unlisted",
    label: "Unlisted",
    description: "Anyone with the link can view.",
  },
  {
    value: "public",
    label: "Public",
    description: "Publicly accessible via share URL.",
  },
];

export function FolderShareModal({ open, folder, onClose }: FolderShareModalProps) {
  const queryClient = useQueryClient();
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [customSlug, setCustomSlug] = useState("");
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || folder === null) {
      return;
    }
    setVisibility(folder.visibility);
    setCustomSlug(folder.slug ?? "");
    setActiveSlug(folder.slug);
    setCopied(false);
    setError(null);
  }, [open, folder]);

  const publishMutation = useMutation({
    mutationFn: async () => {
      if (folder === null) {
        throw new Error("No folder selected");
      }
      if (visibility === "private") {
        const updated = await apiClient.updateFolder(folder.id, { visibility: "private" });
        return { visibility: updated.visibility, slug: updated.slug };
      }
      const trimmedSlug = customSlug.trim();
      const res = await apiClient.publishFolder(folder.id, {
        visibility,
        ...(trimmedSlug.length > 0 ? { slug: trimmedSlug } : {}),
      });
      return { visibility: res.folder.visibility, slug: res.slug };
    },
    onSuccess: (result) => {
      setError(null);
      setActiveSlug(result.slug);
      setCustomSlug(result.slug ?? "");
      void queryClient.invalidateQueries({ queryKey: ["folders"] });
    },
    onError: (err) => {
      setError(err instanceof ApiClientError ? err.message : "Failed to update folder sharing");
    },
  });

  const shareOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const shareUrl =
    visibility !== "private" && activeSlug !== null && activeSlug.length > 0
      ? `${shareOrigin}/f/${encodeURIComponent(activeSlug)}`
      : null;

  const handleCopy = async (): Promise<void> => {
    if (shareUrl === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Could not copy URL to clipboard");
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(null);
    publishMutation.mutate();
  };

  return (
    <Modal
      open={open && folder !== null}
      onClose={onClose}
      title={folder !== null ? `Share "${folder.name}"` : "Share Folder"}
      description="Control public link access for this folder and its nested hierarchy."
      className="max-w-lg dark:border-[#262626] dark:bg-[#0A0A0A]"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error !== null && (
          <p
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {error}
          </p>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-700 dark:text-[#D4D4D4]">
              Visibility
            </span>
            {folder !== null && (
              <Badge
                variant="outline"
                className="font-mono text-[10px] uppercase dark:border-[#262626] dark:text-[#A3A3A3]"
              >
                Current: {folder.visibility}
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            {VISIBILITY_OPTIONS.map((opt) => {
              const selected = visibility === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setVisibility(opt.value)}
                  className={cn(
                    "flex flex-col items-start rounded-md border p-2.5 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-zinc-900 bg-zinc-100 text-zinc-950 dark:border-[#F5F5F5] dark:bg-[#1A1A1A] dark:text-[#F5F5F5]"
                      : "border-zinc-200 bg-transparent text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 dark:border-[#262626] dark:text-[#A3A3A3] dark:hover:border-[#404040] dark:hover:bg-[#111111]",
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    {opt.value === "private" && <Lock className="h-3.5 w-3.5" />}
                    {opt.value === "unlisted" && <Link2 className="h-3.5 w-3.5" />}
                    {opt.value === "public" && <Globe className="h-3.5 w-3.5" />}
                    <span>{opt.label}</span>
                  </div>
                  <span className="mt-1 text-[11px] leading-snug text-zinc-500 dark:text-[#737373]">
                    {opt.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {visibility !== "private" && (
          <div className="space-y-1.5">
            <label
              htmlFor="folder-share-slug"
              className="block text-xs font-medium text-zinc-700 dark:text-[#D4D4D4]"
            >
              Custom Slug (optional)
            </label>
            <div className="flex items-center gap-2">
              <span className="shrink-0 font-mono text-xs text-zinc-500 dark:text-[#737373]">
                /f/
              </span>
              <Input
                id="folder-share-slug"
                value={customSlug}
                onChange={(e) => setCustomSlug(e.target.value)}
                placeholder="design-systems-2026"
                className="font-mono text-xs dark:border-[#262626] dark:bg-[#111111]"
              />
            </div>
          </div>
        )}

        {shareUrl !== null && (
          <div className="space-y-1.5 rounded-md border border-zinc-200 bg-zinc-50 p-3 dark:border-[#262626] dark:bg-[#111111]">
            <span className="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase dark:text-[#A3A3A3]">
              Share Link
            </span>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={shareUrl}
                aria-label="Folder share URL"
                className="h-8 font-mono text-xs dark:border-[#262626] dark:bg-[#0A0A0A]"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopy()}
                aria-label="Copy share link"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? "Copied" : "Copy"}</span>
              </Button>
              <a
                href={shareUrl}
                target="_blank"
                rel="noreferrer"
                aria-label="Open shared folder in new tab"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-zinc-300 text-zinc-700 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:border-[#262626] dark:text-[#D4D4D4] dark:hover:border-[#404040] dark:hover:bg-[#1A1A1A] dark:hover:text-[#F5F5F5]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-md border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-600 dark:border-[#262626] dark:bg-[#111111] dark:text-[#A3A3A3]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500 dark:text-[#A3A3A3]" />
          <p className="leading-relaxed">
            Sharing a folder grants read-only access to this folder, all nested subfolders, and all
            artifacts inside it. Setting visibility back to Private revokes public link access.
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" variant="primary" disabled={publishMutation.isPending}>
            {publishMutation.isPending
              ? "Saving…"
              : visibility === "private"
                ? "Set to Private"
                : "Publish / Update Share Link"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
