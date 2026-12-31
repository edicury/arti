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
  --warn-bg: #fff8c5;
  --warn-border: #d4a72c;
  --warn-text: #633c01;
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
  --warn-bg: #342407;
  --warn-border: #9e6a03;
  --warn-text: #f2cc60;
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
    --warn-bg: #342407;
    --warn-border: #9e6a03;
    --warn-text: #f2cc60;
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

.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-fg);
}

.btn-primary:hover:not(:disabled) {
  opacity: 0.92;
  background: var(--accent);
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
  position: relative;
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

.preview-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px;
  background: var(--bg);
  color: var(--text);
  text-align: center;
  z-index: 2;
}

.spinner {
  width: 22px;
  height: 22px;
  border: 2.5px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.status-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 20px;
  text-align: center;
  min-height: 220px;
}

.status-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.status-message {
  margin: 0;
  max-width: 460px;
  font-size: 12.5px;
  color: var(--text-muted);
}

.status-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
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
  .spinner {
    animation: none;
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
  var READINESS_TIMEOUT_MS = 20000;
  var BRIDGE_PROTOCOL = "arti.bridge.v1";

  var state = {
    mode: "preview",
    renderState: "idle", // idle | loading | ready | expired | timeout | error | unsupported | security-error
    statusTitle: null,
    statusMessage: null,
    artifactId: null,
    versionId: null,
    versionNumber: null,
    title: "Artifact",
    mimeType: null,
    previewUrl: null,
    previewExpiresAt: null,
    workbenchUrl: null,
    embedUrl: null,
    shareUrl: null,
    files: null,
    selectedFile: null,
    diagnostics: [],
    isError: false,
    errorText: null,
    securityError: null,
    refreshInFlight: false,
    mintUnavailable: false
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
  var elStatusCard = document.getElementById("status-card");
  var elStatusTitle = document.getElementById("status-title");
  var elStatusMessage = document.getElementById("status-message");
  var elStatusRetry = document.getElementById("btn-status-retry");
  var elStatusOpenStudio = document.getElementById("btn-status-open-studio");
  var elPreviewPane = document.getElementById("preview-pane");
  var elPreviewOverlay = document.getElementById("preview-overlay");
  var elPreviewOverlayLabel = document.getElementById("preview-overlay-label");
  var elPreviewFrameHost = document.getElementById("preview-frame-host");
  var elCodePane = document.getElementById("code-pane");
  var elFileTabs = document.getElementById("file-tabs");
  var elCodeContent = document.getElementById("code-content");

  var nextRequestId = 1;
  var pendingRequests = {};
  var mountedIframe = null;
  var mountedPreviewUrl = null;
  var resizeTimer = null;
  var readinessTimer = null;
  var expiryTimer = null;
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

  function clearReadinessTimer() {
    if (readinessTimer !== null) {
      clearTimeout(readinessTimer);
      readinessTimer = null;
    }
  }

  function clearExpiryTimer() {
    if (expiryTimer !== null) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  }

  function getRedactedHostOriginHint() {
    var parts = [];
    try {
      if (window.location && window.location.origin && window.location.origin !== "null") {
        parts.push("host=" + window.location.origin);
      } else {
        parts.push("host=opaque");
      }
    } catch (_err) {
      // ignore
    }
    try {
      if (document.referrer) {
        var refOrigin = new URL(document.referrer).origin;
        if (refOrigin && refOrigin !== "null") {
          parts.push("ref=" + refOrigin);
        }
      }
    } catch (_err) {
      // ignore
    }
    return parts.length > 0 ? " (" + parts.join(", ") + ")" : "";
  }

  function scheduleReadinessTimeout() {
    clearReadinessTimer();
    readinessTimer = setTimeout(function () {
      readinessTimer = null;
      if (state.renderState === "loading" && mountedIframe) {
        state.renderState = "timeout";
        state.statusTitle = "Inline preview timed out";
        state.statusMessage =
          "The preview did not become ready within 20 seconds. Inline rendering may be blocked by host CSP or network restrictions." +
          getRedactedHostOriginHint();
        render();
      }
    }, READINESS_TIMEOUT_MS);
  }

  function scheduleExpiryTimer(expiresAt) {
    clearExpiryTimer();
    if (typeof expiresAt !== "string" || !expiresAt) {
      return;
    }
    var expiryMs = Date.parse(expiresAt);
    if (!isFinite(expiryMs)) {
      return;
    }
    var delayMs = expiryMs - Date.now();
    if (delayMs <= 0) {
      expirePreviewSession("Preview capability token has expired. Refresh to load a new session.");
      return;
    }
    // Cap setTimeout delay to avoid 32-bit overflow (~24.8 days)
    var safeDelay = Math.min(delayMs, 2147483647);
    expiryTimer = setTimeout(function () {
      expiryTimer = null;
      expirePreviewSession("Preview capability token has expired. Refresh to load a new session.");
    }, safeDelay);
  }

  function expirePreviewSession(message) {
    clearReadinessTimer();
    clearExpiryTimer();
    state.previewUrl = null;
    state.previewExpiresAt = null;
    unmountPreviewIframe();
    state.renderState = "expired";
    state.statusTitle = "Preview session expired";
    state.statusMessage = message || "Your short-lived preview session expired. Refresh to mint a new token.";
    render();
  }

  function isValidPreviewOriginUrl(candidate, allowedOrigin, expectedArtifactId, expectedVersionNumber) {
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
      if (target.origin !== allowed.origin) {
        return false;
      }
      var pathname = target.pathname;
      if (/^\\/s\\/[A-Za-z0-9._-]+$/.test(pathname)) {
        return true;
      }
      if (typeof expectedArtifactId === "string" && expectedArtifactId && typeof expectedVersionNumber === "number") {
        var canonicalPath = "/p/" + encodeURIComponent(expectedArtifactId) + "/" + String(expectedVersionNumber);
        return pathname === canonicalPath;
      }
      return /^\\/p\\/[^/]+\\/\\d+$/.test(pathname);
    } catch (_err) {
      return false;
    }
  }

  function unmountPreviewIframe() {
    clearReadinessTimer();
    if (mountedIframe && mountedIframe.parentNode) {
      mountedIframe.parentNode.removeChild(mountedIframe);
    }
    mountedIframe = null;
    mountedPreviewUrl = null;
  }

  function mountPreviewIframe(url, title, forceRemount) {
    if (!forceRemount && mountedIframe && mountedPreviewUrl === url) {
      mountedIframe.title = title || "Artifact preview";
      return;
    }
    unmountPreviewIframe();
    var iframe = document.createElement("iframe");
    iframe.className = "preview-frame";
    iframe.setAttribute("sandbox", "allow-scripts allow-forms");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.title = title || "Artifact preview";
    iframe.src = url;
    elPreviewFrameHost.appendChild(iframe);
    mountedIframe = iframe;
    mountedPreviewUrl = url;
    scheduleReadinessTimeout();
  }

  // Always return a stable, non-secret URL for Copy Link and Open Fullscreen / Open in Studio.
  // NEVER return state.previewUrl (which carries a scoped capability token).
  function getStableUrl() {
    return state.workbenchUrl || state.shareUrl || null;
  }

  function normalizeFilesMap(sc) {
    if (sc && sc.contents && typeof sc.contents === "object" && !Array.isArray(sc.contents)) {
      return sc.contents;
    }
    if (sc && sc.files && typeof sc.files === "object" && !Array.isArray(sc.files)) {
      return sc.files;
    }
    return null;
  }

  function renderCodeView() {
    elFileTabs.textContent = "";
    var files = state.files;
    if (!files || typeof files !== "object") {
      elCodeContent.textContent = "Source file contents were not included in this tool response. Open in Arti Studio to inspect full source.";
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

  function canRefreshPreview() {
    return Boolean(
      state.artifactId &&
      typeof state.versionNumber === "number" &&
      !state.refreshInFlight
    );
  }

  function openInStudio() {
    var url = getStableUrl();
    if (!url) return;
    sendRequest("ui/open-link", { url: url });
  }

  function render() {
    elApp.setAttribute("data-render-state", state.renderState);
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

    var stableUrl = getStableUrl();
    elBtnCopy.disabled = !stableUrl;
    elBtnFullscreen.disabled = !stableUrl;
    elBtnRefresh.disabled = !canRefreshPreview();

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

    if (state.mode === "code") {
      elSkeleton.classList.add("hidden");
      elEmptyState.classList.add("hidden");
      elStatusCard.classList.add("hidden");
      elPreviewPane.classList.add("hidden");
      elCodePane.classList.remove("hidden");
      renderCodeView();
      scheduleSizeUpdate();
      return;
    }

    elCodePane.classList.add("hidden");

    if (state.renderState === "idle") {
      elSkeleton.classList.add("hidden");
      elStatusCard.classList.add("hidden");
      elPreviewPane.classList.add("hidden");
      elEmptyState.classList.remove("hidden");
      scheduleSizeUpdate();
      return;
    }

    if (state.renderState === "loading" && !state.previewUrl) {
      elSkeleton.classList.remove("hidden");
      elStatusCard.classList.add("hidden");
      elPreviewPane.classList.add("hidden");
      elEmptyState.classList.add("hidden");
      scheduleSizeUpdate();
      return;
    }

    elSkeleton.classList.add("hidden");
    elEmptyState.classList.add("hidden");

    if (state.renderState === "security-error") {
      unmountPreviewIframe();
      elPreviewPane.classList.add("hidden");
      elStatusTitle.textContent = "Blocked untrusted preview URL";
      elStatusMessage.textContent = state.securityError || "The preview URL did not match the trusted preview origin or artifact version.";
      elStatusRetry.classList.add("hidden");
      if (stableUrl) {
        elStatusOpenStudio.classList.remove("hidden");
      } else {
        elStatusOpenStudio.classList.add("hidden");
      }
      elStatusCard.setAttribute("data-state", "security-error");
      elStatusCard.classList.remove("hidden");
      scheduleSizeUpdate();
      return;
    }

    if (
      state.renderState === "expired" ||
      state.renderState === "timeout" ||
      state.renderState === "error" ||
      state.renderState === "unsupported"
    ) {
      if (state.renderState !== "timeout" && state.renderState !== "error") {
        unmountPreviewIframe();
      }
      elPreviewPane.classList.add("hidden");
      elStatusTitle.textContent = state.statusTitle || "Inline preview unavailable";
      elStatusMessage.textContent = state.statusMessage || "Open this artifact in Arti Studio to view the live render.";
      var showRetry =
        Boolean(state.artifactId && typeof state.versionNumber === "number") &&
        !(state.renderState === "unsupported" && state.mintUnavailable);
      if (showRetry) {
        elStatusRetry.classList.remove("hidden");
        elStatusRetry.disabled = state.refreshInFlight;
        elStatusRetry.textContent = state.refreshInFlight
          ? "Refreshing..."
          : state.renderState === "expired"
            ? "Refresh Preview"
            : "Retry Preview";
      } else {
        elStatusRetry.classList.add("hidden");
      }
      if (stableUrl) {
        elStatusOpenStudio.classList.remove("hidden");
      } else {
        elStatusOpenStudio.classList.add("hidden");
      }
      elStatusCard.setAttribute("data-state", state.renderState);
      elStatusCard.classList.remove("hidden");
      scheduleSizeUpdate();
      return;
    }

    // loading (with mounted iframe) or ready
    elStatusCard.classList.add("hidden");
    if (state.previewUrl) {
      elPreviewPane.classList.remove("hidden");
      if (state.renderState === "ready") {
        elPreviewOverlay.classList.add("hidden");
      } else {
        elPreviewOverlayLabel.textContent = "Loading artifact preview...";
        elPreviewOverlay.classList.remove("hidden");
      }
    } else {
      elPreviewPane.classList.add("hidden");
    }

    scheduleSizeUpdate();
  }

  function applyPreviewMeta(previewMeta, forceRemount) {
    if (!previewMeta || typeof previewMeta !== "object") {
      clearExpiryTimer();
      state.previewUrl = null;
      state.previewExpiresAt = null;
      unmountPreviewIframe();
      if (!state.isError) {
        state.renderState = "unsupported";
        state.statusTitle = "Inline preview unavailable";
        state.statusMessage =
          "This host did not deliver scoped preview metadata. Open the artifact in Arti Studio to view it.";
      }
      return;
    }

    if (typeof previewMeta.artifactId === "string" && previewMeta.artifactId) {
      state.artifactId = previewMeta.artifactId;
    }
    if (typeof previewMeta.versionNumber === "number") {
      state.versionNumber = previewMeta.versionNumber;
    }

    var expectedOrigin = CONFIG.previewOrigin;
    if (typeof previewMeta.previewOrigin === "string" && previewMeta.previewOrigin && previewMeta.previewOrigin !== expectedOrigin) {
      clearExpiryTimer();
      state.previewUrl = null;
      state.previewExpiresAt = null;
      unmountPreviewIframe();
      state.securityError =
        "Security error: preview metadata origin (" +
        previewMeta.previewOrigin +
        ") does not match allowed preview origin (" +
        expectedOrigin +
        ").";
      state.renderState = "security-error";
      return;
    }

    var candidateUrl = previewMeta.previewUrl;
    if (
      !isValidPreviewOriginUrl(
        candidateUrl,
        expectedOrigin,
        state.artifactId,
        state.versionNumber
      )
    ) {
      clearExpiryTimer();
      state.previewUrl = null;
      state.previewExpiresAt = null;
      unmountPreviewIframe();
      state.securityError =
        "Security error: refused to load preview URL because its origin, scheme, or artifact/version path failed validation.";
      state.renderState = "security-error";
      return;
    }

    state.securityError = null;
    state.previewUrl = candidateUrl;
    state.previewExpiresAt = typeof previewMeta.expiresAt === "string" ? previewMeta.expiresAt : null;
    state.renderState = "loading";
    state.statusTitle = null;
    state.statusMessage = null;
    scheduleExpiryTimer(state.previewExpiresAt);
    mountPreviewIframe(candidateUrl, state.title, Boolean(forceRemount));
  }

  function handleToolInput(params) {
    var args = params && typeof params.arguments === "object" && params.arguments ? params.arguments : {};
    if (typeof args.title === "string" && args.title.trim()) {
      state.title = args.title.trim();
    }
    clearReadinessTimer();
    clearExpiryTimer();
    unmountPreviewIframe();
    state.previewUrl = null;
    state.previewExpiresAt = null;
    state.renderState = "loading";
    state.securityError = null;
    state.isError = false;
    state.errorText = null;
    state.diagnostics = [];
    elSkeletonLabel.textContent = "Preparing artifact preview...";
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

  function matchesArtifactVersion(preview, expectedArtifactId, expectedVersionNumber) {
    if (!preview || typeof preview !== "object") {
      return false;
    }
    if (
      typeof expectedArtifactId === "string" &&
      expectedArtifactId &&
      typeof preview.artifactId === "string" &&
      preview.artifactId !== expectedArtifactId
    ) {
      return false;
    }
    if (
      typeof expectedVersionNumber === "number" &&
      typeof preview.versionNumber === "number" &&
      preview.versionNumber !== expectedVersionNumber
    ) {
      return false;
    }
    return typeof preview.previewUrl === "string" && preview.previewUrl.length > 0;
  }

  function extractArtiPreviewFromContainer(container, expectedArtifactId, expectedVersionNumber) {
    if (!container || typeof container !== "object") {
      return null;
    }
    var candidates = [
      container.artiPreview,
      container._meta && typeof container._meta === "object" ? container._meta.artiPreview : null,
      container.meta && typeof container.meta === "object" ? container.meta.artiPreview : null,
      container.mcp_tool_result &&
      typeof container.mcp_tool_result === "object" &&
      container.mcp_tool_result._meta &&
      typeof container.mcp_tool_result._meta === "object"
        ? container.mcp_tool_result._meta.artiPreview
        : null,
      container.call_tool_result &&
      typeof container.call_tool_result === "object" &&
      container.call_tool_result._meta &&
      typeof container.call_tool_result._meta === "object"
        ? container.call_tool_result._meta.artiPreview
        : null
    ];
    for (var i = 0; i < candidates.length; i++) {
      if (matchesArtifactVersion(candidates[i], expectedArtifactId, expectedVersionNumber)) {
        return candidates[i];
      }
    }
    return null;
  }

  function readOpenAiPreviewMeta(expectedArtifactId, expectedVersionNumber) {
    try {
      var oai = window.openai;
      if (!oai || typeof oai !== "object") {
        return null;
      }
      return extractArtiPreviewFromContainer(
        oai.toolResponseMetadata,
        expectedArtifactId,
        expectedVersionNumber
      );
    } catch (_err) {
      return null;
    }
  }

  function isUnknownToolMessage(errMsg) {
    return /unknown tool|not found|unsupported|method not found|does not exist/i.test(errMsg || "");
  }

  function handleToolResult(result, forceRemount, fromMintCall) {
    state.securityError = null;
    state.isError = Boolean(result && result.isError);
    state.errorText = state.isError ? extractTextError(result) : null;

    var sc = result && typeof result.structuredContent === "object" && result.structuredContent
      ? result.structuredContent
      : null;

    if (sc) {
      var nestedArtifact = sc.artifact && typeof sc.artifact === "object" ? sc.artifact : null;
      var nestedVersion = sc.version && typeof sc.version === "object" ? sc.version : null;

      if (typeof sc.artifactId === "string") {
        state.artifactId = sc.artifactId;
      } else if (nestedArtifact && typeof nestedArtifact.id === "string") {
        state.artifactId = nestedArtifact.id;
      }

      if (typeof sc.versionId === "string") {
        state.versionId = sc.versionId;
      } else if (nestedVersion && typeof nestedVersion.id === "string") {
        state.versionId = nestedVersion.id;
      }

      if (typeof sc.versionNumber === "number") {
        state.versionNumber = sc.versionNumber;
      } else if (nestedVersion && typeof nestedVersion.versionNumber === "number") {
        state.versionNumber = nestedVersion.versionNumber;
      } else if (nestedArtifact && typeof nestedArtifact.latestVersionNumber === "number") {
        state.versionNumber = nestedArtifact.latestVersionNumber;
      }

      if (typeof sc.title === "string" && sc.title.trim()) {
        state.title = sc.title.trim();
      } else if (nestedArtifact && typeof nestedArtifact.title === "string" && nestedArtifact.title.trim()) {
        state.title = nestedArtifact.title.trim();
      }

      if (typeof sc.mimeType === "string") {
        state.mimeType = sc.mimeType;
      } else if (nestedArtifact && typeof nestedArtifact.mimeType === "string") {
        state.mimeType = nestedArtifact.mimeType;
      }

      if (typeof sc.workbenchUrl === "string") state.workbenchUrl = sc.workbenchUrl;
      if (typeof sc.embedUrl === "string") state.embedUrl = sc.embedUrl;
      if (typeof sc.shareUrl === "string") state.shareUrl = sc.shareUrl;

      var normalizedFiles = normalizeFilesMap(sc);
      if (normalizedFiles) {
        state.files = normalizedFiles;
      }
      state.diagnostics = Array.isArray(sc.diagnostics) ? sc.diagnostics : [];
    } else {
      state.diagnostics = [];
    }

    if (state.isError) {
      clearReadinessTimer();
      clearExpiryTimer();
      state.previewUrl = null;
      state.previewExpiresAt = null;
      unmountPreviewIframe();
      state.renderState = "error";
      state.statusTitle = "Artifact tool error";
      state.statusMessage = state.errorText || "The artifact tool returned an error.";
      render();
      return;
    }

    var previewMeta =
      extractArtiPreviewFromContainer(result, state.artifactId, state.versionNumber) ||
      readOpenAiPreviewMeta(state.artifactId, state.versionNumber);

    if (
      !previewMeta &&
      !fromMintCall &&
      state.artifactId &&
      typeof state.versionNumber === "number" &&
      !state.mintUnavailable
    ) {
      refreshPreviewToken(true, "mint_preview_token");
      return;
    }

    applyPreviewMeta(previewMeta, forceRemount);
    render();
  }

  function invokeRefreshTool(toolName, args, onSuccess, onFailure) {
    sendRequest(
      "tools/call",
      {
        name: toolName,
        arguments: args
      },
      onSuccess,
      function (err) {
        var errMsg = err && typeof err.message === "string" ? err.message : "";
        // Additive compatibility fallback for hosts exposing window.openai.callTool
        try {
          var oai = window.openai;
          if (oai && typeof oai.callTool === "function") {
            Promise.resolve(oai.callTool(toolName, args)).then(
              function (oaiResult) {
                if (oaiResult && typeof oaiResult === "object") {
                  onSuccess(oaiResult);
                } else {
                  onFailure(errMsg || "Unknown tool");
                }
              },
              function (oaiErr) {
                var oaiMsg = oaiErr && typeof oaiErr.message === "string" ? oaiErr.message : errMsg;
                onFailure(oaiMsg || "Unknown tool");
              }
            );
            return;
          }
        } catch (_err) {
          // Ignore host fallback errors
        }
        onFailure(errMsg);
      }
    );
  }

  function refreshPreviewToken(isAutoFallback, requestedToolName) {
    var autoFallback = Boolean(isAutoFallback);
    var toolName = requestedToolName || "mint_preview_token";
    if (!canRefreshPreview()) {
      return;
    }
    state.refreshInFlight = true;
    state.renderState = "loading";
    state.securityError = null;
    elSkeletonLabel.textContent = autoFallback
      ? "Authorizing private artifact preview..."
      : "Refreshing preview token...";
    render();

    var toolArgs = {
      artifactId: state.artifactId,
      version: state.versionNumber
    };

    function handleFailure(errMsg) {
      // Host-agnostic fallback: if app-only mint_preview_token is unknown (e.g. cached tool list),
      // retry once with read-only get_artifact which also mints _meta.artiPreview.
      if (toolName === "mint_preview_token" && isUnknownToolMessage(errMsg)) {
        state.refreshInFlight = false;
        refreshPreviewToken(autoFallback, "get_artifact");
        return;
      }
      state.refreshInFlight = false;
      clearReadinessTimer();
      clearExpiryTimer();
      state.previewUrl = null;
      state.previewExpiresAt = null;
      unmountPreviewIframe();
      if (autoFallback || isUnknownToolMessage(errMsg)) {
        state.mintUnavailable = true;
        state.renderState = "unsupported";
        state.statusTitle = "Inline preview unavailable";
        state.statusMessage =
          "This host did not expose a widget-callable preview tool or UI preview metadata. Open the artifact in Arti Studio.";
      } else {
        state.renderState = "expired";
        state.statusTitle = "Preview refresh failed";
        state.statusMessage =
          errMsg || "Could not mint a fresh preview token. Try again or open in Arti Studio.";
      }
      render();
    }

    invokeRefreshTool(
      toolName,
      toolArgs,
      function (result) {
        if (result && result.isError) {
          var textErr = extractTextError(result) || "";
          handleFailure(textErr || "Preview authorization failed.");
          return;
        }
        state.refreshInFlight = false;
        handleToolResult(result, true, true);
      },
      handleFailure
    );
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
    var url = getStableUrl();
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

  elBtnFullscreen.addEventListener("click", openInStudio);
  elStatusOpenStudio.addEventListener("click", openInStudio);
  elBtnRefresh.addEventListener("click", function () {
    refreshPreviewToken(false);
  });
  elStatusRetry.addEventListener("click", function () {
    refreshPreviewToken(false);
  });

  window.addEventListener("message", function (event) {
    // 1. Messages from the mounted preview iframe (arti.bridge.v1 only)
    if (mountedIframe && event.source === mountedIframe.contentWindow) {
      if (event.origin !== CONFIG.previewOrigin && event.origin !== "null") {
        return;
      }
      var bridgeData = event.data;
      if (!bridgeData || typeof bridgeData !== "object" || bridgeData.protocol !== BRIDGE_PROTOCOL) {
        return;
      }
      if (
        typeof bridgeData.artifactId === "string" &&
        state.artifactId &&
        bridgeData.artifactId !== state.artifactId
      ) {
        return;
      }
      if (
        typeof bridgeData.versionNumber === "number" &&
        typeof state.versionNumber === "number" &&
        bridgeData.versionNumber !== state.versionNumber
      ) {
        return;
      }

      if (bridgeData.type === "arti:ready") {
        clearReadinessTimer();
        state.renderState = "ready";
        state.statusTitle = null;
        state.statusMessage = null;
        render();
        return;
      }

      if (bridgeData.type === "arti:error") {
        clearReadinessTimer();
        state.renderState = "error";
        state.statusTitle = "Preview runtime error";
        state.statusMessage =
          typeof bridgeData.message === "string" && bridgeData.message.trim()
            ? bridgeData.message.trim()
            : "The artifact encountered a runtime error while rendering.";
        render();
        return;
      }

      if (bridgeData.type === "arti:resize") {
        scheduleSizeUpdate();
      }
      return;
    }

    // 2. JSON-RPC messages from the MCP Apps host parent window ONLY
    if (!window.parent || window.parent === window || event.source !== window.parent) {
      return;
    }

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
      handleToolResult(data.params || {}, false);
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

  function hydrateFromOpenAiGlobals() {
    try {
      var oai = window.openai;
      if (!oai || typeof oai !== "object") {
        return;
      }
      if (state.renderState === "idle" && oai.toolOutput && typeof oai.toolOutput === "object") {
        handleToolResult(
          {
            structuredContent: oai.toolOutput,
            _meta: oai.toolResponseMetadata && typeof oai.toolResponseMetadata === "object"
              ? oai.toolResponseMetadata
              : undefined
          },
          false,
          false
        );
      }
    } catch (_err) {
      // Ignore host global read errors
    }
  }

  window.addEventListener("openai:set_globals", function () {
    hydrateFromOpenAiGlobals();
  });

  sendRequest(
    "ui/initialize",
    {
      appInfo: { name: "arti-viewer", version: "0.3.0" },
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
      hydrateFromOpenAiGlobals();
      scheduleSizeUpdate();
    }
  );

  render();
  hydrateFromOpenAiGlobals();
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
  <div id="app" role="application" aria-label="Arti Artifact Viewer" data-render-state="idle">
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
        <div id="skeleton-label" class="skeleton-label">Preparing artifact preview...</div>
        <div class="skeleton-bar short"></div>
        <div class="skeleton-bar tall"></div>
      </div>

      <div id="empty-state" class="empty-state">
        Waiting for artifact result...
      </div>

      <section id="status-card" class="status-card hidden" role="status" aria-live="polite">
        <h2 id="status-title" class="status-title"></h2>
        <p id="status-message" class="status-message"></p>
        <div class="status-actions">
          <button id="btn-status-retry" type="button" class="btn btn-primary hidden">Retry Preview</button>
          <button id="btn-status-open-studio" type="button" class="btn hidden">Open in Arti Studio</button>
        </div>
      </section>

      <section id="preview-pane" class="preview-pane hidden" aria-label="Artifact Preview">
        <div id="preview-overlay" class="preview-overlay hidden" role="status" aria-live="polite">
          <div class="spinner" aria-hidden="true"></div>
          <div id="preview-overlay-label" class="skeleton-label">Loading artifact preview...</div>
        </div>
        <div id="preview-frame-host"></div>
      </section>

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
