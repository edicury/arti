import { type ArtifactFile, type ArtifactMimeType, isArtifactAssetMimeType } from "@arti/shared";
import { strToU8, zipSync } from "fflate";

/** Splits version files into editable text and binary assets, which must not be decoded as text. */
export function partitionVersionFiles(files: readonly ArtifactFile[]): {
  readonly textFiles: ArtifactFile[];
  readonly assetFiles: ArtifactFile[];
} {
  return {
    textFiles: files.filter((file) => !isArtifactAssetMimeType(file.mimeType)),
    assetFiles: files.filter((file) => isArtifactAssetMimeType(file.mimeType)),
  };
}

export interface LoadedAsset {
  readonly path: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export async function loadAssets(
  files: readonly ArtifactFile[],
  fetchBytes: (path: string) => Promise<Uint8Array>,
): Promise<LoadedAsset[]> {
  return Promise.all(
    files.map(async (file) => ({
      path: file.path,
      mimeType: file.mimeType,
      bytes: await fetchBytes(file.path),
    })),
  );
}

export function buildZipBytes(files: Record<string, string | Uint8Array>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    const normalizedPath = path.replace(/^\/+/, "");
    if (normalizedPath.length === 0) {
      continue;
    }
    entries[normalizedPath] = typeof content === "string" ? strToU8(content) : content;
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Makes exported HTML self-contained: drops the preview-only <base> tag (for private previews its
 * URL contains a preview token) and inlines quoted, url(...) or unquoted-attribute asset references.
 */
export function embedAssetsInStandaloneHtml(html: string, assets: readonly LoadedAsset[]): string {
  let output = html.replace(/<base\b[^>]*\shref="\/(?:p|s)\/[^"]*\/assets\/"[^>]*>/gi, "");
  for (const asset of assets) {
    const dataUrl = `data:${asset.mimeType};base64,${bytesToBase64(asset.bytes)}`;
    const encoded = asset.path.split("/").map(encodeURIComponent).join("/");
    for (const candidate of new Set([asset.path, encoded])) {
      const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      output = output.replace(
        new RegExp(
          `(["'(=\`]|&quot;|&#39;)(?:\\./)?${escaped}(?=["')\\s\\\\>\`]|&quot;|&#39;)`,
          "g",
        ),
        (_match, prefix: string) => `${prefix}${dataUrl}`,
      );
    }
  }
  return output;
}

export interface FetchRenderedStandaloneHtmlOptions {
  readonly previewUrl: string | null;
  readonly theme?: "light" | "dark";
  readonly fallback: BuildStandaloneHtmlOptions;
  readonly assets?: readonly LoadedAsset[];
}

export async function fetchRenderedStandaloneHtml(
  opts: FetchRenderedStandaloneHtmlOptions,
): Promise<string> {
  return embedAssetsInStandaloneHtml(await fetchStandaloneHtml(opts), opts.assets ?? []);
}

async function fetchStandaloneHtml(opts: FetchRenderedStandaloneHtmlOptions): Promise<string> {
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
