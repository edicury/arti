import { describe, expect, it } from "vitest";
import { detectLayoutWarnings } from "./layout-lint.js";

describe("detectLayoutWarnings", () => {
  it("flags grid combined with space-y-* in JSX className", () => {
    const warnings = detectLayoutWarnings(
      {
        "App.tsx": [
          "export default function App() {",
          '  return <div className="grid grid-cols-3 gap-4 space-y-4"><div /><div /></div>;',
          "}",
        ].join("\n"),
      },
      "application/vnd.arti.react",
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("GRID_WITH_SPACE_Y");
    expect(warnings[0]?.line).toBe(2);
    expect(warnings[0]?.message).toContain("space-y-4");
  });

  it("ignores space-y-0 reset on a grid container", () => {
    const warnings = detectLayoutWarnings(
      {
        "App.tsx": 'export default () => <div className="grid grid-cols-2 gap-4 space-y-0" />;',
      },
      "application/vnd.arti.react",
    );

    expect(warnings).toHaveLength(0);
  });

  it("flags .card + .card { margin-top } in HTML <style> when artifact uses CSS Grid", () => {
    const html = `<!doctype html>
<html>
<head>
  <style>
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    .card + .card { margin-top: 16px; }
  </style>
</head>
<body><div class="grid"><div class="card">1</div><div class="card">2</div></div></body>
</html>`;

    const warnings = detectLayoutWarnings({ "index.html": html }, "text/html");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe("SIBLING_MARGIN_TOP_WITH_GRID");
    expect(warnings[0]?.line).toBe(6);
  });

  it("does not flag sibling margin-top when artifact does not use CSS Grid", () => {
    const html = `<style>.card + .card { margin-top: 16px; }</style><div class="card">1</div><div class="card">2</div>`;
    const warnings = detectLayoutWarnings({ "index.html": html }, "text/html");
    expect(warnings).toHaveLength(0);
  });

  it("ignores non-HTML/React MIME types", () => {
    const warnings = detectLayoutWarnings(
      { "README.md": '<div class="grid space-y-4"></div>' },
      "text/markdown",
    );
    expect(warnings).toHaveLength(0);
  });
});
