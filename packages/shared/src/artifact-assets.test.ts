import { describe, expect, it } from "vitest";
import {
  artifactAssetMimeTypeForPath,
  artifactAssetPathSchema,
  isArtifactAssetMimeType,
} from "./artifact-assets.js";

describe("artifact assets", () => {
  it.each(["assets/hero.avif", "a.PNG", "x/y.jpeg"])("accepts %s", (path) => {
    expect(artifactAssetPathSchema.safeParse(path).success).toBe(true);
  });

  it.each(["../x.png", "/x.png", "", "a\\b.png", "logo.svg", "App.tsx", 5, null])(
    "rejects %s without throwing",
    (path) => {
      expect(artifactAssetPathSchema.safeParse(path).success).toBe(false);
    },
  );

  it("classifies MIME types", () => {
    expect(artifactAssetMimeTypeForPath("a.JPG")).toBe("image/jpeg");
    expect(isArtifactAssetMimeType("image/png; charset=binary")).toBe(true);
    expect(isArtifactAssetMimeType("image/svg+xml")).toBe(false);
    expect(isArtifactAssetMimeType("toString")).toBe(false);
  });
});
