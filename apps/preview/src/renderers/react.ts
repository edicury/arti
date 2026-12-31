import { createHash } from "node:crypto";
import {
  type CompileInput,
  type CompileResult,
  type CompilerDiagnostic,
  compileArtifact,
  SHADCN_THEME_CSS,
} from "@arti/compiler";
import { buildAssetBaseTags, hasAssets } from "./asset-base.js";
import { buildBridgeScript } from "./bridge-script.js";
import { escapeHtml } from "./sanitize.js";

type CompileArtifactOptions = Parameters<typeof compileArtifact>[1];
type CompileCacheOption = NonNullable<CompileArtifactOptions>["cache"];

export interface RenderReactInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly mimeType: "application/vnd.arti.react" | "text/mdx";
  readonly entrypoint: string;
  readonly content: string;
  readonly files?: Record<string, string> | undefined;
  readonly treeHash?: string | undefined;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly assetBaseUrl?: string | undefined;
  readonly assetPaths?: readonly string[] | undefined;
  readonly initialTheme?: "light" | "dark" | undefined;
  readonly cdnBaseUrl?: string | undefined;
  readonly cache?: CompileCacheOption | undefined;
}

export interface RenderReactOutput {
  readonly html: string;
  readonly compileOk: boolean;
  readonly hasAssetBase: boolean;
  readonly result: CompileResult;
}

const TAILWIND_BROWSER_RUNTIME_URL = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4";

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

function computeFallbackTreeHash(files: Record<string, string>, entrypoint: string): string {
  const hash = createHash("sha256");
  hash.update(entrypoint);
  hash.update("\0");
  const sortedPaths = Object.keys(files).sort();
  for (const filePath of sortedPaths) {
    hash.update(filePath);
    hash.update("\0");
    hash.update(files[filePath] ?? "");
    hash.update("\0");
  }
  return hash.digest("hex");
}

function buildThemeSyncScript(): string {
  return `(function () {
  "use strict";
  function syncTheme(theme) {
    var isDark = theme === "dark";
    var root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-theme", isDark ? "dark" : "light");
    root.classList.toggle("dark", isDark);
  }
  var initial = document.documentElement ? document.documentElement.getAttribute("data-theme") : null;
  if (initial === "dark" || initial === "light") {
    syncTheme(initial);
  }
  window.addEventListener("arti:theme-change", function (event) {
    var detail = event && event.detail ? event.detail : null;
    if (detail && (detail.theme === "dark" || detail.theme === "light")) {
      syncTheme(detail.theme);
    }
  });
})();`;
}

const RUNTIME_ERROR_STYLES = `
@layer base {
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background-color: var(--background, #ffffff);
    color: var(--foreground, #0f172a);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  #root {
    min-height: 100vh;
  }
}
.arti-runtime-error {
  max-width: 760px;
  margin: 24px auto;
  padding: 20px 24px;
  border-radius: 12px;
  border: 1px solid rgba(239, 68, 68, 0.35);
  background: rgba(239, 68, 68, 0.06);
  color: inherit;
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
}
.arti-runtime-error-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 9999px;
  background: rgba(239, 68, 68, 0.16);
  color: #dc2626;
  margin-bottom: 10px;
}
.dark .arti-runtime-error-badge {
  color: #fca5a5;
}
.arti-runtime-error-title {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
}
.arti-runtime-error-message {
  margin: 0 0 12px;
  padding: 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.06);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.dark .arti-runtime-error-message {
  background: rgba(255, 255, 255, 0.06);
}
.arti-runtime-error-stack {
  margin: 0;
  padding: 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.04);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  overflow-x: auto;
  white-space: pre-wrap;
  opacity: 0.85;
}
.dark .arti-runtime-error-stack {
  background: rgba(255, 255, 255, 0.04);
}
`;

const DIAGNOSTIC_OVERLAY_STYLES = `
:root {
  color-scheme: light dark;
}
html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: #f8fafc;
  color: #0f172a;
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
html.dark, html[data-theme="dark"], html.dark body, html[data-theme="dark"] body {
  background: #0b1120;
  color: #e2e8f0;
}
.arti-diagnostic-overlay {
  max-width: 860px;
  margin: 32px auto;
  padding: 24px;
}
.arti-diagnostic-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 16px;
  margin-bottom: 20px;
  border-bottom: 1px solid rgba(239, 68, 68, 0.3);
}
.arti-diagnostic-badge {
  display: inline-block;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 4px 10px;
  border-radius: 9999px;
  background: rgba(239, 68, 68, 0.14);
  color: #dc2626;
}
html.dark .arti-diagnostic-badge, html[data-theme="dark"] .arti-diagnostic-badge {
  color: #fca5a5;
}
.arti-diagnostic-title {
  margin: 6px 0 0;
  font-size: 18px;
  font-weight: 600;
}
.arti-diagnostic-card {
  margin-bottom: 16px;
  padding: 16px 18px;
  border-radius: 10px;
  border: 1px solid rgba(239, 68, 68, 0.35);
  background: rgba(239, 68, 68, 0.05);
}
.arti-diagnostic-location {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  color: #b91c1c;
  margin-bottom: 8px;
}
html.dark .arti-diagnostic-location, html[data-theme="dark"] .arti-diagnostic-location {
  color: #fca5a5;
}
.arti-diagnostic-message {
  font-size: 14px;
  line-height: 1.5;
  margin: 0 0 12px;
  white-space: pre-wrap;
  word-break: break-word;
}
.arti-diagnostic-snippet {
  margin: 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: #0f172a;
  color: #f8fafc;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  overflow-x: auto;
  white-space: pre;
}
`;

function renderDiagnosticOverlayHtml(
  input: RenderReactInput,
  diagnostics: readonly CompilerDiagnostic[],
): string {
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const htmlClassAttr = theme === "dark" ? ' class="dark"' : "";
  const escapedNonce = escapeHtml(input.nonce);
  const escapedTitle = escapeHtml(input.title || "Compilation Error");

  const bridgeScript = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });

  const normalizedDiagnostics: readonly CompilerDiagnostic[] =
    diagnostics.length > 0
      ? diagnostics
      : [
          {
            file: input.entrypoint,
            line: 1,
            column: 1,
            message: "Unknown compilation error",
          },
        ];

  const cardsHtml = normalizedDiagnostics
    .map((diag) => {
      const location = `${diag.file}:${diag.line}:${diag.column}`;
      const snippetHtml =
        diag.snippet !== undefined && diag.snippet.trim().length > 0
          ? `<pre class="arti-diagnostic-snippet"><code>${escapeHtml(diag.snippet)}</code></pre>`
          : "";
      return [
        '<section class="arti-diagnostic-card" role="alert">',
        `  <div class="arti-diagnostic-location">${escapeHtml(location)}</div>`,
        `  <p class="arti-diagnostic-message">${escapeHtml(diag.message)}</p>`,
        snippetHtml ? `  ${snippetHtml}` : "",
        "</section>",
      ]
        .filter((line) => line.length > 0)
        .join("\n");
    })
    .join("\n");

  const serializedDiagnostics = serializeForInlineScript(normalizedDiagnostics);
  const emitCompileErrorsScript = `(function () {
  "use strict";
  var diagnostics = ${serializedDiagnostics};
  if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
    for (var i = 0; i < diagnostics.length; i++) {
      var d = diagnostics[i];
      window.__artiBridge.emitError(d.message, {
        source: d.file,
        line: d.line,
        column: d.column,
        stack: d.snippet || undefined
      });
    }
  }
})();`;

  const errorCountLabel =
    normalizedDiagnostics.length === 1
      ? "1 compilation error"
      : `${normalizedDiagnostics.length} compilation errors`;

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}"${htmlClassAttr}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapedTitle} — Compilation Error</title>
  <style>${DIAGNOSTIC_OVERLAY_STYLES}</style>
  <script nonce="${escapedNonce}">${bridgeScript}</script>
  <script nonce="${escapedNonce}">${buildThemeSyncScript()}</script>
</head>
<body>
  <main class="arti-diagnostic-overlay" data-arti-diagnostic-overlay="true">
    <header class="arti-diagnostic-header">
      <div>
        <span class="arti-diagnostic-badge">Compile Error</span>
        <h1 class="arti-diagnostic-title">${escapeHtml(errorCountLabel)}</h1>
      </div>
    </header>
    ${cardsHtml}
  </main>
  <script nonce="${escapedNonce}">${emitCompileErrorsScript}</script>
</body>
</html>`;
}

function buildReactMountModuleScript(compiledJs: string): string {
  const serializedJs = serializeForInlineScript(compiledJs);

  return `import React from "react";
import { createRoot } from "react-dom/client";

function emitRuntimeError(error, componentStack) {
  var message = error instanceof Error ? error.message : String(error || "Runtime error");
  var stackParts = [];
  if (error instanceof Error && error.stack) {
    stackParts.push(error.stack);
  }
  if (componentStack) {
    stackParts.push(componentStack);
  }
  if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
    window.__artiBridge.emitError(message, {
      stack: stackParts.length > 0 ? stackParts.join("\\n") : undefined
    });
  }
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, componentStack: "" };
  }

  static getDerivedStateFromError(error) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error, info) {
    var componentStack = info && typeof info.componentStack === "string" ? info.componentStack : "";
    this.setState({ componentStack: componentStack });
    emitRuntimeError(error, componentStack);
  }

  render() {
    if (this.state.error) {
      return React.createElement(
        "div",
        { className: "arti-runtime-error", role: "alert" },
        React.createElement("div", { className: "arti-runtime-error-badge" }, "Runtime Error"),
        React.createElement("h2", { className: "arti-runtime-error-title" }, "Component failed to render"),
        React.createElement("pre", { className: "arti-runtime-error-message" }, this.state.error.message),
        this.state.error.stack
          ? React.createElement("pre", { className: "arti-runtime-error-stack" }, this.state.error.stack)
          : null
      );
    }
    return this.props.children;
  }
}

function isRenderableComponent(candidate) {
  return (
    typeof candidate === "function" ||
    (candidate !== null && typeof candidate === "object" && "$$typeof" in candidate)
  );
}

async function mountArtifact() {
  var rootEl = document.getElementById("root");
  if (!rootEl) {
    return;
  }
  var root = createRoot(rootEl);
  var compiledSource = ${serializedJs};
  var blob = new Blob([compiledSource], { type: "text/javascript" });
  var moduleUrl = URL.createObjectURL(blob);
  try {
    var mod = await import(moduleUrl);
    var ResolvedComponent = mod.default || mod.App || mod.Component || null;
    if (!isRenderableComponent(ResolvedComponent)) {
      throw new Error("Artifact module must export a React component as default, App, or Component.");
    }
    root.render(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement(ResolvedComponent, null)
      )
    );
  } catch (err) {
    emitRuntimeError(err, "");
    var errorObj = err instanceof Error ? err : new Error(String(err));
    root.render(
      React.createElement(
        "div",
        { className: "arti-runtime-error", role: "alert" },
        React.createElement("div", { className: "arti-runtime-error-badge" }, "Runtime Error"),
        React.createElement("h2", { className: "arti-runtime-error-title" }, "Failed to mount artifact"),
        React.createElement("pre", { className: "arti-runtime-error-message" }, errorObj.message),
        errorObj.stack
          ? React.createElement("pre", { className: "arti-runtime-error-stack" }, errorObj.stack)
          : null
      )
    );
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

void mountArtifact();`;
}

function renderSuccessHtml(
  input: RenderReactInput,
  result: Extract<CompileResult, { readonly ok: true }>,
): string {
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const htmlClassAttr = theme === "dark" ? ' class="dark"' : "";
  const escapedNonce = escapeHtml(input.nonce);
  const escapedTitle = escapeHtml(input.title || "Arti Preview");

  const bridgeScript = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
    stripAssetBaseOnExport: hasAssets(input),
  });

  const importMapJson = serializeForInlineScript({ imports: result.importMap });
  const artifactCssBlock =
    result.css.trim().length > 0
      ? `\n  <style data-arti-artifact-css>${escapeStyleContent(result.css)}</style>`
      : "";
  const mountScript = buildReactMountModuleScript(result.js);

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}"${htmlClassAttr}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapedTitle}</title>${buildAssetBaseTags(input)}
  <style data-arti-theme-css>${escapeStyleContent(SHADCN_THEME_CSS)}</style>
  <style data-arti-runtime-css>${RUNTIME_ERROR_STYLES}</style>${artifactCssBlock}
  <script nonce="${escapedNonce}" src="${TAILWIND_BROWSER_RUNTIME_URL}"></script>
  <script type="importmap" nonce="${escapedNonce}">${importMapJson}</script>
  <script nonce="${escapedNonce}">${bridgeScript}</script>
  <script nonce="${escapedNonce}">${buildThemeSyncScript()}</script>
</head>
<body>
  <div id="root"></div>
  <script type="module" nonce="${escapedNonce}">${mountScript}</script>
</body>
</html>`;
}

export async function renderReactArtifact(input: RenderReactInput): Promise<RenderReactOutput> {
  const files: Record<string, string> =
    input.files !== undefined && Object.keys(input.files).length > 0
      ? {
          ...input.files,
          [input.entrypoint]: input.files[input.entrypoint] ?? input.content,
        }
      : {
          [input.entrypoint]: input.content,
        };

  const treeHash =
    input.treeHash !== undefined && input.treeHash.length > 0
      ? input.treeHash
      : computeFallbackTreeHash(files, input.entrypoint);

  const compileInput: CompileInput = {
    files,
    entrypoint: input.entrypoint,
    mimeType: input.mimeType,
    treeHash,
    assetPaths: input.assetPaths,
    ...(input.cdnBaseUrl !== undefined ? { cdnBaseUrl: input.cdnBaseUrl } : {}),
  };

  const compileOptions: CompileArtifactOptions =
    input.cache !== undefined ? { cache: input.cache } : undefined;

  const result = await compileArtifact(compileInput, compileOptions);

  if (!result.ok) {
    return {
      html: renderDiagnosticOverlayHtml(input, result.diagnostics),
      compileOk: false,
      hasAssetBase: false,
      result,
    };
  }

  return {
    html: renderSuccessHtml(input, result),
    compileOk: true,
    hasAssetBase: hasAssets(input),
    result,
  };
}
