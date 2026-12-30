import {
  BOARD_ATTACHMENT_IMAGE_MIME_TYPES,
  BOARD_ATTACHMENT_MIME_TYPES,
  MAX_BOARD_ATTACHMENT_BYTES,
  MAX_BOARD_ATTACHMENTS_PER_CARD,
} from "@arti/shared";
import { ApiClientError } from "../../lib/api-client";

export const ATTACHMENT_ACCEPT_ATTRIBUTE = [
  ...BOARD_ATTACHMENT_MIME_TYPES,
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".pdf",
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".json",
].join(",");

const RASTER_IMAGE_MIME_SET: ReadonlySet<string> = new Set(BOARD_ATTACHMENT_IMAGE_MIME_TYPES);

const TEXT_PREVIEW_MIME_SET: ReadonlySet<string> = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

export const MAX_TEXT_PREVIEW_BYTES = 200 * 1024;

export function isRasterImageMimeType(mimeType: string): boolean {
  return RASTER_IMAGE_MIME_SET.has(mimeType.toLowerCase());
}

export function isTextPreviewMimeType(mimeType: string): boolean {
  return TEXT_PREVIEW_MIME_SET.has(mimeType.toLowerCase());
}

export type AttachmentPreviewKind = "image" | "text" | "unsupported";

export function getAttachmentPreviewKind(mimeType: string): AttachmentPreviewKind {
  if (isRasterImageMimeType(mimeType)) return "image";
  if (isTextPreviewMimeType(mimeType)) return "text";
  return "unsupported";
}

/**
 * Returns the adjacent attachment ID in `attachments` with wrap-around navigation.
 * Returns `null` when fewer than 2 attachments exist or `currentId` is not found.
 */
export function getAdjacentAttachmentId<T extends { readonly id: string }>(
  attachments: readonly T[],
  currentId: string,
  direction: "prev" | "next",
): string | null {
  if (attachments.length < 2) return null;
  const currentIndex = attachments.findIndex((att) => att.id === currentId);
  if (currentIndex === -1) return null;
  const delta = direction === "next" ? 1 : -1;
  const nextIndex = (currentIndex + delta + attachments.length) % attachments.length;
  return attachments[nextIndex]?.id ?? null;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function formatAttachmentUploadError(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 413) {
      const limitMb = Math.round(MAX_BOARD_ATTACHMENT_BYTES / (1024 * 1024));
      return (
        error.message ||
        `File exceeds size or card quota limit (max ${limitMb} MB per file, ${MAX_BOARD_ATTACHMENTS_PER_CARD} files per card).`
      );
    }
    if (error.status === 415) {
      return (
        error.message ||
        "Unsupported file type. Allowed: PNG, JPEG, WebP, GIF, PDF, TXT, Markdown, CSV, JSON."
      );
    }
    if (error.status === 409) {
      return error.message || "Duplicate upload conflict. Please try again.";
    }
    if (error.code === "NETWORK_ERROR" || error.status === 0) {
      return "Network error while uploading attachment. Check your connection and try again.";
    }
    return error.message || `Upload failed (HTTP ${error.status}).`;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return "Failed to upload attachment. Please try again.";
}

export interface ClipboardItemLike {
  readonly kind: string;
  readonly type: string;
  getAsFile(): File | null;
}

export interface ClipboardDataLike {
  readonly items?: ArrayLike<ClipboardItemLike> | null | undefined;
  readonly files?: ArrayLike<File> | null | undefined;
  getData?: ((format: string) => string) | undefined;
}

export interface EditableTargetLike {
  readonly tagName?: string | undefined;
  readonly isContentEditable?: boolean | undefined;
}

export function isEditableEventTarget(target: unknown): boolean {
  if (target === null || target === undefined || typeof target !== "object") {
    return false;
  }
  const el = target as EditableTargetLike;
  if (el.isContentEditable === true) {
    return true;
  }
  const tag = el.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA";
}

function extensionFromImageMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default: {
      const sub = mimeType
        .split("/")[1]
        ?.replace(/[^a-z0-9]/gi, "")
        .toLowerCase();
      return sub && sub.length > 0 ? sub : "bin";
    }
  }
}

function formatTimestampSuffix(nowMs: number): string {
  const d = new Date(nowMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

function normalizePastedImageFile(file: File, index: number, nowMs: number): File {
  const trimmedName = file.name?.trim() ?? "";
  const isGenericName =
    trimmedName.length === 0 ||
    /^image\.(png|jpe?g|webp|gif)$/i.test(trimmedName) ||
    trimmedName.toLowerCase() === "blob";

  if (!isGenericName) {
    return file;
  }

  const ext = extensionFromImageMime(file.type || "image/png");
  const suffix = index > 0 ? `-${index + 1}` : "";
  const nextName = `pasted-image-${formatTimestampSuffix(nowMs)}${suffix}.${ext}`;

  try {
    return new File([file], nextName, {
      type: file.type || "image/png",
      lastModified: file.lastModified || nowMs,
    });
  } catch {
    return file;
  }
}

/**
 * Extracts image files from a clipboard paste event without intercepting normal
 * text pasting into inputs/textareas.
 *
 * Returns an empty array if:
 * - There are no `image/*` files in `clipboardData.items` or `clipboardData.files`
 * - The paste target is an editable text field AND the clipboard contains plain text
 *   (e.g. rich text copied from a document or browser)
 */
export function extractPastedImageFiles(
  clipboardData: ClipboardDataLike | null | undefined,
  options?: { readonly target?: unknown; readonly nowMs?: number },
): File[] {
  if (clipboardData === null || clipboardData === undefined) {
    return [];
  }

  const targetIsEditable = isEditableEventTarget(options?.target);
  if (targetIsEditable) {
    const plainText = clipboardData.getData?.("text/plain") ?? "";
    if (plainText.length > 0) {
      return [];
    }
    if (clipboardData.items !== null && clipboardData.items !== undefined) {
      for (let i = 0; i < clipboardData.items.length; i += 1) {
        const item = clipboardData.items[i];
        if (item !== undefined && item.kind === "string" && item.type === "text/plain") {
          return [];
        }
      }
    }
  }

  const rawFiles: File[] = [];

  if (clipboardData.items !== null && clipboardData.items !== undefined) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (
        item !== undefined &&
        item.kind === "file" &&
        item.type.toLowerCase().startsWith("image/")
      ) {
        const file = item.getAsFile();
        if (file !== null) {
          rawFiles.push(file);
        }
      }
    }
  }

  if (rawFiles.length === 0 && clipboardData.files !== null && clipboardData.files !== undefined) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file?.type.toLowerCase().startsWith("image/")) {
        rawFiles.push(file);
      }
    }
  }

  const nowMs = options?.nowMs ?? Date.now();
  return rawFiles.map((file, idx) => normalizePastedImageFile(file, idx, nowMs));
}

export interface ObjectUrlStore {
  get(id: string): string | undefined;
  has(id: string): boolean;
  set(id: string, blob: Blob): string;
  revoke(id: string): boolean;
  retainOnly(activeIds: ReadonlySet<string>): string[];
  revokeAll(): void;
  entries(): ReadonlyMap<string, string>;
}

export interface ObjectUrlApi {
  readonly createObjectURL: (blob: Blob) => string;
  readonly revokeObjectURL: (url: string) => void;
}

export function createObjectUrlStore(urlApi: ObjectUrlApi = URL): ObjectUrlStore {
  const map = new Map<string, string>();

  return {
    get(id: string): string | undefined {
      return map.get(id);
    },
    has(id: string): boolean {
      return map.has(id);
    },
    set(id: string, blob: Blob): string {
      const existing = map.get(id);
      if (existing !== undefined) {
        urlApi.revokeObjectURL(existing);
      }
      const nextUrl = urlApi.createObjectURL(blob);
      map.set(id, nextUrl);
      return nextUrl;
    },
    revoke(id: string): boolean {
      const existing = map.get(id);
      if (existing === undefined) {
        return false;
      }
      urlApi.revokeObjectURL(existing);
      map.delete(id);
      return true;
    },
    retainOnly(activeIds: ReadonlySet<string>): string[] {
      const revoked: string[] = [];
      for (const [id, url] of map.entries()) {
        if (!activeIds.has(id)) {
          urlApi.revokeObjectURL(url);
          map.delete(id);
          revoked.push(id);
        }
      }
      return revoked;
    },
    revokeAll(): void {
      for (const url of map.values()) {
        urlApi.revokeObjectURL(url);
      }
      map.clear();
    },
    entries(): ReadonlyMap<string, string> {
      return map;
    },
  };
}
