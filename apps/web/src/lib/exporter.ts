import type { ArtifactMimeType } from "@arti/shared";
import { strToU8, zipSync } from "fflate";

export function buildZipBytes(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    const normalizedPath = path.replace(/^\/+/, "");
    if (normalizedPath.length === 0) {
      continue;
    }
    entries[normalizedPath] = strToU8(content);
  }
  return zipSync(entries, { level: 6 });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface BuildStandaloneHtmlOptions {
  readonly title: string;
  readonly mimeType: ArtifactMimeType;
  readonly content: string;
}

export function buildStandaloneHtml(opts: BuildStandaloneHtmlOptions): string {
  const { title, mimeType, content } = opts;
  const safeTitle = escapeHtml(title);

  if (mimeType === "text/html") {
    if (/<!doctype\s+html|<html[\s>]/i.test(content)) {
      return content;
    }
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body>
${content}
  </body>
</html>`;
  }

  if (mimeType === "image/svg+xml") {
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    <style>
      :root { color-scheme: light dark; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: #fafafa;
        color: #18181b;
        font-family: system-ui, -apple-system, sans-serif;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #09090b; color: #fafafa; }
      }
      svg { max-width: 100%; height: auto; }
    </style>
  </head>
  <body>
${content}
  </body>
</html>`;
  }

  const safeContent = escapeHtml(content);
  const safeMime = escapeHtml(mimeType);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    <style>
      :root { color-scheme: light dark; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 2rem;
        background: #fafafa;
        color: #18181b;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.6;
      }
      @media (prefers-color-scheme: dark) {
        body { background: #09090b; color: #f4f4f5; }
        pre { background: #18181b; border-color: #27272a; }
        .badge { background: #27272a; color: #d4d4d8; }
      }
      main { max-width: 56rem; margin: 0 auto; }
      header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        margin-bottom: 1.5rem;
        padding-bottom: 1rem;
        border-bottom: 1px solid rgba(113, 113, 122, 0.25);
      }
      h1 { margin: 0; font-size: 1.375rem; font-weight: 600; }
      .badge {
        display: inline-block;
        padding: 0.2rem 0.55rem;
        border-radius: 9999px;
        background: #e4e4e7;
        color: #3f3f46;
        font-size: 0.75rem;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      pre {
        margin: 0;
        padding: 1.25rem;
        border-radius: 0.75rem;
        border: 1px solid #e4e4e7;
        background: #ffffff;
        overflow-x: auto;
        font-size: 0.875rem;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>${safeTitle}</h1>
        <span class="badge">${safeMime}</span>
      </header>
      <pre><code>${safeContent}</code></pre>
    </main>
  </body>
</html>`;
}

export function stripNoncesForStandaloneHtml(html: string): string {
  return html.replace(/(<script\b[^>]*?)\s+nonce="[^"]*"/gi, "$1");
}

export interface FetchRenderedStandaloneHtmlOptions {
  readonly previewUrl: string | null;
  readonly theme?: "light" | "dark";
  readonly fallback: BuildStandaloneHtmlOptions;
}

export async function fetchRenderedStandaloneHtml(
  opts: FetchRenderedStandaloneHtmlOptions,
): Promise<string> {
  const { previewUrl, theme, fallback } = opts;
  if (fallback.mimeType === "text/html" || fallback.mimeType === "image/svg+xml") {
    return buildStandaloneHtml(fallback);
  }
  if (previewUrl) {
    try {
      const url = new URL(previewUrl, window.location.origin);
      if (theme && !url.searchParams.has("theme")) {
        url.searchParams.set("theme", theme);
      }
      const res = await fetch(url.toString(), { method: "GET", mode: "cors" });
      if (res.ok) {
        const html = await res.text();
        if (/<!doctype\s+html|<html[\s>]/i.test(html)) {
          return stripNoncesForStandaloneHtml(html);
        }
      }
    } catch {
      // Fall back to static wrapper if preview fetch fails
    }
  }
  return buildStandaloneHtml(fallback);
}

export function downloadBytes(
  bytes: Uint8Array | string,
  filename: string,
  mimeType: string,
): void {
  const part: BlobPart = typeof bytes === "string" ? bytes : new Uint8Array(bytes);
  const blob = new Blob([part], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
