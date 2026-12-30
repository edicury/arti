import type { BoardCardAttachment } from "@arti/shared";
import { describe, expect, it, vi } from "vitest";
import {
  createObjectUrlStore,
  extractPastedImageFiles,
  formatAttachmentUploadError,
  formatFileSize,
  getAdjacentAttachmentId,
  getAttachmentPreviewKind,
  isRasterImageMimeType,
  isTextPreviewMimeType,
} from "./components/boards/attachment-helpers";
import { ApiClientError, createApiClient, parseContentDispositionFilename } from "./lib/api-client";

function makeAttachment(overrides: Partial<BoardCardAttachment> = {}): BoardCardAttachment {
  return {
    id: "att_01",
    cardId: "crd_01",
    filename: "screenshot.png",
    detectedMimeType: "image/png",
    sizeBytes: 2048,
    sha256: "a".repeat(64),
    createdBy: "Ada",
    createdAt: "2026-12-30T04:00:00.000Z",
    ...overrides,
  };
}

describe("Board card attachments API client & helpers", () => {
  describe("attachment API client methods", () => {
    it("lists, uploads (multipart FormData), downloads (blob), and deletes attachments with auth", async () => {
      const recorded: Array<{
        url: string;
        method: string;
        auth: string | null;
        contentType: string | null;
        idempotencyHeader: string | null;
        isFormData: boolean;
        formFilename: string | null;
        formIdempotencyKey: string | null;
      }> = [];

      const attachment = makeAttachment();

      const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        const isFormData = init?.body instanceof FormData;
        let formFilename: string | null = null;
        let formIdempotencyKey: string | null = null;
        if (isFormData) {
          const form = init.body as FormData;
          const fileEntry = form.get("file");
          if (fileEntry !== null && typeof fileEntry !== "string" && "name" in fileEntry) {
            formFilename = fileEntry.name;
          }
          const keyEntry = form.get("idempotencyKey");
          if (typeof keyEntry === "string") {
            formIdempotencyKey = keyEntry;
          }
        }

        recorded.push({
          url,
          method,
          auth: headers.get("Authorization"),
          contentType: headers.get("Content-Type"),
          idempotencyHeader: headers.get("Idempotency-Key"),
          isFormData,
          formFilename,
          formIdempotencyKey,
        });

        if (method === "DELETE") {
          return new Response(null, { status: 204 });
        }
        if (url.endsWith("/download")) {
          return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
            status: 200,
            headers: {
              "Content-Type": "image/png",
              "Content-Disposition":
                "attachment; filename=\"fallback.png\"; filename*=UTF-8''design%20spec.png",
            },
          });
        }
        if (method === "POST") {
          return new Response(JSON.stringify(attachment), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ attachments: [attachment], total: 1, limit: 50, offset: 0 }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      });

      const client = createApiClient({
        baseUrl: "http://localhost:4000",
        accessToken: "tok_secret_123",
        fetch: mockFetch,
      });

      const listRes = await client.listCardAttachments("brd_01", "crd_01", {
        limit: 25,
        offset: 5,
      });
      expect(listRes.total).toBe(1);
      expect(listRes.attachments).toHaveLength(1);

      const file = new File(["png-bytes"], "diagram.png", { type: "image/png" });
      const uploaded = await client.uploadCardAttachment("brd_01", "crd_01", file, {
        idempotencyKey: "idem_123",
      });
      expect(uploaded.id).toBe("att_01");

      const downloaded = await client.downloadCardAttachmentBlob("brd_01", "crd_01", "att_01");
      expect(downloaded.contentType).toBe("image/png");
      expect(downloaded.filename).toBe("design spec.png");
      expect(downloaded.blob.size).toBe(4);

      await client.deleteCardAttachment("brd_01", "crd_01", "att_01");

      expect(recorded).toEqual([
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/attachments?limit=25&offset=5",
          method: "GET",
          auth: "Bearer tok_secret_123",
          contentType: null,
          idempotencyHeader: null,
          isFormData: false,
          formFilename: null,
          formIdempotencyKey: null,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/attachments",
          method: "POST",
          auth: "Bearer tok_secret_123",
          contentType: null,
          idempotencyHeader: "idem_123",
          isFormData: true,
          formFilename: "diagram.png",
          formIdempotencyKey: "idem_123",
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/attachments/att_01/download",
          method: "GET",
          auth: "Bearer tok_secret_123",
          contentType: null,
          idempotencyHeader: null,
          isFormData: false,
          formFilename: null,
          formIdempotencyKey: null,
        },
        {
          url: "http://localhost:4000/v1/boards/brd_01/cards/crd_01/attachments/att_01",
          method: "DELETE",
          auth: "Bearer tok_secret_123",
          contentType: null,
          idempotencyHeader: null,
          isFormData: false,
          formFilename: null,
          formIdempotencyKey: null,
        },
      ]);
    });

    it("parses Content-Disposition filenames (UTF-8, quoted, bare, and missing)", () => {
      expect(
        parseContentDispositionFilename(
          "attachment; filename=\"a.txt\"; filename*=UTF-8''report%20%231.txt",
        ),
      ).toBe("report #1.txt");
      expect(parseContentDispositionFilename('attachment; filename="notes.md"')).toBe("notes.md");
      expect(parseContentDispositionFilename("attachment; filename=data.csv")).toBe("data.csv");
      expect(parseContentDispositionFilename(null)).toBeNull();
    });

    it("formats 413, 415, and network errors into actionable upload messages", async () => {
      const mockFetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { code: "PAYLOAD_TOO_LARGE", message: "Attachment exceeds 20 MB limit" },
            }),
            { status: 413, headers: { "Content-Type": "application/json" } },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "SVG files are not allowed" },
            }),
            { status: 415, headers: { "Content-Type": "application/json" } },
          ),
        )
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));

      const client = createApiClient({ baseUrl: "http://localhost:4000", fetch: mockFetch });
      const file = new File(["x"], "test.bin", { type: "application/octet-stream" });

      await expect(client.uploadCardAttachment("brd_01", "crd_01", file)).rejects.toMatchObject({
        status: 413,
      });

      await expect(client.uploadCardAttachment("brd_01", "crd_01", file)).rejects.toMatchObject({
        status: 415,
      });

      await expect(client.uploadCardAttachment("brd_01", "crd_01", file)).rejects.toMatchObject({
        status: 0,
        code: "NETWORK_ERROR",
      });

      const quotaErrorMessage = formatAttachmentUploadError(
        new ApiClientError({ status: 413, code: "UNKNOWN_ERROR", message: "" }),
      );
      expect(quotaErrorMessage).toContain("20 MB");
      expect(quotaErrorMessage).toContain("200 files per card");

      expect(
        formatAttachmentUploadError(
          new ApiClientError({ status: 415, code: "UNKNOWN_ERROR", message: "" }),
        ),
      ).toContain("Unsupported file type");

      expect(
        formatAttachmentUploadError(
          new ApiClientError({ status: 0, code: "NETWORK_ERROR", message: "Failed to fetch" }),
        ),
      ).toContain("Network error");
    });
  });

  describe("object URL store lifecycle & cleanup", () => {
    it("creates, replaces, retains, and revokes object URLs without leaking", () => {
      let counter = 0;
      const createObjectURL = vi.fn(() => `blob:mock-${++counter}`);
      const revokeObjectURL = vi.fn();

      const store = createObjectUrlStore({ createObjectURL, revokeObjectURL });
      const blobA = new Blob(["a"], { type: "image/png" });
      const blobB = new Blob(["b"], { type: "image/png" });
      const blobC = new Blob(["c"], { type: "image/png" });

      const urlA1 = store.set("att_a", blobA);
      const urlB = store.set("att_b", blobB);
      expect(urlA1).toBe("blob:mock-1");
      expect(urlB).toBe("blob:mock-2");
      expect(store.get("att_a")).toBe("blob:mock-1");

      // Overwriting an existing ID revokes the previous URL
      const urlA2 = store.set("att_a", blobC);
      expect(urlA2).toBe("blob:mock-3");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");

      // retainOnly revokes removed attachments while keeping active ones
      const removed = store.retainOnly(new Set(["att_a"]));
      expect(removed).toEqual(["att_b"]);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-2");
      expect(store.has("att_b")).toBe(false);
      expect(store.has("att_a")).toBe(true);

      // revokeAll cleans up remaining URLs (e.g., on unmount or card switch)
      store.revokeAll();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-3");
      expect(store.entries().size).toBe(0);
    });
  });

  describe("clipboard image paste filtering", () => {
    it("extracts pasted image files and assigns a timestamped name to generic image.png", () => {
      const pngFile = new File(["img"], "image.png", { type: "image/png" });
      const files = extractPastedImageFiles(
        {
          items: [
            {
              kind: "file",
              type: "image/png",
              getAsFile: () => pngFile,
            },
          ],
        },
        { nowMs: Date.UTC(2026, 11, 30, 4, 20, 15) },
      );

      expect(files).toHaveLength(1);
      expect(files[0]?.name).toBe("pasted-image-20261230-042015.png");
      expect(files[0]?.type).toBe("image/png");
    });

    it("never intercepts normal text pasting into inputs or textareas", () => {
      const files = extractPastedImageFiles(
        {
          items: [
            {
              kind: "string",
              type: "text/plain",
              getAsFile: () => null,
            },
          ],
          getData: (format) => (format === "text/plain" ? "Hello world" : ""),
        },
        { target: { tagName: "TEXTAREA" } },
      );

      expect(files).toEqual([]);
    });

    it("does not intercept mixed text+image clipboard when pasting into an editable field", () => {
      const pngFile = new File(["img"], "clip.png", { type: "image/png" });
      const files = extractPastedImageFiles(
        {
          items: [
            { kind: "string", type: "text/plain", getAsFile: () => null },
            { kind: "file", type: "image/png", getAsFile: () => pngFile },
          ],
          getData: (format) => (format === "text/plain" ? "Copied paragraph" : ""),
        },
        { target: { tagName: "INPUT" } },
      );

      expect(files).toEqual([]);
    });

    it("extracts image-only screenshot paste even when focus is inside a textarea", () => {
      const pngFile = new File(["img"], "screenshot.png", { type: "image/png" });
      const files = extractPastedImageFiles(
        {
          items: [{ kind: "file", type: "image/png", getAsFile: () => pngFile }],
          getData: () => "",
        },
        { target: { tagName: "TEXTAREA" } },
      );

      expect(files).toHaveLength(1);
      expect(files[0]?.name).toBe("screenshot.png");
    });

    it("falls back to clipboardData.files and ignores non-image files", () => {
      const pdfFile = new File(["pdf"], "doc.pdf", { type: "application/pdf" });
      const webpFile = new File(["webp"], "shot.webp", { type: "image/webp" });
      const files = extractPastedImageFiles({
        items: [],
        files: [pdfFile, webpFile],
      });

      expect(files).toHaveLength(1);
      expect(files[0]?.name).toBe("shot.webp");
    });
  });

  describe("MIME classification & file size formatting", () => {
    it("strictly allows only raster images for thumbnail preview and excludes SVG/HTML", () => {
      expect(isRasterImageMimeType("image/png")).toBe(true);
      expect(isRasterImageMimeType("image/jpeg")).toBe(true);
      expect(isRasterImageMimeType("image/webp")).toBe(true);
      expect(isRasterImageMimeType("image/gif")).toBe(true);
      expect(isRasterImageMimeType("image/svg+xml")).toBe(false);
      expect(isRasterImageMimeType("text/html")).toBe(false);
      expect(isRasterImageMimeType("application/pdf")).toBe(false);
    });

    it("strictly allows only plain text/markdown/csv/json for escaped text preview", () => {
      expect(isTextPreviewMimeType("text/plain")).toBe(true);
      expect(isTextPreviewMimeType("text/markdown")).toBe(true);
      expect(isTextPreviewMimeType("text/csv")).toBe(true);
      expect(isTextPreviewMimeType("application/json")).toBe(true);
      expect(isTextPreviewMimeType("text/html")).toBe(false);
      expect(isTextPreviewMimeType("image/svg+xml")).toBe(false);
      expect(isTextPreviewMimeType("application/pdf")).toBe(false);
    });

    it("formats byte sizes into human-readable strings", () => {
      expect(formatFileSize(0)).toBe("0 B");
      expect(formatFileSize(512)).toBe("512 B");
      expect(formatFileSize(1536)).toBe("1.5 KB");
      expect(formatFileSize(25 * 1024)).toBe("25 KB");
      expect(formatFileSize(3.5 * 1024 * 1024)).toBe("3.5 MB");
      expect(formatFileSize(-5)).toBe("0 B");
    });

    it("classifies preview kinds and cycles adjacent attachment IDs with wrap-around", () => {
      expect(getAttachmentPreviewKind("image/png")).toBe("image");
      expect(getAttachmentPreviewKind("text/markdown")).toBe("text");
      expect(getAttachmentPreviewKind("application/pdf")).toBe("unsupported");

      const list = [
        makeAttachment({ id: "att_1" }),
        makeAttachment({ id: "att_2" }),
        makeAttachment({ id: "att_3" }),
      ];

      expect(getAdjacentAttachmentId([], "att_1", "next")).toBeNull();
      expect(getAdjacentAttachmentId(list.slice(0, 1), "att_1", "next")).toBeNull();
      expect(getAdjacentAttachmentId(list, "att_missing", "next")).toBeNull();

      expect(getAdjacentAttachmentId(list, "att_1", "next")).toBe("att_2");
      expect(getAdjacentAttachmentId(list, "att_2", "next")).toBe("att_3");
      expect(getAdjacentAttachmentId(list, "att_3", "next")).toBe("att_1");

      expect(getAdjacentAttachmentId(list, "att_1", "prev")).toBe("att_3");
      expect(getAdjacentAttachmentId(list, "att_2", "prev")).toBe("att_1");
      expect(getAdjacentAttachmentId(list, "att_3", "prev")).toBe("att_2");
    });
  });
});
