export interface StdioMcpAppViewerOptions {
  readonly previewOrigin: string;
  readonly apiOrigin: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function normalizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return origin.replace(/\/+$/, "");
  }
}

/**
 * Generates a lightweight, self-contained SEP-1865 MCP Apps inline viewer HTML document
 * for the standalone `@arti/mcp-stdio` bridge. Zero external scripts or stylesheets.
 */
export function buildStdioMcpAppViewerHtml(options: StdioMcpAppViewerOptions): string {
  const previewOrigin = normalizeOrigin(options.previewOrigin);
  const apiOrigin = normalizeOrigin(options.apiOrigin);
  const configJson = serializeForInlineScript({ previewOrigin, apiOrigin });

  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Arti Inline Viewer</title>
<style>
:root {
  --bg: #ffffff;
  --surface: #f8fafc;
  --border: #e2e8f0;
  --text: #0f172a;
  --muted: #64748b;
  --accent: #2563eb;
  --danger-bg: #fef2f2;
  --danger-border: #fecaca;
  --danger-text: #991b1b;
}
html[data-theme="dark"] {
  --bg: #0f172a;
  --surface: #1e293b;
  --border: #334155;
  --text: #f8fafc;
  --muted: #94a3b8;
  --accent: #60a5fa;
  --danger-bg: #450a0a;
  --danger-border: #991b1b;
  --danger-text: #fecaca;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
}
.shell {
  display: flex;
  flex-direction: column;
  min-height: 240px;
  max-height: 800px;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}
.title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.title {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.badge {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--muted);
}
.actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
button {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.stage {
  position: relative;
  flex: 1;
  min-height: 200px;
  background: var(--bg);
}
iframe#preview-frame {
  width: 100%;
  height: 480px;
  border: 0;
  display: block;
}
.code-pane {
  display: none;
  margin: 0;
  padding: 12px;
  overflow: auto;
  max-height: 480px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  background: var(--surface);
}
.banner {
  display: none;
  margin: 12px;
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger-text);
}
.status {
  padding: 16px;
  color: var(--muted);
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
</style>
</head>
<body>
<div class="shell" id="app" data-preview-origin="${escapeHtml(previewOrigin)}">
  <header class="toolbar">
    <div class="title-group">
      <span class="title" id="artifact-title">Arti Artifact</span>
      <span class="badge" id="version-badge">v1</span>
    </div>
    <div class="actions">
      <button type="button" id="btn-toggle-view" aria-pressed="false">Code</button>
      <button type="button" id="btn-copy-link">Copy Link</button>
      <button type="button" id="btn-open-workbench">Open Fullscreen</button>
    </div>
  </header>
  <main class="stage">
    <div class="status" id="status-message">Waiting for artifact result...</div>
    <div class="banner" id="error-banner" role="alert"></div>
    <iframe id="preview-frame" title="Arti Artifact Preview" sandbox="allow-scripts" hidden></iframe>
    <pre class="code-pane" id="code-pane"></pre>
  </main>
</div>
<script>
(() => {
  const CONFIG = ${configJson};
  const PREVIEW_ORIGIN = CONFIG.previewOrigin;
  const state = {
    previewUrl: null,
    workbenchUrl: null,
    showingCode: false,
    nextRpcId: 1,
    resizeTimer: null
  };

  const titleEl = document.getElementById("artifact-title");
  const badgeEl = document.getElementById("version-badge");
  const statusEl = document.getElementById("status-message");
  const errorEl = document.getElementById("error-banner");
  const frameEl = document.getElementById("preview-frame");
  const codeEl = document.getElementById("code-pane");
  const toggleBtn = document.getElementById("btn-toggle-view");
  const copyBtn = document.getElementById("btn-copy-link");
  const openBtn = document.getElementById("btn-open-workbench");

  function postToHost(message) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, "*");
    }
  }

  function sendNotification(method, params) {
    postToHost({ jsonrpc: "2.0", method, params });
  }

  function sendRequest(method, params) {
    const id = state.nextRpcId++;
    postToHost({ jsonrpc: "2.0", id, method, params });
    return id;
  }

  function isAllowedPreviewUrl(rawUrl) {
    if (typeof rawUrl !== "string" || rawUrl.length === 0) return false;
    try {
      const parsed = new URL(rawUrl);
      return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.origin === PREVIEW_ORIGIN;
    } catch {
      return false;
    }
  }

  function scheduleSizeReport() {
    if (state.resizeTimer !== null) clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(() => {
      const measured = Math.ceil(document.documentElement.scrollHeight || 320);
      const height = Math.max(240, Math.min(800, measured));
      sendNotification("ui/size-changed", { height });
    }, 60);
  }

  function showError(message) {
    statusEl.hidden = true;
    frameEl.hidden = true;
    frameEl.removeAttribute("src");
    errorEl.textContent = message;
    errorEl.style.display = "block";
    scheduleSizeReport();
  }

  function applyTheme(theme) {
    if (theme === "dark" || theme === "light") {
      document.documentElement.setAttribute("data-theme", theme);
    }
  }

  function handleToolResult(params) {
    const sc = params && typeof params === "object" ? params.structuredContent : null;
    if (params && params.isError) {
      const msg =
        (sc && sc.error && sc.error.message) ||
        (Array.isArray(params.content) && params.content[0] && params.content[0].text) ||
        "Artifact tool returned an error.";
      showError(String(msg));
      return;
    }

    if (!sc || typeof sc !== "object") {
      showError("Tool result did not include structuredContent.");
      return;
    }

    const title = (sc.artifact && sc.artifact.title) || sc.title || "Arti Artifact";
    const versionNumber =
      (sc.version && sc.version.versionNumber) || sc.versionNumber || 1;
    titleEl.textContent = String(title);
    badgeEl.textContent = "v" + String(versionNumber);
    state.workbenchUrl = typeof sc.workbenchUrl === "string" ? sc.workbenchUrl : null;
    codeEl.textContent = JSON.stringify(sc, null, 2);

    const previewUrl = typeof sc.previewUrl === "string" ? sc.previewUrl : "";
    if (!isAllowedPreviewUrl(previewUrl)) {
      showError(
        "Security error: previewUrl origin mismatch. Expected " +
          PREVIEW_ORIGIN +
          "."
      );
      return;
    }

    state.previewUrl = previewUrl;
    errorEl.style.display = "none";
    statusEl.hidden = true;
    frameEl.src = previewUrl;
    frameEl.hidden = state.showingCode;
    scheduleSizeReport();
  }

  toggleBtn.addEventListener("click", () => {
    state.showingCode = !state.showingCode;
    toggleBtn.setAttribute("aria-pressed", String(state.showingCode));
    toggleBtn.textContent = state.showingCode ? "Preview" : "Code";
    codeEl.style.display = state.showingCode ? "block" : "none";
    frameEl.hidden = state.showingCode || !state.previewUrl;
    scheduleSizeReport();
  });

  copyBtn.addEventListener("click", () => {
    const url = state.workbenchUrl || state.previewUrl;
    if (url && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
  });

  openBtn.addEventListener("click", () => {
    const url = state.workbenchUrl || state.previewUrl;
    if (url) {
      sendRequest("ui/open-link", { url });
    }
  });

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;

    if (data.result && data.result.hostContext && data.result.hostContext.theme) {
      applyTheme(data.result.hostContext.theme);
    }

    if (data.method === "ui/notifications/tool-input") {
      errorEl.style.display = "none";
      statusEl.hidden = false;
      statusEl.textContent = "Compiling artifact...";
      scheduleSizeReport();
      return;
    }

    if (data.method === "ui/notifications/tool-result") {
      handleToolResult(data.params);
      return;
    }

    if (data.method === "ui/notifications/host-context-changed" && data.params && data.params.theme) {
      applyTheme(data.params.theme);
    }
  });

  sendRequest("ui/initialize", {
    appInfo: { name: "arti-viewer", version: "0.0.1" },
    appCapabilities: {}
  });
  scheduleSizeReport();
})();
</script>
</body>
</html>`;
}
