import type { ArtifactMimeType } from "@arti/shared";

export interface StarterTemplate {
  readonly title: string;
  readonly content: string;
}

export const STARTER_TEMPLATES: Record<ArtifactMimeType, StarterTemplate> = {
  "application/vnd.arti.react": {
    title: "Interactive Counter",
    content: `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: 420 }}>
      <h1 style={{ fontSize: "1.5rem", fontWeight: 700, marginBottom: "0.5rem" }}>
        Arti React Component
      </h1>
      <p style={{ opacity: 0.75, marginBottom: "1.5rem" }}>
        Edit <code>App.tsx</code> and press Cmd+S to commit a new version.
      </p>
      <button
        type="button"
        onClick={() => setCount((c) => c + 1)}
        style={{
          padding: "0.625rem 1.25rem",
          borderRadius: "0.5rem",
          border: "none",
          background: "#2563eb",
          color: "#ffffff",
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        Clicked {count} {count === 1 ? "time" : "times"}
      </button>
    </div>
  );
}
`,
  },
  "text/html": {
    title: "Landing Card",
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Arti HTML Artifact</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: system-ui, -apple-system, sans-serif;
        background: linear-gradient(135deg, #0f172a, #1e293b);
        color: #f8fafc;
      }
      .card {
        max-width: 420px;
        padding: 2rem;
        border-radius: 1rem;
        background: rgba(255, 255, 255, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      h1 { margin: 0 0 0.5rem; font-size: 1.5rem; }
      p { margin: 0; color: #cbd5e1; line-height: 1.6; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Hello from Arti</h1>
      <p>This standalone HTML artifact runs inside a sandboxed preview origin.</p>
    </div>
  </body>
</html>
`,
  },
  "image/svg+xml": {
    title: "Geometric Badge",
    content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#3b82f6" />
      <stop offset="100%" stop-color="#8b5cf6" />
    </linearGradient>
  </defs>
  <rect width="320" height="200" rx="20" fill="url(#bg)" />
  <circle cx="96" cy="100" r="44" fill="#ffffff" fill-opacity="0.2" />
  <circle cx="96" cy="100" r="24" fill="#ffffff" />
  <text x="160" y="96" fill="#ffffff" font-family="system-ui, sans-serif" font-size="24" font-weight="700">
    Arti SVG
  </text>
  <text x="160" y="122" fill="#e0e7ff" font-family="system-ui, sans-serif" font-size="13">
    Vector graphic artifact
  </text>
</svg>
`,
  },
  "text/vnd.mermaid": {
    title: "System Architecture Flow",
    content: `flowchart LR
  User["User / Agent"] --> API["Arti REST API"]
  API --> DB[("PostgreSQL / SQLite")]
  API --> Storage[("Blob Store")]
  API --> Preview["Sandboxed Preview Origin"]
`,
  },
  "text/markdown": {
    title: "Project Notes",
    content: `# Project Notes

Welcome to **Arti Studio**.

## Highlights

- Immutable versioned artifacts
- Isolated preview origin with \`postMessage\` bridge
- Diff, restore, fork, and public share links

\`\`\`ts
export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}
\`\`\`
`,
  },
  "text/mdx": {
    title: "Interactive Guide",
    content: `# Interactive MDX Guide

MDX lets you combine **Markdown** prose with structured callouts and sections.

> Tip: Press \`Cmd+S\` in Studio to commit a new version snapshot.

## Checklist

- [x] Author content
- [x] Preview live
- [ ] Share with teammates
`,
  },
  "text/code": {
    title: "TypeScript Utility",
    content: `export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) {
    throw new RangeError("Chunk size must be positive");
  }

  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}
`,
  },
  "text/csv": {
    title: "Quarterly Metrics",
    content: `quarter,region,revenue,customers
Q1,North America,128400,412
Q1,Europe,94200,318
Q2,North America,142900,458
Q2,Europe,108600,355
Q3,North America,159300,502
Q3,Europe,121400,394
`,
  },
  "application/json": {
    title: "Service Configuration",
    content: `{
  "service": "arti-studio",
  "version": "1.0.0",
  "features": {
    "previewSandbox": true,
    "versionDiff": true,
    "publicShares": true
  },
  "limits": {
    "maxFilesPerVersion": 64,
    "previewTokenTtlSeconds": 300
  }
}
`,
  },
  "application/vnd.arti.vega-lite": {
    title: "Monthly Active Users",
    content: `{
  "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
  "description": "Monthly active users trend",
  "width": 420,
  "height": 240,
  "data": {
    "values": [
      { "month": "Jan", "users": 120 },
      { "month": "Feb", "users": 165 },
      { "month": "Mar", "users": 210 },
      { "month": "Apr", "users": 285 },
      { "month": "May", "users": 340 },
      { "month": "Jun", "users": 420 }
    ]
  },
  "mark": { "type": "bar", "cornerRadiusTopLeft": 4, "cornerRadiusTopRight": 4 },
  "encoding": {
    "x": { "field": "month", "type": "ordinal", "title": "Month" },
    "y": { "field": "users", "type": "quantitative", "title": "Active Users" },
    "color": { "value": "#3b82f6" }
  }
}
`,
  },
  "text/vnd.slides": {
    title: "Product Overview Deck",
    content: `# Arti Studio

Versioned artifact hosting for humans and AI agents

---

## Why Arti?

- Sandboxed preview origin for safe rendering
- Immutable multi-file VFS version history
- Instant diff, restore, fork, and share

---

## Next Steps

1. Create or edit an artifact
2. Inspect live console output
3. Export as ZIP, HTML, or SVG/PNG
`,
  },
};
