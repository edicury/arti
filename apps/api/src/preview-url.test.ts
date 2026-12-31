import { describe, expect, it } from "vitest";
import { buildPreviewUrl } from "./preview-url.js";

describe("buildPreviewUrl", () => {
  const id = "art_01mb4qd9hrxk83eg1m5ysaennt";
  const previewOrigin = "https://preview.example.com/";

  it("uses the artifact's own origin only when isolation is enabled", () => {
    expect(buildPreviewUrl({ previewOrigin, previewIsolation: false }, id, 2, "t")).toBe(
      `https://preview.example.com/p/${id}/2?token=t`,
    );
    expect(buildPreviewUrl({ previewOrigin, previewIsolation: true }, id, 2, "t")).toBe(
      `https://01mb4qd9hrxk83eg1m5ysaennt.preview.example.com/p/${id}/2?token=t`,
    );
  });
});
