import { describe, expect, it } from "vitest";
import {
  BRIDGE_PROTOCOL_VERSION,
  isAllowedOrigin,
  parseHostToPreviewMessage,
  parsePreviewToHostMessage,
  previewTokenRequestSchema,
  previewTokenResponseSchema,
} from "./bridge.js";
import { createArtifactId } from "./ids.js";

describe("bridge protocol schemas and helpers", () => {
  describe("parsePreviewToHostMessage", () => {
    it("parses all valid preview→host messages", () => {
      const ready = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:ready",
        artifactId: "art_01HZX8R5Y2K7V9M3N4P6Q8S0T1",
        versionNumber: 2,
      });
      expect(ready).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:ready",
        artifactId: "art_01HZX8R5Y2K7V9M3N4P6Q8S0T1",
        versionNumber: 2,
      });

      const resize = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:resize",
        width: 800,
        height: 640.5,
      });
      expect(resize).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:resize",
        width: 800,
        height: 640.5,
      });

      const errorMsg = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:error",
        message: "Mermaid syntax error",
        stack: "Error: Mermaid syntax error\n at line 1",
        source: "mermaid",
      });
      expect(errorMsg).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:error",
        message: "Mermaid syntax error",
        stack: "Error: Mermaid syntax error\n at line 1",
        source: "mermaid",
      });

      const consoleMsg = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:console",
        level: "warn",
        args: ["Deprecated API", "v1"],
      });
      expect(consoleMsg).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:console",
        level: "warn",
        args: ["Deprecated API", "v1"],
      });

      const exportResult = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:export-result",
        format: "svg",
        text: "<svg></svg>",
      });
      expect(exportResult).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:export-result",
        format: "svg",
        text: "<svg></svg>",
      });

      const saveFile = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:save-file",
        requestId: "save_1",
        path: "data//items.json",
        content: '{"count":1}',
        changeSummary: "Updated count",
        baseVersion: 2,
      });
      expect(saveFile).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:save-file",
        requestId: "save_1",
        path: "data/items.json",
        content: '{"count":1}',
        changeSummary: "Updated count",
        baseVersion: 2,
      });

      const requestFork = parsePreviewToHostMessage({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:request-fork",
      });
      expect(requestFork).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:request-fork",
      });
    });

    it("rejects invalid preview→host messages", () => {
      expect(parsePreviewToHostMessage(null)).toBeNull();
      expect(parsePreviewToHostMessage("arti:ready")).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: "arti.bridge.v2",
          type: "arti:ready",
          artifactId: "art_1",
          versionNumber: 1,
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:resize",
          width: -10,
          height: 100,
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:console",
          level: "debug",
          args: ["nope"],
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:console",
          level: "log",
          args: [123],
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:export-result",
          format: "docx",
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:unknown",
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:save-file",
          requestId: "save_bad_path",
          path: "../secrets.json",
          content: "{}",
        }),
      ).toBeNull();
      expect(
        parsePreviewToHostMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:save-file",
          requestId: "save_too_big",
          path: "big.txt",
          content: "a".repeat(2 * 1024 * 1024 + 1),
        }),
      ).toBeNull();
    });
  });

  describe("parseHostToPreviewMessage", () => {
    it("parses all valid host→preview messages", () => {
      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:set-theme",
          theme: "dark",
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:set-theme",
        theme: "dark",
      });

      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:request-export",
          format: "png",
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:request-export",
        format: "png",
      });

      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:reload",
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:reload",
      });

      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:host-capabilities",
          mode: "studio",
          canSave: true,
          canFork: true,
          versionNumber: 3,
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:host-capabilities",
        mode: "studio",
        canSave: true,
        canFork: true,
        versionNumber: 3,
      });

      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:save-result",
          requestId: "save_1",
          ok: true,
          versionNumber: 4,
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:save-result",
        requestId: "save_1",
        ok: true,
        versionNumber: 4,
      });

      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:save-result",
          requestId: "save_2",
          ok: false,
          code: "CONFLICT",
          error: "Version conflict",
        }),
      ).toEqual({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:save-result",
        requestId: "save_2",
        ok: false,
        code: "CONFLICT",
        error: "Version conflict",
      });
    });

    it("rejects invalid host→preview messages", () => {
      expect(parseHostToPreviewMessage(undefined)).toBeNull();
      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:set-theme",
          theme: "solarized",
        }),
      ).toBeNull();
      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:request-export",
          format: "webp",
        }),
      ).toBeNull();
      expect(
        parseHostToPreviewMessage({
          protocol: "wrong",
          type: "arti:reload",
        }),
      ).toBeNull();
      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:host-capabilities",
          mode: "unknown",
          canSave: true,
          canFork: true,
          versionNumber: 1,
        }),
      ).toBeNull();
      expect(
        parseHostToPreviewMessage({
          protocol: BRIDGE_PROTOCOL_VERSION,
          type: "arti:save-result",
          requestId: "save_1",
          ok: false,
          code: "UNKNOWN_CODE",
        }),
      ).toBeNull();
    });
  });

  describe("previewTokenRequestSchema & previewTokenResponseSchema", () => {
    it("validates token request and response payloads", () => {
      expect(previewTokenRequestSchema.parse({})).toEqual({});
      expect(previewTokenRequestSchema.parse({ version: 2 })).toEqual({ version: 2 });
      expect(previewTokenRequestSchema.parse({ version: "latest" })).toEqual({ version: "latest" });
      expect(previewTokenRequestSchema.safeParse({ version: 0 }).success).toBe(false);

      const artifactId = createArtifactId();
      const response = previewTokenResponseSchema.parse({
        token: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
        expiresAt: new Date().toISOString(),
        previewUrl: `http://localhost:4001/p/${artifactId}/1?token=abc`,
        artifactId,
        versionNumber: 1,
      });
      expect(response.artifactId).toBe(artifactId);
      expect(response.versionNumber).toBe(1);
    });
  });

  describe("isAllowedOrigin", () => {
    it("accepts exact HTTP/HTTPS origins and normalizes trailing slashes in allowlist", () => {
      expect(isAllowedOrigin("http://localhost:4001", ["http://localhost:4001"])).toBe(true);
      expect(isAllowedOrigin("http://localhost:4001", ["http://localhost:4001/"])).toBe(true);
      expect(
        isAllowedOrigin("https://preview.arti.example", [
          "https://studio.arti.example",
          "https://preview.arti.example",
        ]),
      ).toBe(true);
    });

    it("supports wildcard subdomain allowlist patterns", () => {
      expect(
        isAllowedOrigin("https://art-123.arti-usercontent.com", ["https://*.arti-usercontent.com"]),
      ).toBe(true);
      expect(
        isAllowedOrigin("https://arti-usercontent.com", ["https://*.arti-usercontent.com"]),
      ).toBe(false);
      expect(
        isAllowedOrigin("http://art-123.arti-usercontent.com", ["https://*.arti-usercontent.com"]),
      ).toBe(false);
    });

    it("rejects wildcards, null origins, paths, port/scheme mismatches, and non-HTTP schemes", () => {
      expect(isAllowedOrigin("null", ["http://localhost:4001", "null"])).toBe(false);
      expect(isAllowedOrigin("*", ["*"])).toBe(false);
      expect(isAllowedOrigin("http://localhost:4001", ["*"])).toBe(false);
      expect(isAllowedOrigin("http://localhost:4001/path", ["http://localhost:4001"])).toBe(false);
      expect(isAllowedOrigin("http://localhost:4002", ["http://localhost:4001"])).toBe(false);
      expect(isAllowedOrigin("https://localhost:4001", ["http://localhost:4001"])).toBe(false);
      expect(isAllowedOrigin("javascript:alert(1)", ["javascript:alert(1)"])).toBe(false);
      expect(isAllowedOrigin("", ["http://localhost:4001"])).toBe(false);
      expect(isAllowedOrigin("http://localhost:4001", [])).toBe(false);
    });
  });
});
