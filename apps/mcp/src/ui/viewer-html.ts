import { buildMcpAppResourceMeta } from "@arti/shared";

export interface McpAppViewerHtmlOptions {
  readonly previewOrigin: string;
  readonly apiOrigin: string;
}

function serializeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

const VIEWER_CSS = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --bg-subtle: #f6f8fa;
  --bg-elevated: #ffffff;
  --border: #d8dee4;
  --text: #1f2328;
  --text-muted: #656d76;
  --accent: #0969da;
  --accent-fg: #ffffff;
  --danger-bg: #ffebe9;
  --danger-border: #ff8182;
  --danger-text: #82071e;
  --badge-bg: #eef1f4;
  --badge-text: #24292f;
  --skeleton-a: #eaeef2;
  --skeleton-b: #f6f8fa;
  --radius: 8px;
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0d1117;
  --bg-subtle: #161b22;
  --bg-elevated: #1c2128;
  --border: #30363d;
  --text: #e6edf3;
  --text-muted: #8b949e;
  --accent: #2f81f7;
  --accent-fg: #ffffff;
  --danger-bg: #3b1219;
  --danger-border: #f85149;
  --danger-text: #ffb4b1;
  --badge-bg: #21262d;
  --badge-text: #c9d1d9;
  --skeleton-a: #21262d;
  --skeleton-b: #30363d;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --bg: #0d1117;
    --bg-subtle: #161b22;
    --bg-elevated: #1c2128;
    --border: #30363d;
    --text: #e6edf3;
    --text-muted: #8b949e;
    --accent: #2f81f7;
    --accent-fg: #ffffff;
    --danger-bg: #3b1219;
    --danger-border: #f85149;
    --danger-text: #ffb4b1;
    --badge-bg: #21262d;
    --badge-text: #c9d1d9;
    --skeleton-a: #21262d;
    --skeleton-b: #30363d;
  }
}

* {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

#app {
  display: flex;
  flex-direction: column;
  min-height: 240px;
  max-height: 800px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--bg);
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.toolbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}

.title {
  font-weight: 600;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 0;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--badge-bg);
  color: var(--badge-text);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg);
}

.btn {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg-elevated);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 9px;
  border-radius: 6px;
  cursor: pointer;
  line-height: 1.3;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.segmented .btn {
  border: 0;
  border-radius: 0;
  background: transparent;
}

.segmented .btn[aria-pressed="true"] {
  background: var(--accent);
  color: var(--accent-fg);
}

.btn:hover:not(:disabled) {
  background: var(--bg-subtle);
}

.segmented .btn[aria-pressed="true"]:hover:not(:disabled) {
  background: var(--accent);
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn:focus-visible,
.file-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.banner {
  padding: 10px 12px;
  border-bottom: 1px solid var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger-text);
  font-size: 12px;
}

.banner-title {
  font-weight: 600;
  margin: 0 0 4px 0;
}

.diag-list {
  margin: 6px 0 0 0;
  padding-left: 18px;
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.diag-list li {
  margin: 2px 0;
}

.stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 196px;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

.preview-pane {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 360px;
}

.preview-frame {
  width: 100%;
  height: 460px;
  border: 0;
  background: #ffffff;
  display: block;
}

.skeleton {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-label {
  font-size: 12px;
  color: var(--text-muted);
}

.skeleton-bar {
  height: 14px;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--skeleton-a) 25%, var(--skeleton-b) 50%, var(--skeleton-a) 75%);
  background-size: 200% 100%;
  animation: shimmer 1.4s infinite linear;
}

.skeleton-bar.tall {
  height: 160px;
}

.skeleton-bar.short {
  width: 45%;
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.empty-state {
  padding: 28px 16px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.code-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 240px;
  max-height: 680px;
}

.file-tabs {
  display: flex;
  gap: 4px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  overflow-x: auto;
}

.file-tab {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  padding: 3px 8px;
  border-radius: 5px;
  cursor: pointer;
  white-space: nowrap;
}

.file-tab[aria-selected="true"] {
  background: var(--bg);
  color: var(--text);
  border-color: var(--border);
}

.code-pre {
  margin: 0;
  padding: 12px;
  overflow: auto;
  flex: 1 1 auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  background: var(--bg);
  color: var(--text);
  tab-size: 2;
}

.hidden {
  display: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .btn {
    transition: none;
  }
  .skeleton-bar {
    animation: none;
    background: var(--skeleton-a);
  }
}`;

function buildViewerScript(configJson: string): string {
  return `(function () {
  "use strict";

  var CONFIG = ${configJson};
  var MIN_HEIGHT = 240;
  var MAX_HEIGHT = 800;
  var RESIZE_DEBOUNCE_MS = 80;

  var state = {
    mode: "preview",
    loading: false,
    artifactId: null,
    versionId: null,
    versionNumber: null,
    title: "Artifact",
    mimeType: null,
    previewUrl: null,
    workbenchUrl: null,
    embedUrl: null,
    shareUrl: null,
    files: null,
    selectedFile: null,
    diagnostics: [],
    isError: false,
    errorText: null,
    securityError: null
  };

  var elApp = document.getElementById("app");
  var elTitle = document.getElementById("artifact-title");
  var elVersion = document.getElementById("version-badge");
  var elBtnPreview = document.getElementById("btn-preview");
  var elBtnCode = document.getElementById("btn-code");
  var elBtnCopy = document.getElementById("btn-copy");
  var elBtnFullscreen = document.getElementById("btn-fullscreen");
  var elBtnRefresh = document.getElementById("btn-refresh");
  var elSecurityBanner = document.getElementById("security-banner");
  var elSecurityText = document.getElementById("security-text");
  var elDiagBanner = document.getElementById("diagnostics-banner");
  var elDiagTitle = document.getElementById("diagnostics-title");
  var elDiagList = document.getElementById("diagnostics-list");
  var elSkeleton = document.getElementById("loading-skeleton");
  var elSkeletonLabel = document.getElementById("skeleton-label");
  var elEmptyState = document.getElementById("empty-state");
  var elPreviewPane = document.getElementById("preview-pane");
  var elCodePane = document.getElementById("code-pane");
  var elFileTabs = document.getElementById("file-tabs");
  var elCodeContent = document.getElementById("code-content");

  var nextRequestId = 1;
  var pendingRequests = {};
  var mountedIframe = null;
  var mountedPreviewUrl = null;
  var resizeTimer = null;
  var lastReportedWidth = 0;
  var lastReportedHeight = 0;

  function postToHost(message) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(message, "*");
    }
  }

  function sendNotification(method, params) {
    postToHost({
      jsonrpc: "2.0",
      method: method,
      params: params || {}
    });
  }

  function sendRequest(method, params, onResult, onError) {
    var id = nextRequestId++;
    if (onResult || onError) {
      pendingRequests[id] = { onResult: onResult, onError: onError };
    }
    postToHost({
      jsonrpc: "2.0",
      id: id,
      method: method,
      params: params || {}
    });
    return id;
  }

  function applyTheme(theme) {
    if (theme === "light" || theme === "dark") {
      document.documentElement.setAttribute("data-theme", theme);
    }
  }

  function isValidPreviewOriginUrl(candidate, allowedOrigin) {
    if (typeof candidate !== "string" || !candidate || typeof allowedOrigin !== "string" || !allowedOrigin) {
      return false;
    }
    if (allowedOrigin.indexOf("*") !== -1) {
      return false;
    }
    try {
      var target = new URL(candidate);
      var allowed = new URL(allowedOrigin);
      if (target.protocol !== "http:" && target.protocol !== "https:") {
        return false;
      }
      if (allowed.protocol !== "http:" && allowed.protocol !== "https:") {
        return false;
      }
      if (target.username || target.password || allowed.username || allowed.password) {
        return false;
      }
      if (!target.origin || target.origin === "null" || !allowed.origin || allowed.origin === "null") {
        return false;
      }
      return target.origin === allowed.origin;
    } catch (_err) {
      return false;
    }
  }

  function unmountPreviewIframe() {
    if (mountedIframe && mountedIframe.parentNode) {
      mountedIframe.parentNode.removeChild(mountedIframe);
    }
    mountedIframe = null;
    mountedPreviewUrl = null;
  }

  function mountPreviewIframe(url, title) {
    if (mountedIframe && mountedPreviewUrl === url) {
      mountedIframe.title = title || "Artifact preview";
      return;
    }
    unmountPreviewIframe();
    var iframe = document.createElement("iframe");
    iframe.className = "preview-frame";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = title || "Artifact preview";
    iframe.src = url;
    elPreviewPane.appendChild(iframe);
    mountedIframe = iframe;
    mountedPreviewUrl = url;
  }

  function getPrimaryUrl() {
    return state.workbenchUrl || state.shareUrl || (state.securityError ? null : state.previewUrl);
  }

  function renderCodeView() {
    elFileTabs.textContent = "";
    var files = state.files;
    if (!files || typeof files !== "object") {
      elCodeContent.textContent = "Source files were not included in this tool response. Click Refresh to fetch files.";
      return;
    }
    var fileNames = Object.keys(files);
    if (fileNames.length === 0) {
      elCodeContent.textContent = "No source files available.";
      return;
    }
    if (!state.selectedFile || !Object.prototype.hasOwnProperty.call(files, state.selectedFile)) {
      state.selectedFile = fileNames[0];
    }
    for (var i = 0; i < fileNames.length; i++) {
      (function (fileName) {
        var tab = document.createElement("button");
        tab.type = "button";
        tab.className = "file-tab";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", fileName === state.selectedFile ? "true" : "false");
        tab.textContent = fileName;
        tab.addEventListener("click", function () {
          state.selectedFile = fileName;
          renderCodeView();
        });
        elFileTabs.appendChild(tab);
      })(fileNames[i]);
    }
    elCodeContent.textContent = String(files[state.selectedFile] || "");
  }

  function render() {
    elTitle.textContent = state.title || state.artifactId || "Artifact";

    if (typeof state.versionNumber === "number") {
      elVersion.textContent = "v" + String(state.versionNumber);
      elVersion.classList.remove("hidden");
    } else if (state.versionId) {
      elVersion.textContent = String(state.versionId).slice(0, 10);
      elVersion.classList.remove("hidden");
    } else {
      elVersion.classList.add("hidden");
    }

    var primaryUrl = getPrimaryUrl();
    elBtnCopy.disabled = !primaryUrl;
    elBtnFullscreen.disabled = !primaryUrl;
    elBtnRefresh.disabled = !state.artifactId;

    elBtnPreview.setAttribute("aria-pressed", state.mode === "preview" ? "true" : "false");
    elBtnCode.setAttribute("aria-pressed", state.mode === "code" ? "true" : "false");

    if (state.securityError) {
      elSecurityText.textContent = state.securityError;
      elSecurityBanner.classList.remove("hidden");
    } else {
      elSecurityBanner.classList.add("hidden");
    }

    var hasDiagnostics = Array.isArray(state.diagnostics) && state.diagnostics.length > 0;
    if (state.isError || hasDiagnostics) {
      elDiagList.textContent = "";
      elDiagTitle.textContent = hasDiagnostics
        ? "Compilation diagnostics (" + String(state.diagnostics.length) + ")"
        : "Artifact tool error";
      if (hasDiagnostics) {
        for (var i = 0; i < state.diagnostics.length; i++) {
          var d = state.diagnostics[i];
          var li = document.createElement("li");
          var loc = (d.file || "artifact") + ":" + String(d.line || 0) + ":" + String(d.column || 0);
          li.textContent = loc + " — " + (d.message || "Error");
          elDiagList.appendChild(li);
        }
      } else if (state.errorText) {
        var errLi = document.createElement("li");
        errLi.textContent = state.errorText;
        elDiagList.appendChild(errLi);
      }
      elDiagBanner.classList.remove("hidden");
    } else {
      elDiagBanner.classList.add("hidden");
    }

    if (state.loading) {
      elSkeleton.classList.remove("hidden");
      elPreviewPane.classList.add("hidden");
      elCodePane.classList.add("hidden");
      elEmptyState.classList.add("hidden");
      scheduleSizeUpdate();
      return;
    }

    elSkeleton.classList.add("hidden");

    if (state.mode === "code") {
      elPreviewPane.classList.add("hidden");
      elEmptyState.classList.add("hidden");
      elCodePane.classList.remove("hidden");
      renderCodeView();
      scheduleSizeUpdate();
      return;
    }

    elCodePane.classList.add("hidden");

    if (state.securityError) {
      unmountPreviewIframe();
      elPreviewPane.classList.add("hidden");
      elEmptyState.classList.add("hidden");
      scheduleSizeUpdate();
      return;
    }

    if (state.previewUrl) {
      mountPreviewIframe(state.previewUrl, state.title);
      elPreviewPane.classList.remove("hidden");
      elEmptyState.classList.add("hidden");
    } else {
      unmountPreviewIframe();
      elPreviewPane.classList.add("hidden");
      if (!state.isError && !hasDiagnostics) {
        elEmptyState.classList.remove("hidden");
      } else {
        elEmptyState.classList.add("hidden");
      }
    }

    scheduleSizeUpdate();
  }

  function handleToolInput(params) {
    var args = params && typeof params.arguments === "object" && params.arguments ? params.arguments : {};
    if (typeof args.title === "string" && args.title.trim()) {
      state.title = args.title.trim();
    }
    state.loading = true;
    state.securityError = null;
    state.isError = false;
    state.errorText = null;
    state.diagnostics = [];
    elSkeletonLabel.textContent = "Compiling artifact preview...";
    render();
  }

  function extractTextError(result) {
    if (!result || !Array.isArray(result.content)) {
      return null;
    }
    for (var i = 0; i < result.content.length; i++) {
      var item = result.content[i];
      if (item && item.type === "text" && typeof item.text === "string" && item.text.trim()) {
        return item.text.trim();
      }
    }
    return null;
  }

  function handleToolResult(result) {
    state.loading = false;
    state.securityError = null;
    state.isError = Boolean(result && result.isError);
    state.errorText = state.isError ? extractTextError(result) : null;

    var sc = result && typeof result.structuredContent === "object" && result.structuredContent
      ? result.structuredContent
      : null;

    if (sc) {
      if (typeof sc.artifactId === "string") state.artifactId = sc.artifactId;
      if (typeof sc.versionId === "string") state.versionId = sc.versionId;
      if (typeof sc.versionNumber === "number") state.versionNumber = sc.versionNumber;
      if (typeof sc.title === "string" && sc.title.trim()) state.title = sc.title.trim();
      if (typeof sc.mimeType === "string") state.mimeType = sc.mimeType;
      if (typeof sc.workbenchUrl === "string") state.workbenchUrl = sc.workbenchUrl;
      if (typeof sc.embedUrl === "string") state.embedUrl = sc.embedUrl;
      if (typeof sc.shareUrl === "string") state.shareUrl = sc.shareUrl;
      if (sc.files && typeof sc.files === "object") {
        state.files = sc.files;
      }
      state.diagnostics = Array.isArray(sc.diagnostics) ? sc.diagnostics : [];

      if (typeof sc.previewUrl === "string" && sc.previewUrl.length > 0) {
        if (isValidPreviewOriginUrl(sc.previewUrl, CONFIG.previewOrigin)) {
          state.previewUrl = sc.previewUrl;
        } else {
          state.previewUrl = null;
          unmountPreviewIframe();
          state.securityError =
            "Security error: refused to load preview URL because its origin does not match allowed preview origin (" +
            CONFIG.previewOrigin +
            ").";
        }
      } else {
        state.previewUrl = null;
      }
    } else {
      state.diagnostics = [];
      state.previewUrl = null;
    }

    render();
  }

  function reportSizeNow() {
    var rect = elApp.getBoundingClientRect();
    var rawHeight = Math.max(rect.height || 0, elApp.scrollHeight || 0);
    var clampedHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(rawHeight)));
    var width = Math.max(1, Math.round(rect.width || window.innerWidth || 0));

    if (width === lastReportedWidth && clampedHeight === lastReportedHeight) {
      return;
    }
    lastReportedWidth = width;
    lastReportedHeight = clampedHeight;

    sendNotification("ui/size-changed", {
      width: width,
      height: clampedHeight
    });
  }

  function scheduleSizeUpdate() {
    if (resizeTimer !== null) {
      clearTimeout(resizeTimer);
    }
    resizeTimer = setTimeout(function () {
      resizeTimer = null;
      reportSizeNow();
    }, RESIZE_DEBOUNCE_MS);
  }

  elBtnPreview.addEventListener("click", function () {
    state.mode = "preview";
    render();
  });

  elBtnCode.addEventListener("click", function () {
    state.mode = "code";
    render();
  });

  elBtnCopy.addEventListener("click", function () {
    var url = getPrimaryUrl();
    if (!url) return;
    function markCopied() {
      elBtnCopy.textContent = "Copied";
      setTimeout(function () {
        elBtnCopy.textContent = "Copy Link";
      }, 1500);
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(url).then(markCopied, function () {
        markCopied();
      });
    } else {
      var ta = document.createElement("textarea");
      ta.value = url;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch (_err) {
        // Ignore clipboard fallback errors in locked sandboxes
      }
      document.body.removeChild(ta);
      markCopied();
    }
  });

  elBtnFullscreen.addEventListener("click", function () {
    var url = getPrimaryUrl();
    if (!url) return;
    sendRequest("ui/open-link", { url: url });
  });

  elBtnRefresh.addEventListener("click", function () {
    if (!state.artifactId) return;
    elBtnRefresh.disabled = true;
    sendRequest(
      "ui/call-server-tool",
      {
        name: "get_artifact",
        arguments: {
          artifactId: state.artifactId,
          includeFiles: true
        }
      },
      function (result) {
        elBtnRefresh.disabled = false;
        handleToolResult(result);
      },
      function () {
        elBtnRefresh.disabled = false;
      }
    );
  });

  window.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || typeof data !== "object" || data.jsonrpc !== "2.0") {
      return;
    }

    if (Object.prototype.hasOwnProperty.call(data, "id") && !data.method) {
      var pending = pendingRequests[data.id];
      if (pending) {
        delete pendingRequests[data.id];
        if (data.error) {
          if (pending.onError) pending.onError(data.error);
        } else if (pending.onResult) {
          pending.onResult(data.result);
        }
      }
      return;
    }

    if (data.method === "ui/notifications/host-context-changed") {
      var params = data.params || {};
      var nextTheme = (params.hostContext && params.hostContext.theme) || params.theme;
      if (nextTheme === "light" || nextTheme === "dark") {
        applyTheme(nextTheme);
      }
      return;
    }

    if (data.method === "ui/notifications/tool-input") {
      handleToolInput(data.params || {});
      return;
    }

    if (data.method === "ui/notifications/tool-result") {
      handleToolResult(data.params || {});
    }
  });

  if (typeof ResizeObserver === "function") {
    var observer = new ResizeObserver(function () {
      scheduleSizeUpdate();
    });
    observer.observe(elApp);
  } else {
    window.addEventListener("resize", scheduleSizeUpdate);
  }

  sendRequest(
    "ui/initialize",
    {
      appInfo: { name: "arti-viewer", version: "0.1.0" },
      appCapabilities: {},
      protocolVersion: "2025-11-21"
    },
    function (result) {
      var hostTheme =
        (result && result.hostContext && result.hostContext.theme) ||
        (result && result.theme);
      if (hostTheme === "light" || hostTheme === "dark") {
        applyTheme(hostTheme);
      }
      sendNotification("ui/notifications/initialized", {});
      scheduleSizeUpdate();
    }
  );

  render();
})();`;
}

export function buildMcpAppViewerHtml(opts: McpAppViewerHtmlOptions): string {
  const resourceMeta = buildMcpAppResourceMeta(opts);
  const previewOrigin = resourceMeta.ui.csp.frameDomains[0];
  const apiOrigin = resourceMeta.ui.csp.connectDomains[0];

  if (!previewOrigin || !apiOrigin) {
    throw new Error("Invalid MCP App viewer origins");
  }

  const configJson = serializeInlineJson({ previewOrigin, apiOrigin });
  const script = buildViewerScript(configJson);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Arti Artifact Viewer</title>
  <style>${VIEWER_CSS}</style>
</head>
<body>
  <div id="app" role="application" aria-label="Arti Artifact Viewer">
    <header class="toolbar">
      <div class="toolbar-left">
        <h1 id="artifact-title" class="title">Artifact</h1>
        <span id="version-badge" class="badge hidden"></span>
      </div>
      <div class="toolbar-actions">
        <div class="segmented" role="group" aria-label="View mode">
          <button id="btn-preview" type="button" class="btn" aria-pressed="true">Preview</button>
          <button id="btn-code" type="button" class="btn" aria-pressed="false">Code</button>
        </div>
        <button id="btn-copy" type="button" class="btn" disabled>Copy Link</button>
        <button id="btn-fullscreen" type="button" class="btn" disabled>Open Fullscreen</button>
        <button id="btn-refresh" type="button" class="btn" disabled>Refresh</button>
      </div>
    </header>

    <div id="security-banner" class="banner hidden" role="alert" data-state="security-error">
      <p class="banner-title">Blocked untrusted preview origin</p>
      <div id="security-text"></div>
    </div>

    <div id="diagnostics-banner" class="banner hidden" role="alert" data-state="diagnostics-error">
      <p id="diagnostics-title" class="banner-title">Compilation diagnostics</p>
      <ul id="diagnostics-list" class="diag-list"></ul>
    </div>

    <main class="stage">
      <div id="loading-skeleton" class="skeleton hidden" role="status" aria-live="polite">
        <div id="skeleton-label" class="skeleton-label">Compiling artifact preview...</div>
        <div class="skeleton-bar short"></div>
        <div class="skeleton-bar tall"></div>
      </div>

      <div id="empty-state" class="empty-state">
        Waiting for artifact result...
      </div>

      <section id="preview-pane" class="preview-pane hidden" aria-label="Artifact Preview"></section>

      <section id="code-pane" class="code-pane hidden" aria-label="Artifact Source Code">
        <div id="file-tabs" class="file-tabs" role="tablist" aria-label="Artifact files"></div>
        <pre class="code-pre"><code id="code-content"></code></pre>
      </section>
    </main>
  </div>
  <script>${script}</script>
</body>
</html>
`;
}
