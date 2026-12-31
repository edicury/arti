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
  --warn-bg: #fffbeb;
  --warn-border: #fde68a;
  --warn-text: #92400e;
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
  --warn-bg: #451a03;
  --warn-border: #92400e;
  --warn-text: #fde68a;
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
button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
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
iframe#preview-frame.frame-loading {
  position: absolute;
  inset: 0;
  opacity: 0;
  pointer-events: none;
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
.state-panel {
  margin: 12px;
  padding: 12px 14px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.state-panel[data-tone="error"] {
  border-color: var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger-text);
}
.state-panel[data-tone="warn"] {
  border-color: var(--warn-border);
  background: var(--warn-bg);
  color: var(--warn-text);
}
.state-title {
  font-weight: 600;
  font-size: 13px;
}
.state-message {
  font-size: 12px;
  line-height: 1.45;
  word-break: break-word;
}
.state-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
</style>
</head>
<body>
<div class="shell" id="app" data-preview-origin="${escapeHtml(previewOrigin)}" data-state="loading">
  <header class="toolbar">
    <div class="title-group">
      <span class="title" id="artifact-title">Arti Artifact</span>
      <span class="badge" id="version-badge">v1</span>
    </div>
    <div class="actions">
      <button type="button" id="btn-refresh" disabled>Refresh</button>
      <button type="button" id="btn-toggle-view" aria-pressed="false">Code</button>
      <button type="button" id="btn-copy-link" disabled>Copy Link</button>
      <button type="button" id="btn-open-workbench" disabled>Open Fullscreen</button>
    </div>
  </header>
  <main class="stage">
    <div class="state-panel" id="state-panel" role="status">
      <div class="state-title" id="state-title">Loading preview</div>
      <div class="state-message" id="state-message">Waiting for artifact result...</div>
      <div class="state-actions" id="state-actions" hidden>
        <button type="button" id="btn-panel-retry" hidden>Retry / Refresh</button>
        <button type="button" id="btn-panel-studio" hidden>Open in Studio</button>
      </div>
    </div>
    <iframe id="preview-frame" title="Arti Artifact Preview" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" hidden></iframe>
    <pre class="code-pane" id="code-pane"></pre>
  </main>
</div>
<script>
(() => {
  const CONFIG = ${configJson};
  const PREVIEW_ORIGIN = CONFIG.previewOrigin;
  const BRIDGE_PROTOCOL = "arti.bridge.v1";
  const READY_TIMEOUT_MS = 20000;
  const MAX_TIMEOUT_MS = 2147483647;
  const SHARE_PATH_RE = /^\\/s\\/[A-Za-z0-9._~%-]+(?:\\/[A-Za-z0-9._~%-]+)*$/;

  const state = {
    renderState: "loading",
    artifactId: null,
    versionNumber: null,
    mimeType: null,
    previewUrl: null,
    expiresAt: null,
    workbenchUrl: null,
    showingCode: false,
    nextRpcId: 1,
    pendingRefresh: null,
    readyTimer: null,
    expiryTimer: null,
    resizeTimer: null
  };

  const appEl = document.getElementById("app");
  const titleEl = document.getElementById("artifact-title");
  const badgeEl = document.getElementById("version-badge");
  const statePanelEl = document.getElementById("state-panel");
  const stateTitleEl = document.getElementById("state-title");
  const stateMessageEl = document.getElementById("state-message");
  const stateActionsEl = document.getElementById("state-actions");
  const panelRetryBtn = document.getElementById("btn-panel-retry");
  const panelStudioBtn = document.getElementById("btn-panel-studio");
  const frameEl = document.getElementById("preview-frame");
  const codeEl = document.getElementById("code-pane");
  const refreshBtn = document.getElementById("btn-refresh");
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

  function clearReadyTimer() {
    if (state.readyTimer !== null) {
      clearTimeout(state.readyTimer);
      state.readyTimer = null;
    }
  }

  function clearExpiryTimer() {
    if (state.expiryTimer !== null) {
      clearTimeout(state.expiryTimer);
      state.expiryTimer = null;
    }
  }

  function scheduleSizeReport(explicitHeight) {
    if (state.resizeTimer !== null) clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(() => {
      const measured =
        typeof explicitHeight === "number" && isFinite(explicitHeight)
          ? Math.ceil(explicitHeight)
          : Math.ceil(document.documentElement.scrollHeight || 320);
      const height = Math.max(240, Math.min(800, measured));
      sendNotification("ui/size-changed", { height });
    }, 60);
  }

  function updateToolbarButtons() {
    const hasIdentity =
      typeof state.artifactId === "string" &&
      state.artifactId.length > 0 &&
      typeof state.versionNumber === "number" &&
      isFinite(state.versionNumber) &&
      state.versionNumber > 0;
    const hasWorkbench =
      typeof state.workbenchUrl === "string" && state.workbenchUrl.length > 0;
    refreshBtn.disabled = !hasIdentity;
    copyBtn.disabled = !hasWorkbench;
    openBtn.disabled = !hasWorkbench;
  }

  function unmountFrame() {
    clearReadyTimer();
    clearExpiryTimer();
    state.previewUrl = null;
    state.expiresAt = null;
    frameEl.classList.remove("frame-loading");
    frameEl.hidden = true;
    frameEl.removeAttribute("src");
  }

  function setRenderState(nextState, title, message, options) {
    const opts = options || {};
    state.renderState = nextState;
    appEl.setAttribute("data-state", nextState);

    if (nextState === "ready") {
      statePanelEl.hidden = true;
      frameEl.classList.remove("frame-loading");
      frameEl.hidden = state.showingCode;
      scheduleSizeReport();
      return;
    }

    if (nextState !== "loading") {
      unmountFrame();
    }

    const tone =
      nextState === "error"
        ? "error"
        : nextState === "expired" || nextState === "blocked" || nextState === "unsupported"
          ? "warn"
          : "info";

    statePanelEl.setAttribute("data-tone", tone);
    statePanelEl.setAttribute("role", tone === "error" ? "alert" : "status");
    stateTitleEl.textContent = title;
    stateMessageEl.textContent = message;

    const canRetry =
      Boolean(opts.showRetry) &&
      typeof state.artifactId === "string" &&
      state.artifactId.length > 0 &&
      typeof state.versionNumber === "number" &&
      state.versionNumber > 0;
    const canOpenStudio =
      Boolean(opts.showStudio) &&
      typeof state.workbenchUrl === "string" &&
      state.workbenchUrl.length > 0;

    panelRetryBtn.hidden = !canRetry;
    panelStudioBtn.hidden = !canOpenStudio;
    stateActionsEl.hidden = !canRetry && !canOpenStudio;
    statePanelEl.hidden = state.showingCode;
    scheduleSizeReport();
  }

  function isValidPreviewUrl(rawUrl, artifactId, versionNumber, metaPreviewOrigin) {
    if (typeof rawUrl !== "string" || rawUrl.length === 0) {
      return false;
    }
    if (
      typeof metaPreviewOrigin === "string" &&
      metaPreviewOrigin.length > 0 &&
      metaPreviewOrigin !== PREVIEW_ORIGIN
    ) {
      return false;
    }
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return false;
    }
    if (parsed.origin !== PREVIEW_ORIGIN) {
      return false;
    }

    if (
      typeof artifactId === "string" &&
      artifactId.length > 0 &&
      typeof versionNumber === "number" &&
      Number.isInteger(versionNumber) &&
      versionNumber > 0
    ) {
      const expectedCanonicalPath =
        "/p/" + encodeURIComponent(artifactId) + "/" + String(versionNumber);
      if (parsed.pathname === expectedCanonicalPath) {
        return true;
      }
    }

    if (SHARE_PATH_RE.test(parsed.pathname) && !parsed.pathname.includes("..")) {
      return true;
    }

    return false;
  }

  function mountPreview(artiPreview) {
    clearReadyTimer();
    clearExpiryTimer();

    const previewUrl =
      artiPreview && typeof artiPreview.previewUrl === "string" ? artiPreview.previewUrl : "";
    const expiresAt =
      artiPreview && typeof artiPreview.expiresAt === "string" ? artiPreview.expiresAt : null;
    const metaOrigin =
      artiPreview && typeof artiPreview.previewOrigin === "string"
        ? artiPreview.previewOrigin
        : null;

    if (!isValidPreviewUrl(previewUrl, state.artifactId, state.versionNumber, metaOrigin)) {
      setRenderState(
        "error",
        "Blocked invalid preview URL",
        "Preview URL failed origin, scheme, or canonical artifact/version path validation.",
        { showRetry: true, showStudio: true }
      );
      return;
    }

    if (expiresAt !== null) {
      const expiresMs = Date.parse(expiresAt);
      if (isFinite(expiresMs)) {
        const remainingMs = expiresMs - Date.now();
        if (remainingMs <= 0) {
          setRenderState(
            "expired",
            "Preview token expired",
            "The scoped preview session has expired. Refresh to mint a new preview token or open in Studio.",
            { showRetry: true, showStudio: true }
          );
          return;
        }
        state.expiryTimer = setTimeout(() => {
          setRenderState(
            "expired",
            "Preview token expired",
            "The scoped preview session has expired. Refresh to mint a new preview token or open in Studio.",
            { showRetry: true, showStudio: true }
          );
        }, Math.min(remainingMs, MAX_TIMEOUT_MS));
      }
    }

    state.previewUrl = previewUrl;
    state.expiresAt = expiresAt;
    setRenderState(
      "loading",
      "Loading preview",
      "Waiting for sandboxed artifact runtime to initialize...",
      { showRetry: false, showStudio: true }
    );

    frameEl.classList.add("frame-loading");
    frameEl.hidden = state.showingCode;
    frameEl.src = previewUrl;

    state.readyTimer = setTimeout(() => {
      if (state.renderState === "loading") {
        setRenderState(
          "blocked",
          "Preview timed out or blocked",
          "The artifact preview did not report ready within 20 seconds. It may be blocked by host CSP/sandbox rules or expired.",
          { showRetry: true, showStudio: true }
        );
      }
    }, READY_TIMEOUT_MS);
  }

  function requestRefreshToken(isAutoFallback) {
    if (
      typeof state.artifactId !== "string" ||
      state.artifactId.length === 0 ||
      typeof state.versionNumber !== "number" ||
      !isFinite(state.versionNumber) ||
      state.versionNumber <= 0
    ) {
      setRenderState(
        "unsupported",
        "Inline preview unavailable",
        "Host did not provide preview capability metadata. Open the artifact in Arti Studio.",
        { showRetry: false, showStudio: true }
      );
      return;
    }

    unmountFrame();
    setRenderState(
      "loading",
      "Refreshing preview",
      "Requesting a fresh scoped preview token...",
      { showRetry: false, showStudio: true }
    );

    const requestId = sendRequest("tools/call", {
      name: "mint_preview_token",
      arguments: {
        artifactId: state.artifactId,
        version: state.versionNumber
      }
    });
    state.pendingRefresh = {
      id: requestId,
      isAutoFallback: Boolean(isAutoFallback)
    };
  }

  function applyTheme(theme) {
    if (theme === "dark" || theme === "light") {
      document.documentElement.setAttribute("data-theme", theme);
    }
  }

  function normalizeNumber(value) {
    if (typeof value === "number" && Number.isInteger(value) && value > 0) {
      return value;
    }
    return null;
  }

  function extractArtiPreviewFromContainer(container, expectedArtifactId, expectedVersionNumber) {
    if (!container || typeof container !== "object") return null;
    const candidates = [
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
    for (const preview of candidates) {
      if (!preview || typeof preview !== "object") continue;
      if (
        typeof expectedArtifactId === "string" &&
        expectedArtifactId.length > 0 &&
        typeof preview.artifactId === "string" &&
        preview.artifactId !== expectedArtifactId
      ) {
        continue;
      }
      if (
        typeof expectedVersionNumber === "number" &&
        typeof preview.versionNumber === "number" &&
        preview.versionNumber !== expectedVersionNumber
      ) {
        continue;
      }
      if (typeof preview.previewUrl === "string" && preview.previewUrl.length > 0) {
        return preview;
      }
    }
    return null;
  }

  function readOpenAiPreviewMeta(expectedArtifactId, expectedVersionNumber) {
    try {
      const oai = window.openai;
      if (!oai || typeof oai !== "object") return null;
      return extractArtiPreviewFromContainer(
        oai.toolResponseMetadata,
        expectedArtifactId,
        expectedVersionNumber
      );
    } catch (_err) {
      return null;
    }
  }

  function handleToolResult(params) {
    clearReadyTimer();
    clearExpiryTimer();
    state.pendingRefresh = null;

    const sc = params && typeof params === "object" ? params.structuredContent : null;
    if (params && params.isError) {
      const msg =
        (sc && sc.error && sc.error.message) ||
        (Array.isArray(params.content) && params.content[0] && params.content[0].text) ||
        "Artifact tool returned an error.";
      setRenderState("error", "Tool error", String(msg), {
        showRetry: false,
        showStudio: true
      });
      return;
    }

    const meta = params && typeof params === "object" ? params._meta : null;
    const artiPreview =
      meta && typeof meta === "object" && meta.artiPreview && typeof meta.artiPreview === "object"
        ? meta.artiPreview
        : null;

    const artifactObj = sc && typeof sc === "object" && sc.artifact && typeof sc.artifact === "object" ? sc.artifact : null;
    const versionObj = sc && typeof sc === "object" && sc.version && typeof sc.version === "object" ? sc.version : null;

    const artifactId =
      (sc && typeof sc.artifactId === "string" && sc.artifactId) ||
      (artifactObj && typeof artifactObj.id === "string" && artifactObj.id) ||
      (artiPreview && typeof artiPreview.artifactId === "string" && artiPreview.artifactId) ||
      null;

    const versionNumber =
      normalizeNumber(sc && sc.versionNumber) ||
      normalizeNumber(versionObj && versionObj.versionNumber) ||
      normalizeNumber(artifactObj && artifactObj.latestVersionNumber) ||
      normalizeNumber(artiPreview && artiPreview.versionNumber) ||
      null;

    const title =
      (sc && typeof sc.title === "string" && sc.title) ||
      (artifactObj && typeof artifactObj.title === "string" && artifactObj.title) ||
      "Arti Artifact";

    const mimeType =
      (sc && typeof sc.mimeType === "string" && sc.mimeType) ||
      (artifactObj && typeof artifactObj.mimeType === "string" && artifactObj.mimeType) ||
      null;

    const workbenchUrl =
      sc && typeof sc.workbenchUrl === "string" && sc.workbenchUrl.length > 0
        ? sc.workbenchUrl
        : null;

    state.artifactId = artifactId;
    state.versionNumber = versionNumber;
    state.mimeType = mimeType;
    state.workbenchUrl = workbenchUrl;

    titleEl.textContent = String(title);
    badgeEl.textContent = versionNumber !== null ? "v" + String(versionNumber) : "v?";
    codeEl.textContent = sc && typeof sc === "object" ? JSON.stringify(sc, null, 2) : "";
    updateToolbarButtons();

    const resolvedArtiPreview =
      artiPreview || readOpenAiPreviewMeta(artifactId, versionNumber);

    if (
      resolvedArtiPreview &&
      typeof resolvedArtiPreview.previewUrl === "string" &&
      resolvedArtiPreview.previewUrl.length > 0
    ) {
      mountPreview(resolvedArtiPreview);
      return;
    }

    if (artifactId !== null && versionNumber !== null) {
      requestRefreshToken(true);
      return;
    }

    setRenderState(
      "unsupported",
      "Inline preview unavailable",
      "Host did not deliver UI preview metadata and artifact version could not be determined. Open in Arti Studio.",
      { showRetry: false, showStudio: true }
    );
  }

  function handleRefreshResponse(data) {
    const pending = state.pendingRefresh;
    if (!pending || data.id !== pending.id) {
      return false;
    }
    state.pendingRefresh = null;

    if (data.error) {
      if (pending.isAutoFallback) {
        setRenderState(
          "unsupported",
          "Inline preview unsupported",
          "Host did not deliver UI preview metadata and mint_preview_token is unavailable. Open the artifact in Arti Studio.",
          { showRetry: false, showStudio: true }
        );
      } else {
        const errMsg =
          typeof data.error.message === "string" && data.error.message.length > 0
            ? data.error.message
            : "Failed to refresh preview token.";
        setRenderState("error", "Refresh failed", errMsg, {
          showRetry: true,
          showStudio: true
        });
      }
      return true;
    }

    const result = data.result;
    if (!result || typeof result !== "object" || result.isError) {
      const msg =
        result &&
        Array.isArray(result.content) &&
        result.content[0] &&
        typeof result.content[0].text === "string"
          ? result.content[0].text
          : "Preview token refresh returned an error.";
      setRenderState(
        pending.isAutoFallback ? "unsupported" : "error",
        pending.isAutoFallback ? "Inline preview unsupported" : "Refresh failed",
        msg,
        { showRetry: !pending.isAutoFallback, showStudio: true }
      );
      return true;
    }

    if (
      result.structuredContent &&
      typeof result.structuredContent === "object" &&
      typeof result.structuredContent.workbenchUrl === "string" &&
      result.structuredContent.workbenchUrl.length > 0
    ) {
      state.workbenchUrl = result.structuredContent.workbenchUrl;
      updateToolbarButtons();
    }

    const artiPreview =
      (result._meta &&
      typeof result._meta === "object" &&
      result._meta.artiPreview &&
      typeof result._meta.artiPreview === "object"
        ? result._meta.artiPreview
        : null) || readOpenAiPreviewMeta(state.artifactId, state.versionNumber);

    if (!artiPreview || typeof artiPreview.previewUrl !== "string") {
      setRenderState(
        "unsupported",
        "Inline preview unsupported",
        "Host did not forward UI-only preview capability metadata. Open the artifact in Arti Studio.",
        { showRetry: false, showStudio: true }
      );
      return true;
    }

    mountPreview(artiPreview);
    return true;
  }

  function handlePreviewBridgeMessage(data) {
    if (!data || typeof data !== "object" || data.protocol !== BRIDGE_PROTOCOL) {
      return;
    }

    if (data.type === "arti:ready") {
      if (
        typeof state.artifactId === "string" &&
        typeof data.artifactId === "string" &&
        data.artifactId !== state.artifactId
      ) {
        return;
      }
      if (
        typeof state.versionNumber === "number" &&
        typeof data.versionNumber === "number" &&
        data.versionNumber !== state.versionNumber
      ) {
        return;
      }
      clearReadyTimer();
      setRenderState("ready", "", "", {});
      return;
    }

    if (data.type === "arti:error") {
      clearReadyTimer();
      const msg =
        typeof data.message === "string" && data.message.length > 0
          ? data.message
          : "Artifact preview reported a runtime error.";
      if (/expired|unauthorized|forbidden/i.test(msg)) {
        setRenderState(
          "expired",
          "Preview unauthorized or expired",
          msg,
          { showRetry: true, showStudio: true }
        );
      } else {
        setRenderState("error", "Preview runtime error", msg, {
          showRetry: true,
          showStudio: true
        });
      }
      return;
    }

    if (data.type === "arti:resize") {
      if (typeof data.height === "number" && isFinite(data.height) && data.height > 0) {
        scheduleSizeReport(data.height + 48);
      }
    }
  }

  function openWorkbench() {
    if (typeof state.workbenchUrl === "string" && state.workbenchUrl.length > 0) {
      sendRequest("ui/open-link", { url: state.workbenchUrl });
    }
  }

  refreshBtn.addEventListener("click", () => {
    requestRefreshToken(false);
  });

  panelRetryBtn.addEventListener("click", () => {
    requestRefreshToken(false);
  });

  panelStudioBtn.addEventListener("click", () => {
    openWorkbench();
  });

  toggleBtn.addEventListener("click", () => {
    state.showingCode = !state.showingCode;
    toggleBtn.setAttribute("aria-pressed", String(state.showingCode));
    toggleBtn.textContent = state.showingCode ? "Preview" : "Code";
    codeEl.style.display = state.showingCode ? "block" : "none";
    if (state.showingCode) {
      frameEl.hidden = true;
      statePanelEl.hidden = true;
    } else if (state.renderState === "ready") {
      frameEl.hidden = false;
      statePanelEl.hidden = true;
    } else {
      frameEl.hidden = state.renderState !== "loading" || !state.previewUrl;
      statePanelEl.hidden = false;
    }
    scheduleSizeReport();
  });

  copyBtn.addEventListener("click", () => {
    if (
      typeof state.workbenchUrl === "string" &&
      state.workbenchUrl.length > 0 &&
      navigator.clipboard &&
      navigator.clipboard.writeText
    ) {
      navigator.clipboard.writeText(state.workbenchUrl).catch(() => {});
    }
  });

  openBtn.addEventListener("click", () => {
    openWorkbench();
  });

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;

    // 1. Messages from the sandboxed preview iframe (arti.bridge.v1)
    if (frameEl.contentWindow !== null && event.source === frameEl.contentWindow) {
      if (event.origin !== PREVIEW_ORIGIN && event.origin !== "null") {
        return;
      }
      handlePreviewBridgeMessage(data);
      return;
    }

    // 2. JSON-RPC messages from the MCP host parent window ONLY
    if (window.parent === window || event.source !== window.parent) {
      return;
    }

    if (handleRefreshResponse(data)) {
      return;
    }

    if (data.result && data.result.hostContext && data.result.hostContext.theme) {
      applyTheme(data.result.hostContext.theme);
    }

    if (data.method === "ui/notifications/tool-input") {
      unmountFrame();
      setRenderState("loading", "Compiling artifact", "Building artifact preview...", {
        showRetry: false,
        showStudio: true
      });
      return;
    }

    if (data.method === "ui/notifications/tool-result") {
      handleToolResult(data.params);
      return;
    }

    if (
      data.method === "ui/notifications/host-context-changed" &&
      data.params &&
      data.params.theme
    ) {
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
