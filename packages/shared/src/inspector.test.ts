import { describe, expect, it } from "vitest";
import {
  formatViewport,
  inspectArtifactInputSchema,
  internalInspectRequestSchema,
  parseViewport,
  resolveViewportSize,
} from "./inspector.js";

describe("inspection viewport", () => {
  const custom = { width: 640, height: 400 };

  it("keeps an exact size through both request schemas", () => {
    expect(inspectArtifactInputSchema.parse({ viewport: custom }).viewport).toEqual(custom);
    expect(
      internalInspectRequestSchema.parse({ previewUrl: "http://p/x", viewport: custom }).viewport,
    ).toEqual(custom);
    expect(inspectArtifactInputSchema.parse({}).viewport).toBe("desktop");
  });

  it("resolves presets and exact sizes", () => {
    expect(resolveViewportSize("mobile")).toEqual({ width: 390, height: 844 });
    expect(resolveViewportSize(custom)).toEqual(custom);
  });

  it.each(["desktop", "mobile", "640x400"])("round-trips %s as text", (text) => {
    const viewport = parseViewport(text);
    expect(viewport !== null && formatViewport(viewport)).toBe(text);
  });

  it.each(["tablet", "10x10", "9999x400", "640x", ""])("rejects %s", (text) => {
    expect(parseViewport(text)).toBeNull();
  });
});
