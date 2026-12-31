import { customSlugSchema, type LineageParent, RESERVED_SLUGS } from "@arti/shared";
import { describe, expect, it } from "vitest";
import { buildEmbedSnippet, formatLineageLabel } from "./embed-helpers";

describe("sharing embed helpers and slug validation", () => {
  describe("buildEmbedSnippet", () => {
    it("builds a sandboxed iframe snippet with default height and no query params", () => {
      const snippet = buildEmbedSnippet({
        webOrigin: "https://arti.example.com/",
        slug: "sales-dashboard",
      });

      expect(snippet).toContain('src="https://arti.example.com/embed/sales-dashboard"');
      expect(snippet).toContain('width="100%"');
      expect(snippet).toContain('height="480"');
      expect(snippet).toContain('sandbox="allow-scripts allow-forms allow-downloads allow-popups"');
      expect(snippet).not.toContain("allow-same-origin");
    });

    it("includes theme, chrome, and custom height options when provided", () => {
      const snippet = buildEmbedSnippet({
        webOrigin: "https://arti.example.com",
        slug: "quarterly-report",
        theme: "dark",
        chrome: "minimal",
        height: 640,
      });

      expect(snippet).toContain(
        'src="https://arti.example.com/embed/quarterly-report?theme=dark&amp;chrome=minimal"',
      );
      expect(snippet).toContain('height="640"');
    });
  });

  describe("formatLineageLabel", () => {
    it("formats available parent title cleanly", () => {
      const parent: LineageParent = {
        artifactId: "art_parent_01",
        versionId: "ver_01",
        available: true,
        title: "Interactive KPI Dashboard",
        slug: "interactive-kpi-dashboard",
      };

      expect(formatLineageLabel(parent)).toBe("Forked from Interactive KPI Dashboard");
    });

    it("includes version number when provided on available parent", () => {
      expect(
        formatLineageLabel({
          available: true,
          title: "Architecture Diagram",
          versionNumber: 3,
        }),
      ).toBe("Forked from Architecture Diagram (v3)");
    });

    it("returns private artifact fallback when parent is unavailable, private, or deleted", () => {
      const privateParent: LineageParent = {
        artifactId: "art_private_01",
        versionId: null,
        available: false,
        title: null,
        slug: null,
      };

      expect(formatLineageLabel(privateParent)).toBe("Forked from a private artifact");
      expect(formatLineageLabel(null)).toBe("Forked from a private artifact");
      expect(formatLineageLabel(undefined)).toBe("Forked from a private artifact");
      expect(formatLineageLabel({ available: true, title: "   " })).toBe(
        "Forked from a private artifact",
      );
    });
  });

  describe("RESERVED_SLUGS validation", () => {
    it("rejects every reserved slug via customSlugSchema", () => {
      expect(RESERVED_SLUGS.length).toBeGreaterThan(0);

      for (const reserved of RESERVED_SLUGS) {
        const result = customSlugSchema.safeParse(reserved);
        expect(result.success).toBe(false);
      }
    });

    it("accepts valid non-reserved slugs and rejects invalid formats", () => {
      expect(customSlugSchema.safeParse("my-cool-chart-2026").success).toBe(true);
      expect(customSlugSchema.safeParse("ab").success).toBe(false);
      expect(customSlugSchema.safeParse("-leading-hyphen").success).toBe(false);
      expect(customSlugSchema.safeParse("UpperCase").success).toBe(false);
    });
  });
});
