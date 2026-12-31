import type { ArtifactMimeType } from "@arti/shared";
import { Marked } from "marked";
import { buildAssetBaseTags, hasAssets, normalizeAssetBaseUrl } from "./asset-base.js";
import { buildBridgeScript } from "./bridge-script.js";
import { escapeHtml, sanitizeHtmlFragment, sanitizeSvg } from "./sanitize.js";

export interface RenderCoreInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint: string;
  readonly content: string;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly assetBaseUrl: string;
  readonly assetPaths?: readonly string[] | undefined;
  readonly initialTheme?: "light" | "dark" | undefined;
}

export interface RenderCoreOutput {
  readonly html: string;
  readonly supported: boolean;
}

export interface RenderErrorDocumentOptions {
  readonly title: string;
  readonly message: string;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly artifactId: string;
  readonly versionNumber: number;
}

const markdownParser = new Marked({
  gfm: true,
  breaks: false,
});

const EXTENSION_TO_LANGUAGE: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".tsx": "tsx",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "javascript",
  ".jsx": "jsx",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".hpp": "cpp",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".sql": "sql",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".css": "css",
  ".html": "html",
  ".htm": "html",
  ".json": "json",
  ".md": "markdown",
  ".txt": "plaintext",
};

const CODE_KEYWORDS: ReadonlySet<string> = new Set([
  "abstract",
  "as",
  "async",
  "await",
  "bool",
  "boolean",
  "break",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "create",
  "def",
  "default",
  "defer",
  "delete",
  "do",
  "elif",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "final",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "go",
  "if",
  "impl",
  "implements",
  "import",
  "in",
  "insert",
  "interface",
  "into",
  "is",
  "join",
  "let",
  "loop",
  "match",
  "mod",
  "mut",
  "namespace",
  "new",
  "nil",
  "none",
  "not",
  "null",
  "number",
  "of",
  "or",
  "order",
  "package",
  "private",
  "protected",
  "pub",
  "public",
  "raise",
  "readonly",
  "return",
  "select",
  "self",
  "static",
  "string",
  "struct",
  "super",
  "switch",
  "table",
  "this",
  "throw",
  "trait",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "union",
  "update",
  "use",
  "values",
  "var",
  "void",
  "where",
  "while",
  "with",
  "yield",
]);

function escapeScriptText(raw: string): string {
  return raw.replace(/<\/script/gi, "<\\/script");
}

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function inferLanguageFromEntrypoint(entrypoint: string): string {
  const lower = entrypoint.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx === -1) {
    return "plaintext";
  }
  const ext = lower.slice(dotIdx);
  return EXTENSION_TO_LANGUAGE[ext] ?? "plaintext";
}

function highlightCodeLine(line: string, language: string): string {
  if (language === "plaintext" || line.length === 0) {
    return escapeHtml(line);
  }

  const tokenRe =
    /(\/\/.*$|#.*$|--\s.*$|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let result = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRe.exec(line);

  while (match !== null) {
    const token = match[0];
    const start = match.index;
    if (start > lastIndex) {
      result += escapeHtml(line.slice(lastIndex, start));
    }

    const escaped = escapeHtml(token);
    if (
      token.startsWith("//") ||
      token.startsWith("/*") ||
      (token.startsWith("#") &&
        (language === "python" ||
          language === "bash" ||
          language === "yaml" ||
          language === "toml")) ||
      (token.startsWith("--") && language === "sql")
    ) {
      result += `<span class="tok-comment">${escaped}</span>`;
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith("`")) {
      result += `<span class="tok-string">${escaped}</span>`;
    } else if (/^\d/.test(token)) {
      result += `<span class="tok-number">${escaped}</span>`;
    } else if (CODE_KEYWORDS.has(token.toLowerCase())) {
      result += `<span class="tok-keyword">${escaped}</span>`;
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(token)) {
      result += `<span class="tok-type">${escaped}</span>`;
    } else {
      result += escaped;
    }

    lastIndex = start + token.length;
    match = tokenRe.exec(line);
  }

  if (lastIndex < line.length) {
    result += escapeHtml(line.slice(lastIndex));
  }
  return result;
}

const SHARED_THEME_CSS = `
:root, :root[data-theme="light"] {
  --bg: #ffffff;
  --surface: #f6f8fa;
  --surface-elevated: #ffffff;
  --border: #d0d7de;
  --text: #1f2328;
  --text-muted: #656d76;
  --accent: #0969da;
  --danger-bg: #ffebe9;
  --danger-border: #ff8182;
  --danger-text: #cf222e;
  --checker-a: #f3f4f6;
  --checker-b: #e5e7eb;
  --code-bg: #f6f8fa;
  --tok-keyword: #cf222e;
  --tok-string: #0a3069;
  --tok-comment: #6e7781;
  --tok-number: #0550ae;
  --tok-type: #953800;
}
:root[data-theme="dark"] {
  --bg: #0d1117;
  --surface: #161b22;
  --surface-elevated: #1c2128;
  --border: #30363d;
  --text: #e6edf3;
  --text-muted: #8b949e;
  --accent: #58a6ff;
  --danger-bg: #3b1219;
  --danger-border: #f85149;
  --danger-text: #ff7b72;
  --checker-a: #161b22;
  --checker-b: #1f242c;
  --code-bg: #161b22;
  --tok-keyword: #ff7b72;
  --tok-string: #a5d6ff;
  --tok-comment: #8b949e;
  --tok-number: #79c0ff;
  --tok-type: #ffa657;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.5;
}
`;

export function renderErrorDocument(opts: RenderErrorDocumentOptions): string {
  const bridge = buildBridgeScript({
    targetOrigin: opts.targetOrigin,
    allowedOrigins: opts.allowedOrigins,
    artifactId: opts.artifactId,
    versionNumber: opts.versionNumber,
  });
  const escapedNonce = escapeHtml(opts.nonce);
  const escapedTitle = escapeHtml(opts.title);
  const escapedMessage = escapeHtml(opts.message);
  const serializedMessage = serializeJsonForScript(opts.message);

  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapedTitle} — Preview Error</title>
  <style>${SHARED_THEME_CSS}
  body { display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; }
  .arti-error-card {
    max-width: 560px;
    width: 100%;
    background: var(--danger-bg);
    border: 1px solid var(--danger-border);
    border-radius: 10px;
    padding: 20px 24px;
    color: var(--text);
  }
  .arti-error-title {
    margin: 0 0 8px 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--danger-text);
  }
  .arti-error-message {
    margin: 0;
    font-size: 14px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <div class="arti-error-card" role="alert">
    <h1 class="arti-error-title">${escapedTitle}</h1>
    <p class="arti-error-message">${escapedMessage}</p>
  </div>
  <script nonce="${escapedNonce}">
    if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
      window.__artiBridge.emitError(${serializedMessage});
    }
  </script>
</body>
</html>`;
}

function renderHtmlArtifact(input: RenderCoreInput): string {
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
    stripAssetBaseOnExport: hasAssets(input),
  });
  const escapedNonce = escapeHtml(input.nonce);
  const baseHref = escapeHtml(normalizeAssetBaseUrl(input.assetBaseUrl));
  const hasBaseTag = /<base[\s>]/i.test(input.content);
  const baseTag = hasBaseTag ? "" : `<base href="${baseHref}">`;
  const bridgeTag = `<script nonce="${escapedNonce}">${bridge}</script>`;
  const injection = `${baseTag}${bridgeTag}`;
  const theme = input.initialTheme ?? "light";

  const isFullDocument = /<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(input.content);
  if (!isFullDocument) {
    return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(input.title)}</title>
  ${injection}
</head>
<body>
${input.content}
</body>
</html>`;
  }

  if (/<head(?:\s[^>]*)?>/i.test(input.content)) {
    return input.content.replace(/<head(?:\s[^>]*)?>/i, (match) => `${match}\n${injection}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(input.content)) {
    return input.content.replace(
      /<html(?:\s[^>]*)?>/i,
      (match) => `${match}\n<head>${injection}</head>`,
    );
  }
  if (/<!doctype[^>]*>/i.test(input.content)) {
    return input.content.replace(/<!doctype[^>]*>/i, (match) => `${match}\n${injection}`);
  }
  return `${injection}\n${input.content}`;
}

function renderSvgArtifact(input: RenderCoreInput): string {
  const sanitized = sanitizeSvg(input.content);
  if (!sanitized || !/<svg[\s>]/i.test(sanitized)) {
    return renderErrorDocument({
      title: input.title,
      message: "Invalid or empty SVG document: expected a root <svg> element.",
      nonce: input.nonce,
      targetOrigin: input.targetOrigin,
      allowedOrigins: input.allowedOrigins,
      artifactId: input.artifactId,
      versionNumber: input.versionNumber,
    });
  }

  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const escapedNonce = escapeHtml(input.nonce);
  const theme = input.initialTheme ?? "light";
  const serializedSvg = serializeJsonForScript(sanitized);
  const serializedFilename = serializeJsonForScript(
    input.entrypoint.endsWith(".svg") ? input.entrypoint : `${input.entrypoint}.svg`,
  );

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(input.title)}</title>
  <style>${SHARED_THEME_CSS}
  body { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  .toolbar {
    display: flex; align-items: center; gap: 6px; padding: 8px 12px;
    background: var(--surface); border-bottom: 1px solid var(--border);
    font-size: 13px; flex-shrink: 0;
  }
  .toolbar-spacer { flex: 1; }
  .btn {
    background: var(--surface-elevated); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px;
    padding: 4px 10px; font-size: 12px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .btn[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
  .zoom-label { min-width: 48px; text-align: center; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .viewport {
    position: relative; flex: 1; overflow: hidden; cursor: grab;
    display: flex; align-items: center; justify-content: center;
  }
  .viewport.dragging { cursor: grabbing; }
  .viewport.checkerboard {
    background-image:
      linear-gradient(45deg, var(--checker-b) 25%, transparent 25%),
      linear-gradient(-45deg, var(--checker-b) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, var(--checker-b) 75%),
      linear-gradient(-45deg, transparent 75%, var(--checker-b) 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0;
    background-color: var(--checker-a);
  }
  .stage { transform-origin: center center; transition: transform 0.05s linear; }
  .stage svg { display: block; max-width: 100%; height: auto; }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <div class="toolbar">
    <button type="button" class="btn" id="zoom-out" title="Zoom out">-</button>
    <span class="zoom-label" id="zoom-label">100%</span>
    <button type="button" class="btn" id="zoom-in" title="Zoom in">+</button>
    <button type="button" class="btn" id="zoom-reset">Reset</button>
    <button type="button" class="btn" id="toggle-checker" aria-pressed="true">Checkerboard</button>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="export-svg">Export SVG</button>
  </div>
  <div class="viewport checkerboard" id="viewport">
    <div class="stage" id="stage">${sanitized}</div>
  </div>
  <script nonce="${escapedNonce}">
  (function () {
    var rawSvg = ${serializedSvg};
    var filename = ${serializedFilename};
    var viewport = document.getElementById("viewport");
    var stage = document.getElementById("stage");
    var zoomLabel = document.getElementById("zoom-label");
    var scale = 1, tx = 0, ty = 0, dragging = false, startX = 0, startY = 0;

    function applyTransform() {
      stage.style.transform = "translate(" + tx + "px, " + ty + "px) scale(" + scale + ")";
      zoomLabel.textContent = Math.round(scale * 100) + "%";
    }
    function setScale(next) {
      scale = Math.min(10, Math.max(0.1, next));
      applyTransform();
    }

    document.getElementById("zoom-in").addEventListener("click", function () { setScale(scale * 1.25); });
    document.getElementById("zoom-out").addEventListener("click", function () { setScale(scale / 1.25); });
    document.getElementById("zoom-reset").addEventListener("click", function () { scale = 1; tx = 0; ty = 0; applyTransform(); });

    var checkerBtn = document.getElementById("toggle-checker");
    checkerBtn.addEventListener("click", function () {
      var active = viewport.classList.toggle("checkerboard");
      checkerBtn.setAttribute("aria-pressed", String(active));
    });

    document.getElementById("export-svg").addEventListener("click", function () {
      var blob = new Blob([rawSvg], { type: "image/svg+xml;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    viewport.addEventListener("wheel", function (e) {
      e.preventDefault();
      var factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      setScale(scale * factor);
    }, { passive: false });

    viewport.addEventListener("pointerdown", function (e) {
      dragging = true;
      startX = e.clientX - tx;
      startY = e.clientY - ty;
      viewport.classList.add("dragging");
      viewport.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      tx = e.clientX - startX;
      ty = e.clientY - startY;
      applyTransform();
    });
    viewport.addEventListener("pointerup", function () {
      dragging = false;
      viewport.classList.remove("dragging");
    });

    if (window.__artiBridge && typeof window.__artiBridge.setExporter === "function") {
      window.__artiBridge.setExporter(function (format) {
        return format === "svg" ? rawSvg : null;
      });
    }
  })();
  </script>
</body>
</html>`;
}

function renderMermaidArtifact(input: RenderCoreInput): string {
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const escapedNonce = escapeHtml(input.nonce);
  const theme = input.initialTheme ?? "light";
  const escapedSource = escapeScriptText(input.content);
  const serializedFilename = serializeJsonForScript(
    `${input.entrypoint.replace(/\.[^.]+$/, "")}.svg`,
  );

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(input.title)}</title>
  <style>${SHARED_THEME_CSS}
  body { display: flex; flex-direction: column; height: 100vh; overflow: hidden; }
  .toolbar {
    display: flex; align-items: center; gap: 6px; padding: 8px 12px;
    background: var(--surface); border-bottom: 1px solid var(--border);
    font-size: 13px; flex-shrink: 0;
  }
  .toolbar-spacer { flex: 1; }
  .btn {
    background: var(--surface-elevated); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px;
    padding: 4px 10px; font-size: 12px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .zoom-label { min-width: 48px; text-align: center; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .viewport {
    position: relative; flex: 1; overflow: hidden; cursor: grab;
    display: flex; align-items: center; justify-content: center; padding: 24px;
  }
  .viewport.dragging { cursor: grabbing; }
  .stage { transform-origin: center center; }
  .error-card {
    display: none; max-width: 560px; width: 100%;
    background: var(--danger-bg); border: 1px solid var(--danger-border);
    border-radius: 10px; padding: 16px 20px;
  }
  .error-card.visible { display: block; }
  .error-title { margin: 0 0 6px 0; font-size: 15px; font-weight: 600; color: var(--danger-text); }
  .error-msg { margin: 0; font-size: 13px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <div class="toolbar">
    <button type="button" class="btn" id="zoom-out">-</button>
    <span class="zoom-label" id="zoom-label">100%</span>
    <button type="button" class="btn" id="zoom-in">+</button>
    <button type="button" class="btn" id="zoom-reset">Reset</button>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="export-svg">Export SVG</button>
  </div>
  <div class="viewport" id="viewport">
    <div class="stage" id="mermaid-stage"></div>
    <div class="error-card" id="error-card" role="alert">
      <h2 class="error-title">Mermaid Diagram Error</h2>
      <pre class="error-msg" id="error-msg"></pre>
    </div>
  </div>
  <script type="text/plain" id="arti-mermaid-source">${escapedSource}</script>
  <script type="module" nonce="${escapedNonce}">
    const sourceEl = document.getElementById("arti-mermaid-source");
    const diagramText = sourceEl ? sourceEl.textContent || "" : "";
    const stage = document.getElementById("mermaid-stage");
    const viewport = document.getElementById("viewport");
    const zoomLabel = document.getElementById("zoom-label");
    const errorCard = document.getElementById("error-card");
    const errorMsg = document.getElementById("error-msg");
    const filename = ${serializedFilename};

    let scale = 1, tx = 0, ty = 0, dragging = false, startX = 0, startY = 0;
    let latestSvg = "";
    let renderCounter = 0;

    function applyTransform() {
      stage.style.transform = "translate(" + tx + "px, " + ty + "px) scale(" + scale + ")";
      zoomLabel.textContent = Math.round(scale * 100) + "%";
    }
    function setScale(next) {
      scale = Math.min(10, Math.max(0.1, next));
      applyTransform();
    }

    document.getElementById("zoom-in").addEventListener("click", () => setScale(scale * 1.25));
    document.getElementById("zoom-out").addEventListener("click", () => setScale(scale / 1.25));
    document.getElementById("zoom-reset").addEventListener("click", () => { scale = 1; tx = 0; ty = 0; applyTransform(); });

    viewport.addEventListener("wheel", (e) => {
      e.preventDefault();
      setScale(scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    viewport.addEventListener("pointerdown", (e) => {
      dragging = true;
      startX = e.clientX - tx;
      startY = e.clientY - ty;
      viewport.classList.add("dragging");
      viewport.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      tx = e.clientX - startX;
      ty = e.clientY - startY;
      applyTransform();
    });
    viewport.addEventListener("pointerup", () => {
      dragging = false;
      viewport.classList.remove("dragging");
    });

    document.getElementById("export-svg").addEventListener("click", () => {
      if (!latestSvg) return;
      const blob = new Blob([latestSvg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    if (window.__artiBridge && typeof window.__artiBridge.setExporter === "function") {
      window.__artiBridge.setExporter((format) => (format === "svg" && latestSvg ? latestSvg : null));
    }

    function showError(err) {
      const msg = err instanceof Error ? err.message : String(err || "Failed to render Mermaid diagram");
      stage.innerHTML = "";
      errorMsg.textContent = msg;
      errorCard.classList.add("visible");
      if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
        window.__artiBridge.emitError(msg);
      }
    }

    let mermaidMod = null;
    async function renderDiagram(theme) {
      try {
        if (!diagramText.trim()) {
          throw new Error("Mermaid diagram source is empty.");
        }
        if (!mermaidMod) {
          const imported = await import("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs");
          mermaidMod = imported.default || imported;
        }
        mermaidMod.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: theme === "dark" ? "dark" : "default"
        });
        renderCounter += 1;
        const { svg } = await mermaidMod.render("arti-mmd-" + renderCounter, diagramText);
        latestSvg = svg;
        errorCard.classList.remove("visible");
        stage.innerHTML = svg;
      } catch (err) {
        showError(err);
      }
    }

    const initialTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    await renderDiagram(initialTheme);

    window.addEventListener("arti:theme-change", (event) => {
      const nextTheme = event && event.detail && event.detail.theme === "dark" ? "dark" : "light";
      void renderDiagram(nextTheme);
    });
  </script>
</body>
</html>`;
}

function renderMarkdownArtifact(input: RenderCoreInput): string {
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
    stripAssetBaseOnExport: hasAssets(input),
  });
  const escapedNonce = escapeHtml(input.nonce);
  const theme = input.initialTheme ?? "light";
  const parsed = markdownParser.parse(input.content, { async: false });
  const sanitizedBody = sanitizeHtmlFragment(typeof parsed === "string" ? parsed : "");
  const isMdx = input.mimeType === "text/mdx";

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">${buildAssetBaseTags(input)}
  <title>${escapeHtml(input.title)}</title>
  <style>${SHARED_THEME_CSS}
  .prose-shell {
    max-width: 820px;
    margin: 0 auto;
    padding: 32px 24px 64px;
  }
  .mdx-badge {
    display: inline-block;
    margin-bottom: 16px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--text-muted);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 999px;
  }
  .prose h1, .prose h2, .prose h3, .prose h4 {
    margin-top: 1.5em;
    margin-bottom: 0.5em;
    font-weight: 600;
    line-height: 1.25;
  }
  .prose h1 { font-size: 2em; border-bottom: 1px solid var(--border); padding-bottom: 0.3em; }
  .prose h2 { font-size: 1.5em; border-bottom: 1px solid var(--border); padding-bottom: 0.25em; }
  .prose p { margin: 0 0 1em 0; }
  .prose a { color: var(--accent); text-decoration: none; }
  .prose a:hover { text-decoration: underline; }
  .prose blockquote {
    margin: 0 0 1em 0;
    padding: 0 1em;
    color: var(--text-muted);
    border-left: 4px solid var(--border);
  }
  .prose code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.875em;
    background: var(--code-bg);
    padding: 0.15em 0.35em;
    border-radius: 4px;
  }
  .prose pre {
    position: relative;
    background: var(--code-bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px 16px;
    overflow-x: auto;
    margin: 0 0 1.25em 0;
  }
  .prose pre code {
    background: transparent;
    padding: 0;
    font-size: 13px;
    line-height: 1.5;
  }
  .copy-code-btn {
    position: absolute;
    top: 8px;
    right: 8px;
    background: var(--surface-elevated);
    color: var(--text-muted);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .copy-code-btn:hover { color: var(--text); border-color: var(--accent); }
  .prose table {
    width: 100%;
    border-collapse: collapse;
    margin: 0 0 1.25em 0;
    font-size: 14px;
  }
  .prose th, .prose td {
    border: 1px solid var(--border);
    padding: 6px 12px;
    text-align: left;
  }
  .prose th { background: var(--surface); font-weight: 600; }
  .prose img { max-width: 100%; height: auto; border-radius: 6px; }
  .prose hr { border: 0; border-top: 1px solid var(--border); margin: 1.5em 0; }
  .prose input[type="checkbox"] { margin-right: 6px; }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <main class="prose-shell">
    ${isMdx ? '<div class="mdx-badge">MDX Static Preview</div>' : ""}
    <article class="prose" id="arti-prose">${sanitizedBody}</article>
  </main>
  <script nonce="${escapedNonce}">
  (function () {
    var blocks = document.querySelectorAll("#arti-prose pre");
    for (var i = 0; i < blocks.length; i++) {
      (function (pre) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "copy-code-btn";
        btn.textContent = "Copy";
        btn.addEventListener("click", function () {
          var codeEl = pre.querySelector("code");
          var text = codeEl ? codeEl.textContent || "" : pre.textContent || "";
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              btn.textContent = "Copied";
              setTimeout(function () { btn.textContent = "Copy"; }, 1500);
            }).catch(function () {});
          }
        });
        pre.appendChild(btn);
      })(blocks[i]);
    }
  })();
  </script>
</body>
</html>`;
}

function renderCodeArtifact(input: RenderCoreInput): string {
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const escapedNonce = escapeHtml(input.nonce);
  const theme = input.initialTheme ?? "light";
  const language = inferLanguageFromEntrypoint(input.entrypoint);
  const lines = input.content.split(/\r?\n/);
  const rowsHtml = lines
    .map((line, idx) => {
      const highlighted = highlightCodeLine(line, language);
      return `<tr><td class="line-num" data-line="${idx + 1}">${idx + 1}</td><td class="line-code">${highlighted || " "}</td></tr>`;
    })
    .join("\n");
  const serializedContent = serializeJsonForScript(input.content);

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(input.title)}</title>
  <style>${SHARED_THEME_CSS}
  body { display: flex; flex-direction: column; min-height: 100vh; }
  .code-header {
    position: sticky; top: 0; z-index: 10;
    display: flex; align-items: center; gap: 10px;
    padding: 8px 14px;
    background: var(--surface); border-bottom: 1px solid var(--border);
    font-size: 12px;
  }
  .code-meta { display: flex; align-items: center; gap: 8px; color: var(--text-muted); }
  .code-filename { font-weight: 600; color: var(--text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .lang-pill {
    padding: 1px 7px; border-radius: 999px;
    border: 1px solid var(--border); background: var(--surface-elevated);
    text-transform: uppercase; font-size: 10px; letter-spacing: 0.04em;
  }
  .spacer { flex: 1; }
  .btn {
    background: var(--surface-elevated); color: var(--text);
    border: 1px solid var(--border); border-radius: 6px;
    padding: 4px 10px; font-size: 12px; cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .btn[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
  .code-scroll { flex: 1; overflow-x: auto; background: var(--bg); }
  .code-table {
    width: 100%; border-collapse: collapse;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px; line-height: 1.55;
  }
  .line-num {
    width: 1%; min-width: 44px; padding: 0 12px 0 14px;
    text-align: right; color: var(--text-muted); user-select: none;
    vertical-align: top; border-right: 1px solid var(--border);
    background: var(--surface);
  }
  .line-code {
    padding: 0 16px; white-space: pre; tab-size: 2;
  }
  .code-scroll.soft-wrap .line-code {
    white-space: pre-wrap; word-break: break-word;
  }
  .tok-keyword { color: var(--tok-keyword); font-weight: 500; }
  .tok-string { color: var(--tok-string); }
  .tok-comment { color: var(--tok-comment); font-style: italic; }
  .tok-number { color: var(--tok-number); }
  .tok-type { color: var(--tok-type); }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <header class="code-header">
    <div class="code-meta">
      <span class="code-filename">${escapeHtml(input.entrypoint)}</span>
      <span class="lang-pill">${escapeHtml(language)}</span>
      <span>${lines.length} ${lines.length === 1 ? "line" : "lines"}</span>
    </div>
    <span class="spacer"></span>
    <button type="button" class="btn" id="toggle-wrap" aria-pressed="false">Soft wrap</button>
    <button type="button" class="btn" id="copy-code">Copy</button>
  </header>
  <div class="code-scroll" id="code-scroll">
    <table class="code-table" data-language="${escapeHtml(language)}">
      <tbody>
${rowsHtml}
      </tbody>
    </table>
  </div>
  <script nonce="${escapedNonce}">
  (function () {
    var rawCode = ${serializedContent};
    var scrollEl = document.getElementById("code-scroll");
    var wrapBtn = document.getElementById("toggle-wrap");
    var copyBtn = document.getElementById("copy-code");

    wrapBtn.addEventListener("click", function () {
      var wrapped = scrollEl.classList.toggle("soft-wrap");
      wrapBtn.setAttribute("aria-pressed", String(wrapped));
    });

    copyBtn.addEventListener("click", function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(rawCode).then(function () {
          copyBtn.textContent = "Copied";
          setTimeout(function () { copyBtn.textContent = "Copy"; }, 1500);
        }).catch(function () {});
      }
    });
  })();
  </script>
</body>
</html>`;
}

export function renderCoreArtifact(input: RenderCoreInput): RenderCoreOutput {
  switch (input.mimeType) {
    case "text/html":
      return { supported: true, html: renderHtmlArtifact(input) };
    case "image/svg+xml":
      return { supported: true, html: renderSvgArtifact(input) };
    case "text/vnd.mermaid":
      return { supported: true, html: renderMermaidArtifact(input) };
    case "text/markdown":
    case "text/mdx":
      return { supported: true, html: renderMarkdownArtifact(input) };
    case "text/code":
      return { supported: true, html: renderCodeArtifact(input) };
    case "application/vnd.arti.react":
    case "text/csv":
    case "application/json":
    case "application/vnd.arti.vega-lite":
    case "text/vnd.slides":
      return {
        supported: false,
        html: renderErrorDocument({
          title: input.title,
          message: `Renderer for "${input.mimeType}" is not enabled in the core preview runtime.`,
          nonce: input.nonce,
          targetOrigin: input.targetOrigin,
          allowedOrigins: input.allowedOrigins,
          artifactId: input.artifactId,
          versionNumber: input.versionNumber,
        }),
      };
  }
}
