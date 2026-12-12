import { z } from "zod";

export const MAX_VFS_PATH_LENGTH = 255;

export class VfsPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VfsPathError";
  }
}

function containsControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and normalizes a virtual filesystem POSIX path.
 * Rejects empty paths, leading/trailing slashes, `.` or `..` segments,
 * null bytes, backslashes, ASCII control characters, and paths longer than 255 characters.
 * Collapses consecutive slashes into a single `/`.
 */
export function normalizeVfsPath(rawPath: string): string {
  if (rawPath.length === 0) {
    throw new VfsPathError("VFS path must not be empty");
  }

  if (rawPath.includes("\0")) {
    throw new VfsPathError("VFS path must not contain null bytes");
  }

  if (containsControlChars(rawPath)) {
    throw new VfsPathError("VFS path must not contain control characters");
  }

  if (rawPath.includes("\\")) {
    throw new VfsPathError("VFS path must not contain backslashes");
  }

  if (rawPath.startsWith("/")) {
    throw new VfsPathError("VFS path must be relative (leading '/' is not allowed)");
  }

  if (rawPath.endsWith("/")) {
    throw new VfsPathError("VFS path must not end with '/'");
  }

  if (rawPath.length > MAX_VFS_PATH_LENGTH) {
    throw new VfsPathError(`VFS path exceeds maximum length of ${MAX_VFS_PATH_LENGTH} characters`);
  }

  const collapsed = rawPath.replace(/\/+/g, "/");
  const segments = collapsed.split("/");

  for (const segment of segments) {
    if (segment.length === 0) {
      throw new VfsPathError("VFS path contains an empty segment");
    }
    if (segment === "." || segment === "..") {
      throw new VfsPathError(`VFS path must not contain '${segment}' segments`);
    }
  }

  if (collapsed.length > MAX_VFS_PATH_LENGTH) {
    throw new VfsPathError(`VFS path exceeds maximum length of ${MAX_VFS_PATH_LENGTH} characters`);
  }

  return collapsed;
}

/**
 * Normalizes all keys in a file map and rejects exact or case-insensitive path collisions.
 */
export function validateVfsFileMap<T = unknown>(
  files: Readonly<Record<string, T>>,
): Record<string, T> {
  const seenLower = new Map<string, string>();
  const normalizedEntries: Array<[string, T]> = [];

  for (const [rawPath, value] of Object.entries(files)) {
    const normalizedPath = normalizeVfsPath(rawPath);
    const lowerKey = normalizedPath.toLowerCase();
    const existing = seenLower.get(lowerKey);

    if (existing !== undefined) {
      throw new VfsPathError(
        `VFS path collision: "${normalizedPath}" conflicts with "${existing}"`,
      );
    }

    seenLower.set(lowerKey, normalizedPath);
    normalizedEntries.push([normalizedPath, value]);
  }

  return Object.fromEntries(normalizedEntries) as Record<string, T>;
}

export const vfsPathSchema = z.string().transform((value, ctx) => {
  try {
    return normalizeVfsPath(value);
  } catch (error) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: error instanceof Error ? error.message : "Invalid VFS path",
    });
    return z.NEVER;
  }
});
