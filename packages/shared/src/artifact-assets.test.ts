import { describe, expect, it } from "vitest";
import {
  artifactAssetMimeTypeForPath,
  artifactAssetUploadTicketRequestSchema,
  isArtifactAssetMimeType,
} from "./artifact-assets.js";

describe("artifact assets", () => {
  it.each(["assets/hero.avif", "a.PNG", "src/App.tsx", "logo.svg"])("accepts %s", (path) => {
    expect(artifactAssetUploadTicketRequestSchema.safeParse({ paths: [path] }).success).toBe(true);
  });

  it.each(["../x.png", "/x.png", "", "a\\b.png", 5, null])(
    "rejects %s without throwing",
    (path) => {
      expect(artifactAssetUploadTicketRequestSchema.safeParse({ paths: [path] }).success).toBe(
        false,
      );
    },
  );

  it("classifies MIME types", () => {
    expect(artifactAssetMimeTypeForPath("a.JPG")).toBe("image/jpeg");
    expect(isArtifactAssetMimeType("image/png; charset=binary")).toBe(true);
    expect(isArtifactAssetMimeType("image/svg+xml")).toBe(false);
    expect(isArtifactAssetMimeType("toString")).toBe(false);
  });
});
