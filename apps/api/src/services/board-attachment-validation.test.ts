import { MAX_BOARD_ATTACHMENT_FILENAME_LENGTH } from "@arti/shared";
import { describe, expect, it } from "vitest";
import { AppError } from "../errors.js";
import {
  buildContentDispositionHeader,
  detectAndValidateAttachmentMimeType,
  readBoundedRequestBytes,
  sanitizeAttachmentFilename,
} from "./board-attachment-validation.js";

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_GIF89A = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
const VALID_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const VALID_PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");

function expectAppErrorStatus(fn: () => unknown, status: number): void {
  try {
    fn();
    expect.unreachable(`Expected AppError with status ${status}`);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(status);
  }
}

describe("board-attachment-validation", () => {
  describe("sanitizeAttachmentFilename", () => {
    it("normalizes clean filenames and strips leading directory paths", () => {
      expect(sanitizeAttachmentFilename("screenshot.png")).toBe("screenshot.png");
      expect(sanitizeAttachmentFilename("folder/sub/report.pdf")).toBe("report.pdf");
      expect(sanitizeAttachmentFilename("C:\\Users\\demo\\notes.md")).toBe("notes.md");
      expect(sanitizeAttachmentFilename("  spaced name (1).txt  ")).toBe("spaced name (1).txt");
    });

    it("rejects traversal, control chars, NUL bytes, empty names, and overlong names", () => {
      expectAppErrorStatus(() => sanitizeAttachmentFilename(""), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("   "), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("."), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename(".."), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("../etc/passwd"), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("dir/../../secret.txt"), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("bad\x00name.png"), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("bad\r\nname.png"), 400);
      expectAppErrorStatus(() => sanitizeAttachmentFilename("folder/"), 400);
      expectAppErrorStatus(
        () => sanitizeAttachmentFilename(`${"a".repeat(MAX_BOARD_ATTACHMENT_FILENAME_LENGTH + 1)}`),
        400,
      );
    });
  });

  describe("detectAndValidateAttachmentMimeType", () => {
    it("detects valid binary formats from magic bytes even with generic declared MIME", () => {
      expect(
        detectAndValidateAttachmentMimeType(VALID_PNG, "img.png", "application/octet-stream"),
      ).toBe("image/png");
      expect(detectAndValidateAttachmentMimeType(VALID_JPEG, "photo.jpg", undefined)).toBe(
        "image/jpeg",
      );
      expect(detectAndValidateAttachmentMimeType(VALID_GIF89A, "anim.gif", "image/gif")).toBe(
        "image/gif",
      );
      expect(detectAndValidateAttachmentMimeType(VALID_WEBP, "shot.webp", "image/webp")).toBe(
        "image/webp",
      );
      expect(detectAndValidateAttachmentMimeType(VALID_PDF, "doc.pdf", "application/pdf")).toBe(
        "application/pdf",
      );
    });

    it("accepts valid UTF-8 text, markdown, csv, and json", () => {
      const enc = new TextEncoder();
      expect(
        detectAndValidateAttachmentMimeType(enc.encode("# Heading\nBody"), "notes.md", null),
      ).toBe("text/markdown");
      expect(
        detectAndValidateAttachmentMimeType(enc.encode("a,b\n1,2\n"), "data.csv", "text/csv"),
      ).toBe("text/csv");
      expect(
        detectAndValidateAttachmentMimeType(
          enc.encode('{"ok":true}'),
          "payload.json",
          "application/json",
        ),
      ).toBe("application/json");
      expect(
        detectAndValidateAttachmentMimeType(enc.encode("plain log line\n"), "trace.log", null),
      ).toBe("text/plain");
    });

    it("rejects empty files with 400", () => {
      expectAppErrorStatus(
        () => detectAndValidateAttachmentMimeType(new Uint8Array(0), "empty.txt", "text/plain"),
        400,
      );
    });

    it("rejects spoofed MIME types, active HTML/SVG, executables, archives, and invalid UTF-8/JSON with 415", () => {
      const enc = new TextEncoder();

      // PDF masquerading as PNG
      expectAppErrorStatus(
        () => detectAndValidateAttachmentMimeType(VALID_PDF, "fake.png", "image/png"),
        415,
      );

      // Plain text masquerading as PNG
      expectAppErrorStatus(
        () => detectAndValidateAttachmentMimeType(enc.encode("not a png"), "fake.png", "image/png"),
        415,
      );

      // HTML declared as text/html or masquerading as text/plain
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode("<!doctype html><html><body><script>alert(1)</script></body></html>"),
            "page.html",
            "text/html",
          ),
        415,
      );
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode("<html><body><script>alert(1)</script></body></html>"),
            "notes.txt",
            "text/plain",
          ),
        415,
      );

      // SVG declared as image/svg+xml or masquerading as text/plain
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
            "icon.svg",
            "image/svg+xml",
          ),
        415,
      );
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>'),
            "icon.txt",
            "text/plain",
          ),
        415,
      );

      // PE/MZ executable & ZIP archive
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
            "evil.png",
            "image/png",
          ),
        415,
      );
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
            "archive.zip",
            "application/octet-stream",
          ),
        415,
      );

      // Invalid UTF-8 bytes declared as text/plain
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            new Uint8Array([0xff, 0xfe, 0xfd, 0x80]),
            "broken.txt",
            "text/plain",
          ),
        415,
      );

      // NUL byte inside text
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            new Uint8Array([0x61, 0x62, 0x00, 0x63]),
            "nul.txt",
            "text/plain",
          ),
        415,
      );

      // Invalid JSON
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode("{not-json"),
            "broken.json",
            "application/json",
          ),
        415,
      );

      // Disallowed extension with generic octet-stream
      expectAppErrorStatus(
        () =>
          detectAndValidateAttachmentMimeType(
            enc.encode("console.log('hi')"),
            "script.js",
            "application/octet-stream",
          ),
        415,
      );
    });
  });

  describe("buildContentDispositionHeader", () => {
    it("escapes quotes, semicolons, and control chars and includes RFC 5987 filename*", () => {
      const header = buildContentDispositionHeader('my "file";\r\nname.png');
      expect(header).toContain("attachment;");
      expect(header).not.toContain("\r");
      expect(header).not.toContain("\n");
      expect(header).toContain('filename="my _file____name.png"');
      expect(header).toContain("filename*=UTF-8''");
    });
  });

  describe("readBoundedRequestBytes", () => {
    it("reads payload within limit and rejects oversized streams even without Content-Length", async () => {
      const okReq = new Request("http://localhost/upload", {
        method: "POST",
        body: new Uint8Array([1, 2, 3, 4]),
      });
      const read = await readBoundedRequestBytes(okReq, 4);
      expect(Array.from(read)).toEqual([1, 2, 3, 4]);

      // Streaming body with NO Content-Length header
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(64));
          controller.enqueue(new Uint8Array(64));
          controller.close();
        },
      });
      const oversizedStreamReq = new Request("http://localhost/upload", {
        method: "POST",
        body: stream,
        // @ts-expect-error Node fetch requires duplex for ReadableStream bodies
        duplex: "half",
      });

      await expect(readBoundedRequestBytes(oversizedStreamReq, 100)).rejects.toMatchObject({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      });

      // Spoofed small Content-Length header with larger actual body
      const spoofedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(200));
          controller.close();
        },
      });
      const spoofedReq = new Request("http://localhost/upload", {
        method: "POST",
        headers: { "content-length": "10" },
        body: spoofedStream,
        // @ts-expect-error Node fetch requires duplex for ReadableStream bodies
        duplex: "half",
      });

      await expect(readBoundedRequestBytes(spoofedReq, 100)).rejects.toMatchObject({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      });
    });
  });
});
