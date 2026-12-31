import {
  BOARD_ATTACHMENT_MIME_TYPES,
  type BoardCardAttachmentMimeType,
  MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
} from "@arti/shared";
import { payloadTooLarge, unsupportedMediaType, validationError } from "../errors.js";

const ALLOWED_MIME_SET = new Set<string>(BOARD_ATTACHMENT_MIME_TYPES);

const BINARY_ATTACHMENT_MIME_SET = new Set<BoardCardAttachmentMimeType>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

const TEXT_ATTACHMENT_MIME_SET = new Set<BoardCardAttachmentMimeType>([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

const DISALLOWED_TEXT_EXTENSIONS = new Set<string>([
  ".html",
  ".htm",
  ".xhtml",
  ".svg",
  ".svgz",
  ".xml",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".sh",
  ".bash",
  ".zsh",
  ".bat",
  ".cmd",
  ".ps1",
  ".php",
  ".jsp",
  ".asp",
  ".aspx",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".wasm",
]);

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional rejection of ASCII control bytes
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

const HTML_OR_SVG_PREFIX_RE =
  /^(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<script\b|<iframe\b|<object\b|<embed\b|<svg\b)/i;

const XML_PROLOG_RE = /^<\?xml\b/i;
const SVG_TAG_RE = /<svg[\s>]/i;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const GIF87A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const;
const GIF89A_MAGIC = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

const DISALLOWED_BINARY_SIGNATURES: ReadonlyArray<{
  readonly label: string;
  readonly offset: number;
  readonly bytes: readonly number[];
}> = [
  { label: "ZIP archive", offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] },
  { label: "ZIP archive", offset: 0, bytes: [0x50, 0x4b, 0x05, 0x06] },
  { label: "ZIP archive", offset: 0, bytes: [0x50, 0x4b, 0x07, 0x08] },
  { label: "ELF executable", offset: 0, bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { label: "PE/MZ executable", offset: 0, bytes: [0x4d, 0x5a] },
  { label: "Mach-O binary", offset: 0, bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { label: "Mach-O binary", offset: 0, bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { label: "Mach-O binary", offset: 0, bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { label: "Mach-O binary", offset: 0, bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { label: "Mach-O binary", offset: 0, bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { label: "GZIP archive", offset: 0, bytes: [0x1f, 0x8b] },
  { label: "WebAssembly binary", offset: 0, bytes: [0x00, 0x61, 0x73, 0x6d] },
  { label: "BMP image", offset: 0, bytes: [0x42, 0x4d] },
  { label: "TIFF image", offset: 0, bytes: [0x49, 0x49, 0x2a, 0x00] },
  { label: "TIFF image", offset: 0, bytes: [0x4d, 0x4d, 0x00, 0x2a] },
  { label: "ISO BMFF/MP4 media", offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
  { label: "OGG media", offset: 0, bytes: [0x4f, 0x67, 0x67, 0x53] },
  { label: "FLAC audio", offset: 0, bytes: [0x66, 0x4c, 0x61, 0x43] },
];

function matchesBytes(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function getFileExtension(filename: string): string {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === filename.length - 1) {
    return "";
  }
  return filename.slice(lastDot).toLowerCase();
}

function normalizeDeclaredMimeType(raw?: string | null): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base.length === 0 || base === "application/octet-stream") {
    return null;
  }
  return base;
}

export function sniffAllowedBinaryMimeType(bytes: Uint8Array): BoardCardAttachmentMimeType | null {
  if (matchesBytes(bytes, PNG_MAGIC)) {
    return "image/png";
  }
  if (matchesBytes(bytes, JPEG_MAGIC)) {
    return "image/jpeg";
  }
  if (matchesBytes(bytes, GIF87A_MAGIC) || matchesBytes(bytes, GIF89A_MAGIC)) {
    return "image/gif";
  }
  if (matchesBytes(bytes, RIFF_MAGIC, 0) && matchesBytes(bytes, WEBP_MAGIC, 8)) {
    return "image/webp";
  }
  if (matchesBytes(bytes, PDF_MAGIC)) {
    return "application/pdf";
  }
  return null;
}

function detectDisallowedBinarySignature(bytes: Uint8Array): string | null {
  for (const sig of DISALLOWED_BINARY_SIGNATURES) {
    if (matchesBytes(bytes, sig.bytes, sig.offset)) {
      return sig.label;
    }
  }
  // RIFF container that is NOT WebP (e.g. WAV, AVI)
  if (matchesBytes(bytes, RIFF_MAGIC, 0) && !matchesBytes(bytes, WEBP_MAGIC, 8)) {
    return "RIFF media container";
  }
  return null;
}

function containsBinaryControlBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i];
    if (b === undefined) {
      continue;
    }
    if (b === 0x00) {
      return true;
    }
    // Allow TAB (0x09), LF (0x0a), CR (0x0d); reject other C0 control bytes and DEL
    if (b < 0x09 || b === 0x0b || b === 0x0c || (b >= 0x0e && b <= 0x1f)) {
      return true;
    }
  }
  return false;
}

function isHtmlOrSvgText(text: string): boolean {
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const trimmed = withoutBom.trimStart();
  const sample = trimmed.slice(0, 1024);
  if (HTML_OR_SVG_PREFIX_RE.test(sample)) {
    return true;
  }
  if (XML_PROLOG_RE.test(sample) && SVG_TAG_RE.test(sample)) {
    return true;
  }
  return false;
}

export function sanitizeAttachmentFilename(rawFilename: string): string {
  if (typeof rawFilename !== "string") {
    throw validationError("Attachment filename is required");
  }

  if (CONTROL_CHAR_RE.test(rawFilename)) {
    throw validationError("Attachment filename contains invalid control characters or NUL bytes");
  }

  if (rawFilename.includes("..")) {
    throw validationError("Attachment filename must not contain parent directory traversal ('..')");
  }

  const trimmedRaw = rawFilename.trim();
  if (trimmedRaw.length === 0) {
    throw validationError("Attachment filename cannot be empty");
  }

  if (trimmedRaw.endsWith("/") || trimmedRaw.endsWith("\\")) {
    throw validationError("Attachment filename must not end with a path separator");
  }

  const segments = trimmedRaw.split(/[/\\]/);
  const basename = (segments[segments.length - 1] ?? "").trim().normalize("NFC");

  if (basename.length === 0 || basename === "." || basename === "..") {
    throw validationError("Attachment filename is invalid");
  }

  if (basename.length > MAX_BOARD_ATTACHMENT_FILENAME_LENGTH) {
    throw validationError(
      `Attachment filename exceeds maximum length of ${MAX_BOARD_ATTACHMENT_FILENAME_LENGTH} characters`,
      {
        length: basename.length,
        maxLength: MAX_BOARD_ATTACHMENT_FILENAME_LENGTH,
      },
    );
  }

  return basename;
}

export function detectAndValidateAttachmentMimeType(
  bytes: Uint8Array,
  filename: string,
  declaredMimeType?: string | null,
): BoardCardAttachmentMimeType {
  if (bytes.byteLength === 0) {
    throw validationError("Attachment file cannot be empty");
  }

  const normalizedDeclared = normalizeDeclaredMimeType(declaredMimeType);
  if (normalizedDeclared !== null && !ALLOWED_MIME_SET.has(normalizedDeclared)) {
    throw unsupportedMediaType(`Unsupported attachment MIME type "${normalizedDeclared}"`, {
      declaredMimeType: normalizedDeclared,
      allowedMimeTypes: BOARD_ATTACHMENT_MIME_TYPES,
    });
  }

  const sniffedBinary = sniffAllowedBinaryMimeType(bytes);
  if (sniffedBinary !== null) {
    if (normalizedDeclared !== null && normalizedDeclared !== sniffedBinary) {
      throw unsupportedMediaType(
        `Declared MIME type "${normalizedDeclared}" does not match detected content type "${sniffedBinary}"`,
        {
          declaredMimeType: normalizedDeclared,
          detectedMimeType: sniffedBinary,
        },
      );
    }
    return sniffedBinary;
  }

  const disallowedBinary = detectDisallowedBinarySignature(bytes);
  if (disallowedBinary !== null) {
    throw unsupportedMediaType(`Unsupported binary attachment type (${disallowedBinary})`, {
      detectedType: disallowedBinary,
      allowedMimeTypes: BOARD_ATTACHMENT_MIME_TYPES,
    });
  }

  if (
    normalizedDeclared !== null &&
    BINARY_ATTACHMENT_MIME_SET.has(normalizedDeclared as BoardCardAttachmentMimeType)
  ) {
    throw unsupportedMediaType(
      `File content does not match declared binary MIME type "${normalizedDeclared}"`,
      {
        declaredMimeType: normalizedDeclared,
      },
    );
  }

  if (containsBinaryControlBytes(bytes)) {
    throw unsupportedMediaType(
      "Attachment contains binary or non-text control bytes and does not match an allowed binary format",
    );
  }

  let decodedText: string;
  try {
    decodedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw unsupportedMediaType("Text attachment must be valid UTF-8");
  }

  if (isHtmlOrSvgText(decodedText)) {
    throw unsupportedMediaType("HTML and SVG payloads are not allowed as board attachments");
  }

  const ext = getFileExtension(filename);

  let resolvedMime: BoardCardAttachmentMimeType;
  if (
    normalizedDeclared !== null &&
    TEXT_ATTACHMENT_MIME_SET.has(normalizedDeclared as BoardCardAttachmentMimeType)
  ) {
    resolvedMime = normalizedDeclared as BoardCardAttachmentMimeType;
  } else {
    if (DISALLOWED_TEXT_EXTENSIONS.has(ext)) {
      throw unsupportedMediaType(`Unsupported attachment file extension "${ext}"`, {
        extension: ext,
        allowedMimeTypes: BOARD_ATTACHMENT_MIME_TYPES,
      });
    }
    switch (ext) {
      case ".json":
        resolvedMime = "application/json";
        break;
      case ".md":
      case ".markdown":
        resolvedMime = "text/markdown";
        break;
      case ".csv":
        resolvedMime = "text/csv";
        break;
      default:
        resolvedMime = "text/plain";
        break;
    }
  }

  if (resolvedMime === "application/json") {
    try {
      const withoutBom = decodedText.charCodeAt(0) === 0xfeff ? decodedText.slice(1) : decodedText;
      JSON.parse(withoutBom);
    } catch {
      throw unsupportedMediaType("Attachment declared or named as JSON is not valid JSON");
    }
  }

  return resolvedMime;
}

export function buildContentDispositionHeader(filename: string): string {
  // Strip any header-breaking characters defensively before encoding
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional sanitization of header characters
  const cleaned = filename.replace(/[\x00-\x1f\x7f]/g, "_");
  const asciiFallback = cleaned.replace(/[^\x20-\x7e]|["\\;]/g, "_").trim() || "attachment";
  const rfc5987 = encodeURIComponent(cleaned).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`;
}

export async function readBoundedRequestBytes(req: Request, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLength = Number.parseInt(contentLengthHeader.trim(), 10);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw payloadTooLarge(
        `Request payload (${parsedLength} bytes) exceeds maximum allowed size of ${maxBytes} bytes`,
        {
          contentLength: parsedLength,
          maxBytes,
        },
      );
    }
  }

  if (req.body === null) {
    return new Uint8Array(0);
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel("Payload exceeded maximum allowed size").catch(() => {});
        throw payloadTooLarge(`Request payload exceeds maximum allowed size of ${maxBytes} bytes`, {
          maxBytes,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
