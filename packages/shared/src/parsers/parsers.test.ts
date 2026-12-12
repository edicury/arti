import { describe, expect, it } from "vitest";
import { inferCsvColumnStats, parseCsv, parseSlidesDeck, validateVegaLiteSpec } from "./index.js";

describe("parseSlidesDeck", () => {
  it("parses frontmatter and splits slides on horizontal rules", () => {
    const md = [
      "---",
      'title: "Quarterly Review"',
      "theme: dark",
      "aspectRatio: 4:3",
      "paginate: false",
      "---",
      "# Slide 1",
      "",
      "Intro body",
      "---",
      "# Slide 2",
      "",
      "- Bullet A",
      "- Bullet B",
    ].join("\n");

    const deck = parseSlidesDeck(md);
    expect(deck.frontmatter).toEqual({
      title: "Quarterly Review",
      theme: "dark",
      aspectRatio: "4:3",
      paginate: false,
    });
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]).toEqual({
      index: 0,
      markdown: "# Slide 1\n\nIntro body",
      notes: "",
    });
    expect(deck.slides[1]).toEqual({
      index: 1,
      markdown: "# Slide 2\n\n- Bullet A\n- Bullet B",
      notes: "",
    });
  });

  it("uses defaults when frontmatter is absent", () => {
    const deck = parseSlidesDeck("# Only Slide\n\nHello");
    expect(deck.frontmatter).toEqual({
      aspectRatio: "16:9",
      paginate: true,
    });
    expect(deck.slides).toEqual([
      {
        index: 0,
        markdown: "# Only Slide\n\nHello",
        notes: "",
      },
    ]);
  });

  it("ignores --- inside fenced code blocks (backticks and tildes)", () => {
    const md = [
      "# Code Slide",
      "",
      "```yaml",
      "---",
      "key: value",
      "---",
      "```",
      "",
      "~~~md",
      "---",
      "~~~",
      "",
      "---",
      "",
      "# Second Slide",
    ].join("\n");

    const deck = parseSlidesDeck(md);
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]?.markdown).toContain("```yaml\n---\nkey: value\n---\n```");
    expect(deck.slides[0]?.markdown).toContain("~~~md\n---\n~~~");
    expect(deck.slides[1]?.markdown).toBe("# Second Slide");
  });

  it("extracts HTML comment speaker notes and trailing Note: blocks", () => {
    const md = [
      "# Slide 1",
      "Content here",
      "<!-- Note: Say hello warmly -->",
      "---",
      "# Slide 2",
      "<!-- Note:",
      "Line one of note",
      "Line two of note",
      "-->",
      "---",
      "# Slide 3",
      "Main point",
      "",
      "Note:",
      "Remember to demo the chart.",
      "Pause for questions.",
    ].join("\n");

    const deck = parseSlidesDeck(md);
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[0]).toEqual({
      index: 0,
      markdown: "# Slide 1\nContent here",
      notes: "Say hello warmly",
    });
    expect(deck.slides[1]).toEqual({
      index: 1,
      markdown: "# Slide 2",
      notes: "Line one of note\nLine two of note",
    });
    expect(deck.slides[2]).toEqual({
      index: 2,
      markdown: "# Slide 3\nMain point",
      notes: "Remember to demo the chart.\nPause for questions.",
    });
  });

  it("does not extract Note: blocks or comments inside fenced code blocks", () => {
    const md = [
      "# Example",
      "```md",
      "<!-- Note: not a speaker note -->",
      "Note:",
      "still code",
      "```",
    ].join("\n");

    const deck = parseSlidesDeck(md);
    expect(deck.slides).toHaveLength(1);
    expect(deck.slides[0]?.notes).toBe("");
    expect(deck.slides[0]?.markdown).toContain("<!-- Note: not a speaker note -->");
    expect(deck.slides[0]?.markdown).toContain("Note:\nstill code");
  });

  it("handles CRLF line endings and empty input", () => {
    expect(parseSlidesDeck("")).toEqual({
      frontmatter: { aspectRatio: "16:9", paginate: true },
      slides: [],
    });

    const deck = parseSlidesDeck("---\r\ntitle: CRLF\r\n---\r\n# One\r\n---\r\n# Two\r\n");
    expect(deck.frontmatter.title).toBe("CRLF");
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0]?.markdown).toBe("# One");
    expect(deck.slides[1]?.markdown).toBe("# Two");
  });
});

describe("parseCsv & inferCsvColumnStats", () => {
  it("parses RFC 4180 CSV with quoted commas, escaped quotes, embedded newlines, and CRLF", () => {
    const csv = [
      "name,notes,score",
      '"Doe, Jane","Said ""hello""\nworld",95.5',
      '"Smith, Bob","Simple, note",80',
    ].join("\r\n");

    const result = parseCsv(csv);
    expect(result.delimiter).toBe(",");
    expect(result.headers).toEqual(["name", "notes", "score"]);
    expect(result.rows).toEqual([
      ["Doe, Jane", 'Said "hello"\nworld', "95.5"],
      ["Smith, Bob", "Simple, note", "80"],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("auto-detects TSV and semicolon-delimited files", () => {
    const tsv = "id\tname\tactive\n1\tAlice\ttrue\n2\tBob\tfalse\n";
    const tsvResult = parseCsv(tsv);
    expect(tsvResult.delimiter).toBe("\t");
    expect(tsvResult.headers).toEqual(["id", "name", "active"]);
    expect(tsvResult.rows).toEqual([
      ["1", "Alice", "true"],
      ["2", "Bob", "false"],
    ]);

    const semi = "city;temp;date\nParis;21.5;2025-05-01\nBerlin;18.0;2025-05-02";
    const semiResult = parseCsv(semi);
    expect(semiResult.delimiter).toBe(";");
    expect(semiResult.headers).toEqual(["city", "temp", "date"]);
    expect(semiResult.rows).toHaveLength(2);
  });

  it("emits warnings for malformed row lengths and unclosed quotes", () => {
    const malformed = 'a,b,c\n1,2\n3,4,5,6\n7,"unclosed';
    const result = parseCsv(malformed);
    expect(result.warnings.length).toBeGreaterThanOrEqual(3);
    expect(result.warnings.some((w) => w.includes("Row 2 has 2 columns (expected 3)"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("Row 3 has 4 columns (expected 3)"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("Unclosed quoted field"))).toBe(true);
  });

  it("handles empty CSV input", () => {
    expect(parseCsv("   \n  ")).toEqual({
      delimiter: ",",
      headers: [],
      rows: [],
      warnings: [],
    });
  });

  it("infers column types and numeric summary stats accurately", () => {
    const headers = ["amount", "active", "created_at", "label", "empty_col"];
    const rows = [
      ["10", "true", "2025-01-01", "alpha", ""],
      ["20", "false", "2025-01-02T12:30:00Z", "beta", ""],
      ["", "true", "2025-01-03", "alpha", ""],
      ["30", "FALSE", "2025-01-04", "", ""],
    ];

    const stats = inferCsvColumnStats(rows, headers);
    expect(stats).toHaveLength(5);

    expect(stats[0]).toEqual({
      name: "amount",
      index: 0,
      type: "number",
      rowCount: 4,
      nonNullCount: 3,
      distinctCount: 3,
      min: 10,
      max: 30,
      mean: 20,
    });

    expect(stats[1]).toEqual({
      name: "active",
      index: 1,
      type: "boolean",
      rowCount: 4,
      nonNullCount: 4,
      distinctCount: 3,
    });

    expect(stats[2]).toEqual({
      name: "created_at",
      index: 2,
      type: "date",
      rowCount: 4,
      nonNullCount: 4,
      distinctCount: 4,
    });

    expect(stats[3]).toEqual({
      name: "label",
      index: 3,
      type: "string",
      rowCount: 4,
      nonNullCount: 3,
      distinctCount: 2,
    });

    expect(stats[4]).toEqual({
      name: "empty_col",
      index: 4,
      type: "string",
      rowCount: 4,
      nonNullCount: 0,
      distinctCount: 0,
    });
  });
});

describe("validateVegaLiteSpec", () => {
  it("accepts valid single-view and composite Vega-Lite v5 specs with inline data", () => {
    const barSpec = JSON.stringify({
      $schema: "https://vega.github.io/schema/vega-lite/v5.json",
      data: { values: [{ a: "A", b: 28 }] },
      mark: "bar",
      encoding: {
        x: { field: "a", type: "nominal" },
        y: { field: "b", type: "quantitative" },
      },
    });
    const res1 = validateVegaLiteSpec(barSpec);
    expect(res1.ok).toBe(true);
    if (res1.ok) {
      expect(res1.spec.mark).toBe("bar");
    }

    const layerSpec = JSON.stringify({
      data: { values: [{ x: 1, y: 2 }] },
      layer: [{ mark: { type: "line" } }, { mark: "point" }],
    });
    const res2 = validateVegaLiteSpec(layerSpec);
    expect(res2.ok).toBe(true);
  });

  it("rejects invalid JSON, non-objects, and specs missing view keys", () => {
    const invalidJson = validateVegaLiteSpec("{not valid json");
    expect(invalidJson.ok).toBe(false);

    const arrayJson = validateVegaLiteSpec("[]");
    expect(arrayJson.ok).toBe(false);

    const missingKeys = validateVegaLiteSpec(JSON.stringify({ data: { values: [] } }));
    expect(missingKeys.ok).toBe(false);

    const badMark = validateVegaLiteSpec(JSON.stringify({ mark: 123 }));
    expect(badMark.ok).toBe(false);

    const emptyLayer = validateVegaLiteSpec(JSON.stringify({ layer: [] }));
    expect(emptyLayer.ok).toBe(false);
  });

  it("rejects external data.url by default (top-level and nested) and allows when opted in", () => {
    const httpsSpec = JSON.stringify({
      data: { url: "https://example.com/data.json" },
      mark: "point",
    });
    expect(validateVegaLiteSpec(httpsSpec).ok).toBe(false);
    expect(validateVegaLiteSpec(httpsSpec, { allowExternalData: true }).ok).toBe(true);

    const relativeSpec = JSON.stringify({
      data: { url: "./data/cars.csv" },
      mark: "bar",
    });
    expect(validateVegaLiteSpec(relativeSpec).ok).toBe(false);
    expect(validateVegaLiteSpec(relativeSpec, { allowExternalData: true }).ok).toBe(true);

    const nestedSpec = JSON.stringify({
      layer: [
        {
          data: { url: "http://evil.example/leak.csv" },
          mark: "line",
        },
      ],
    });
    expect(validateVegaLiteSpec(nestedSpec).ok).toBe(false);
    expect(validateVegaLiteSpec(nestedSpec, { allowExternalData: true }).ok).toBe(true);
  });
});
