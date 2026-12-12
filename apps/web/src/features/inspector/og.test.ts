import { describe, expect, it } from "vitest";
import { buildOgMetaTags, buildPlaceholderThumbnailSvg } from "./og-helpers";

describe("inspector OG meta & placeholder thumbnail helpers", () => {
  describe("buildOgMetaTags", () => {
    it("generates Open Graph and Twitter summary_large_image tags", () => {
      const tags = buildOgMetaTags({
        title: "Interactive Sales Dashboard",
        description: "Quarterly revenue metrics with live filters",
        thumbnailUrl: "https://arti.example.com/api/v1/artifacts/art_123/thumbnail",
        pageUrl: "https://arti.example.com/s/sales-dashboard",
      });

      const byKey = new Map(tags.map((tag) => [tag.key, tag]));
      expect(byKey.get("og:type")).toEqual({
        attr: "property",
        key: "og:type",
        content: "website",
      });
      expect(byKey.get("og:title")?.content).toBe("Interactive Sales Dashboard");
      expect(byKey.get("og:description")?.content).toBe(
        "Quarterly revenue metrics with live filters",
      );
      expect(byKey.get("og:image")?.content).toBe(
        "https://arti.example.com/api/v1/artifacts/art_123/thumbnail",
      );
      expect(byKey.get("og:url")?.content).toBe("https://arti.example.com/s/sales-dashboard");
      expect(byKey.get("twitter:card")).toEqual({
        attr: "name",
        key: "twitter:card",
        content: "summary_large_image",
      });
      expect(byKey.get("twitter:image")?.content).toBe(
        "https://arti.example.com/api/v1/artifacts/art_123/thumbnail",
      );
    });

    it("falls back to default description and omits optional image/url when absent", () => {
      const tags = buildOgMetaTags({
        title: "Architecture Flowchart",
        description: null,
        thumbnailUrl: null,
        pageUrl: undefined,
      });

      const keys = tags.map((tag) => tag.key);
      expect(keys).toContain("og:title");
      expect(keys).toContain("og:description");
      expect(keys).toContain("twitter:card");
      expect(keys).not.toContain("og:image");
      expect(keys).not.toContain("og:url");
    });
  });

  describe("buildPlaceholderThumbnailSvg", () => {
    it("is deterministic and escapes XML characters in the artifact title", () => {
      const svg1 = buildPlaceholderThumbnailSvg(
        "Q4 Revenue & <Forecast>",
        "application/vnd.arti.react",
      );
      const svg2 = buildPlaceholderThumbnailSvg(
        "Q4 Revenue & <Forecast>",
        "application/vnd.arti.react",
      );

      expect(svg1).toBe(svg2);
      expect(svg1).toContain('width="1200" height="630"');
      expect(svg1).toContain("Q4 Revenue &amp; &lt;Forecast&gt;");
      expect(svg1).toContain("React");
      expect(svg1).toContain("<svg");
      expect(svg1).toContain("</svg>");
    });
  });
});
