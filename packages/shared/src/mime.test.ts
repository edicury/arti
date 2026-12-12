import { describe, expect, it } from "vitest";
import {
  API_ERROR_CODES,
  ARTIFACT_MIME_TYPES,
  apiErrorCodeSchema,
  apiErrorSchema,
  artifactMimeTypeSchema,
  DEFAULT_ENTRYPOINTS,
  isArtifactMimeType,
  MIME_REGISTRY,
  normalizeVfsPath,
  RENDERER_FAMILIES,
  rendererFamilySchema,
} from "./index.js";

describe("artifact MIME registry", () => {
  it("contains all 11 canonical artifact MIME types", () => {
    expect(ARTIFACT_MIME_TYPES).toHaveLength(11);
    expect(ARTIFACT_MIME_TYPES).toEqual([
      "application/vnd.arti.react",
      "text/html",
      "image/svg+xml",
      "text/vnd.mermaid",
      "text/markdown",
      "text/mdx",
      "text/code",
      "text/csv",
      "application/json",
      "application/vnd.arti.vega-lite",
      "text/vnd.slides",
    ]);
  });

  it("validates every canonical MIME type with the Zod schema and type guard", () => {
    for (const mime of ARTIFACT_MIME_TYPES) {
      expect(artifactMimeTypeSchema.parse(mime)).toBe(mime);
      expect(isArtifactMimeType(mime)).toBe(true);
      expect(DEFAULT_ENTRYPOINTS[mime]).toBeTypeOf("string");
      expect(DEFAULT_ENTRYPOINTS[mime].length).toBeGreaterThan(0);
    }
  });

  it("provides complete MIME_REGISTRY metadata for every canonical MIME type", () => {
    expect(Object.keys(MIME_REGISTRY).sort()).toEqual([...ARTIFACT_MIME_TYPES].sort());

    const coveredFamilies = new Set<string>();
    for (const mime of ARTIFACT_MIME_TYPES) {
      const meta = MIME_REGISTRY[mime];
      expect(meta.defaultEntrypoint).toBe(DEFAULT_ENTRYPOINTS[mime]);
      expect(normalizeVfsPath(meta.defaultEntrypoint)).toBe(meta.defaultEntrypoint);
      expect(rendererFamilySchema.parse(meta.rendererFamily)).toBe(meta.rendererFamily);
      expect(meta.allowedExtensions.length).toBeGreaterThan(0);
      for (const ext of meta.allowedExtensions) {
        expect(ext.startsWith(".")).toBe(true);
      }
      expect(meta.maxPayloadBytes).toBeGreaterThan(0);
      expect(meta.label.trim().length).toBeGreaterThan(0);
      coveredFamilies.add(meta.rendererFamily);
    }

    expect([...coveredFamilies].sort()).toEqual([...RENDERER_FAMILIES].sort());
  });

  it("rejects unknown or non-string MIME values", () => {
    const invalidValues: unknown[] = [
      "text/plain",
      "application/javascript",
      "",
      null,
      undefined,
      42,
      {},
    ];

    for (const value of invalidValues) {
      expect(isArtifactMimeType(value)).toBe(false);
      expect(artifactMimeTypeSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("API error envelope", () => {
  it("accepts every canonical error code", () => {
    expect(API_ERROR_CODES).toHaveLength(8);
    for (const code of API_ERROR_CODES) {
      expect(apiErrorCodeSchema.parse(code)).toBe(code);
    }
  });

  it("parses minimal and full error envelopes", () => {
    const minimal = apiErrorSchema.parse({
      error: {
        code: "NOT_FOUND",
        message: "Artifact not found",
      },
    });
    expect(minimal.error.code).toBe("NOT_FOUND");
    expect(minimal.error.message).toBe("Artifact not found");

    const full = apiErrorSchema.parse({
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid artifact payload",
        details: { field: "mimeType" },
        requestId: "req_123",
      },
    });
    expect(full.error.details).toEqual({ field: "mimeType" });
    expect(full.error.requestId).toBe("req_123");
  });

  it("rejects unknown error codes and empty messages", () => {
    expect(
      apiErrorSchema.safeParse({
        error: { code: "UNKNOWN_CODE", message: "boom" },
      }).success,
    ).toBe(false);

    expect(
      apiErrorSchema.safeParse({
        error: { code: "INTERNAL_ERROR", message: "" },
      }).success,
    ).toBe(false);
  });
});
