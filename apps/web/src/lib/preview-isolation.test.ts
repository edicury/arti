import { describe, expect, it } from "vitest";
import { previewSandbox, resolvePreviewOrigin } from "./preview-isolation";

const config = (previewIsolation: boolean) => ({
  authMode: "local" as const,
  registrationEnabled: false,
  previewOrigin: "https://preview.example.com",
  previewIsolation,
});

describe("preview isolation", () => {
  it("grants allow-same-origin only when artifacts have their own origin", () => {
    expect(previewSandbox(config(true), "allow-scripts")).toBe("allow-scripts allow-same-origin");
    expect(previewSandbox(config(false), "allow-scripts")).toBe("allow-scripts");
    expect(previewSandbox(null, "allow-scripts")).toBe("allow-scripts");
  });

  it("resolves the artifact's origin", () => {
    const id = "art_01mb4qd9hrxk83eg1m5ysaennt";
    expect(resolvePreviewOrigin(config(true), id)).toBe(
      "https://01mb4qd9hrxk83eg1m5ysaennt.preview.example.com",
    );
    expect(resolvePreviewOrigin(config(false), id)).toBe("https://preview.example.com");
    expect(resolvePreviewOrigin(config(true))).toBe("https://preview.example.com");
  });
});
