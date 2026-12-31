export interface BridgeScriptOptions {
  /** Set when the page has an injected asset <base>. */
  readonly stripAssetBaseOnExport?: boolean | undefined;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly artifactId: string;
  readonly versionNumber: number;
}

/**
 * Safely serializes a value for embedding inside an inline `<script>` tag.
 * Escapes closing script sequences and JS line separators.
 */
function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Generates a self-contained vanilla JS bridge script intended to run inside
 * a nonce-protected `<script nonce="...">` tag in the sandboxed preview iframe.
 */
export function buildBridgeScript(opts: BridgeScriptOptions): string {
  // The asset <base> of a private preview holds a capability token: keep it out of exported files.
  const exportHtmlStatement =
    opts.stripAssetBaseOnExport === true
      ? `var exportHtml = document.documentElement.outerHTML;
            var exportBases = document.querySelectorAll('base[href^="/p/"]');
            for (var b = 0; b < exportBases.length; b++) {
              exportHtml = exportHtml.split(exportBases[b].outerHTML).join("");
            }
            exported = "<!DOCTYPE html>\\n" + exportHtml;`
      : `exported = "<!DOCTYPE html>\\n" + document.documentElement.outerHTML;`;
  const allowedOrigins =
    opts.allowedOrigins !== undefined && opts.allowedOrigins.length > 0
      ? Array.from(new Set(opts.allowedOrigins))
      : [opts.targetOrigin];
  const targetOriginLiteral = serializeForInlineScript(opts.targetOrigin);
  const allowedOriginsLiteral = serializeForInlineScript(allowedOrigins);
  const artifactIdLiteral = serializeForInlineScript(opts.artifactId);
  const versionNumberLiteral = serializeForInlineScript(opts.versionNumber);

  return `(function () {
  "use strict";
  if (window.__artiBridgeInitialized) {
    return;
  }
  window.__artiBridgeInitialized = true;

  var PROTOCOL = "arti.bridge.v1";
  var TARGET_ORIGIN = ${targetOriginLiteral};
  var ALLOWED_ORIGINS = ${allowedOriginsLiteral};
  var ALLOW_ANY_ORIGIN = TARGET_ORIGIN === "*" || ALLOWED_ORIGINS.indexOf("*") !== -1;
  var HAS_SCOPED_WILDCARD = ALLOWED_ORIGINS.some(function (o) {
    return typeof o === "string" && o.indexOf("https://*.") === 0;
  });
  var activeParentOrigin =
    !ALLOW_ANY_ORIGIN && !HAS_SCOPED_WILDCARD && ALLOWED_ORIGINS.length === 1
      ? ALLOWED_ORIGINS[0]
      : null;

  function isAllowedOrigin(origin) {
    if (ALLOW_ANY_ORIGIN) {
      return true;
    }
    if (typeof origin !== "string" || origin.length === 0) {
      return false;
    }
    for (var i = 0; i < ALLOWED_ORIGINS.length; i++) {
      var entry = ALLOWED_ORIGINS[i];
      if (entry === origin) {
        return true;
      }
      if (typeof entry === "string" && entry.indexOf("https://*.") === 0) {
        if (origin.indexOf("https://") === 0) {
          var suffix = entry.slice("https://*".length); // ".base.domain"
          var host = origin.slice("https://".length);
          if (
            host.indexOf("/") === -1 &&
            host.indexOf(":") === -1 &&
            host.length > suffix.length &&
            host.slice(host.length - suffix.length).toLowerCase() === suffix.toLowerCase()
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function isNonSensitiveLifecyclePayload(payload) {
    return (
      payload &&
      typeof payload === "object" &&
      (payload.type === "arti:ready" ||
        payload.type === "arti:error" ||
        payload.type === "arti:resize")
    );
  }
  var ARTIFACT_ID = ${artifactIdLiteral};
  var VERSION_NUMBER = ${versionNumberLiteral};
  var MAX_ARG_LENGTH = 4096;
  var SAVE_TIMEOUT_MS = 15000;
  var customExporter = null;
  var hotSwapHandlers = [];
  var capabilitiesHandlers = [];
  var hostCapabilities = null;
  var pendingSaves = Object.create(null);
  var saveRequestCounter = 0;

  function post(payload) {
    if (!window.parent || window.parent === window) {
      return;
    }
    if (ALLOW_ANY_ORIGIN) {
      try {
        window.parent.postMessage(payload, "*");
      } catch (_err) {
        // Ignore cross-origin postMessage errors if parent is unreachable.
      }
      return;
    }
    if (activeParentOrigin !== null) {
      try {
        window.parent.postMessage(payload, activeParentOrigin);
      } catch (_err) {
        // Ignore cross-origin postMessage errors if parent is unreachable.
      }
      return;
    }
    if (HAS_SCOPED_WILDCARD && isNonSensitiveLifecyclePayload(payload)) {
      try {
        window.parent.postMessage(payload, "*");
      } catch (_err) {
        // Ignore cross-origin postMessage errors if parent is unreachable.
      }
      return;
    }
    for (var idx = 0; idx < ALLOWED_ORIGINS.length; idx++) {
      var target = ALLOWED_ORIGINS[idx];
      if (typeof target === "string" && target.indexOf("*") !== -1) {
        continue;
      }
      try {
        window.parent.postMessage(payload, target);
      } catch (_err) {
        // Ignore cross-origin postMessage errors if parent is unreachable.
      }
    }
  }

  function formatArg(arg) {
    var text;
    if (typeof arg === "string") {
      text = arg;
    } else if (arg instanceof Error) {
      text = arg.stack || arg.message || String(arg);
    } else if (arg === undefined) {
      text = "undefined";
    } else if (arg === null) {
      text = "null";
    } else if (typeof arg === "object") {
      try {
        text = JSON.stringify(arg);
      } catch (_err) {
        text = Object.prototype.toString.call(arg);
      }
    } else {
      text = String(arg);
    }
    if (text.length > MAX_ARG_LENGTH) {
      return text.slice(0, MAX_ARG_LENGTH) + "...";
    }
    return text;
  }

  function emitError(message, details) {
    var payload = {
      protocol: PROTOCOL,
      type: "arti:error",
      artifactId: ARTIFACT_ID,
      versionNumber: VERSION_NUMBER,
      message: String(message || "Unknown preview error")
    };
    if (details && typeof details === "object") {
      if (typeof details.stack === "string") payload.stack = details.stack;
      if (typeof details.source === "string") payload.source = details.source;
      if (typeof details.line === "number") payload.line = details.line;
      if (typeof details.column === "number") payload.column = details.column;
    }
    post(payload);
  }

  window.__artiBridge = {
    protocol: PROTOCOL,
    artifactId: ARTIFACT_ID,
    versionNumber: VERSION_NUMBER,
    post: post,
    emitError: emitError,
    setExporter: function (fn) {
      customExporter = typeof fn === "function" ? fn : null;
    },
    onHotSwap: function (fn) {
      if (typeof fn !== "function") {
        return function () {};
      }
      hotSwapHandlers.push(fn);
      return function () {
        var idx = hotSwapHandlers.indexOf(fn);
        if (idx !== -1) {
          hotSwapHandlers.splice(idx, 1);
        }
      };
    },
    getCapabilities: function () {
      return hostCapabilities;
    },
    onCapabilities: function (fn) {
      if (typeof fn !== "function") {
        return function () {};
      }
      capabilitiesHandlers.push(fn);
      if (hostCapabilities !== null) {
        try {
          fn(hostCapabilities);
        } catch (err) {
          emitError(err instanceof Error ? err.message : String(err), {
            stack: err instanceof Error && err.stack ? String(err.stack) : undefined
          });
        }
      }
      return function () {
        var idx = capabilitiesHandlers.indexOf(fn);
        if (idx !== -1) {
          capabilitiesHandlers.splice(idx, 1);
        }
      };
    },
    saveFile: function (path, content, opts) {
      return new Promise(function (resolve) {
        if (!window.parent || window.parent === window) {
          resolve({
            ok: false,
            code: "FORBIDDEN",
            error: "No host window available"
          });
          return;
        }
        if (typeof path !== "string" || path.length === 0 || typeof content !== "string") {
          resolve({
            ok: false,
            code: "VALIDATION_ERROR",
            error: "saveFile requires a non-empty string path and string content"
          });
          return;
        }
        saveRequestCounter += 1;
        var requestId = "save_" + Date.now() + "_" + saveRequestCounter;
        var timer = setTimeout(function () {
          if (pendingSaves[requestId]) {
            delete pendingSaves[requestId];
            resolve({
              ok: false,
              code: "NETWORK_ERROR",
              error: "Save request timed out"
            });
          }
        }, SAVE_TIMEOUT_MS);

        pendingSaves[requestId] = {
          resolve: resolve,
          timer: timer
        };

        var payload = {
          protocol: PROTOCOL,
          type: "arti:save-file",
          requestId: requestId,
          path: path,
          content: content
        };
        if (opts && typeof opts === "object") {
          if (typeof opts.changeSummary === "string" && opts.changeSummary.length > 0) {
            payload.changeSummary = opts.changeSummary;
          }
          if (typeof opts.baseVersion === "number" && isFinite(opts.baseVersion) && opts.baseVersion > 0) {
            payload.baseVersion = opts.baseVersion;
          }
        }
        if (payload.baseVersion === undefined && typeof VERSION_NUMBER === "number" && VERSION_NUMBER > 0) {
          payload.baseVersion = VERSION_NUMBER;
        }
        post(payload);
      });
    },
    requestFork: function () {
      post({
        protocol: PROTOCOL,
        type: "arti:request-fork"
      });
    }
  };

  // Forward console methods to parent
  var levels = ["log", "info", "warn", "error"];
  for (var i = 0; i < levels.length; i++) {
    (function (level) {
      var orig = console[level];
      if (typeof orig !== "function") {
        return;
      }
      console[level] = function () {
        var args = [];
        for (var j = 0; j < arguments.length; j++) {
          args.push(formatArg(arguments[j]));
        }
        post({
          protocol: PROTOCOL,
          type: "arti:console",
          artifactId: ARTIFACT_ID,
          versionNumber: VERSION_NUMBER,
          level: level,
          args: args,
          timestamp: Date.now()
        });
        return orig.apply(console, arguments);
      };
    })(levels[i]);
  }

  // Capture synchronous runtime errors
  var prevOnError = window.onerror;
  window.onerror = function (message, source, lineno, colno, error) {
    emitError(
      error && error.message ? error.message : String(message || "Script error"),
      {
        stack: error && error.stack ? String(error.stack) : undefined,
        source: typeof source === "string" ? source : undefined,
        line: typeof lineno === "number" ? lineno : undefined,
        column: typeof colno === "number" ? colno : undefined
      }
    );
    if (typeof prevOnError === "function") {
      return prevOnError.apply(this, arguments);
    }
    return false;
  };

  // Capture unhandled promise rejections
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event ? event.reason : undefined;
    var msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : formatArg(reason);
    emitError(msg || "Unhandled promise rejection", {
      stack: reason instanceof Error && reason.stack ? String(reason.stack) : undefined
    });
  });

  // ResizeObserver reporting
  var lastWidth = -1;
  var lastHeight = -1;
  var resizeRaf = 0;

  function emitResize() {
    resizeRaf = 0;
    var root = document.documentElement;
    if (!root) return;
    var rect = root.getBoundingClientRect();
    var width = Math.ceil(Math.max(rect.width, root.scrollWidth || 0));
    var height = Math.ceil(Math.max(rect.height, root.scrollHeight || 0));
    if (width !== lastWidth || height !== lastHeight) {
      lastWidth = width;
      lastHeight = height;
      post({
        protocol: PROTOCOL,
        type: "arti:resize",
        artifactId: ARTIFACT_ID,
        versionNumber: VERSION_NUMBER,
        width: width,
        height: height
      });
    }
  }

  function scheduleResize() {
    if (resizeRaf) return;
    if (typeof window.requestAnimationFrame === "function") {
      resizeRaf = window.requestAnimationFrame(emitResize);
    } else {
      emitResize();
    }
  }

  if (typeof ResizeObserver === "function" && document.documentElement) {
    try {
      var observer = new ResizeObserver(scheduleResize);
      observer.observe(document.documentElement);
    } catch (_err) {
      // Ignore ResizeObserver setup failures in restricted environments.
    }
  }

  // Handle host -> iframe messages
  window.addEventListener("message", function (event) {
    if (!isAllowedOrigin(event.origin)) {
      return;
    }
    if (!ALLOW_ANY_ORIGIN && typeof event.origin === "string" && event.origin.length > 0) {
      activeParentOrigin = event.origin;
    }
    var data = event.data;
    if (!data || typeof data !== "object" || data.protocol !== PROTOCOL) {
      return;
    }

    if (data.type === "arti:set-theme") {
      var theme = data.theme === "dark" ? "dark" : data.theme === "light" ? "light" : null;
      if (theme && document.documentElement) {
        document.documentElement.setAttribute("data-theme", theme);
        try {
          window.dispatchEvent(new CustomEvent("arti:theme-change", { detail: { theme: theme } }));
        } catch (_err) {
          // Ignore CustomEvent failures.
        }
      }
      return;
    }

    if (data.type === "arti:reload") {
      window.location.reload();
      return;
    }

    if (data.type === "arti:host-capabilities") {
      var mode =
        data.mode === "studio" || data.mode === "share" || data.mode === "embed"
          ? data.mode
          : "embed";
      var nextVersion =
        typeof data.versionNumber === "number" && isFinite(data.versionNumber) && data.versionNumber > 0
          ? Math.floor(data.versionNumber)
          : VERSION_NUMBER;
      VERSION_NUMBER = nextVersion;
      if (window.__artiBridge) {
        window.__artiBridge.versionNumber = VERSION_NUMBER;
      }
      hostCapabilities = {
        mode: mode,
        canSave: Boolean(data.canSave),
        canFork: Boolean(data.canFork),
        versionNumber: VERSION_NUMBER
      };
      try {
        window.dispatchEvent(
          new CustomEvent("arti:host-capabilities", { detail: hostCapabilities })
        );
      } catch (_err) {
        // Ignore CustomEvent failures.
      }
      var capHandlersSnapshot = capabilitiesHandlers.slice();
      for (var c = 0; c < capHandlersSnapshot.length; c++) {
        try {
          capHandlersSnapshot[c](hostCapabilities);
        } catch (err) {
          emitError(err instanceof Error ? err.message : String(err), {
            stack: err instanceof Error && err.stack ? String(err.stack) : undefined
          });
        }
      }
      return;
    }

    if (data.type === "arti:save-result") {
      var saveReqId = typeof data.requestId === "string" ? data.requestId : "";
      var saveOk = Boolean(data.ok);
      var saveResult = { ok: saveOk };
      if (typeof data.versionNumber === "number" && isFinite(data.versionNumber) && data.versionNumber > 0) {
        saveResult.versionNumber = Math.floor(data.versionNumber);
        if (saveOk) {
          VERSION_NUMBER = saveResult.versionNumber;
          if (window.__artiBridge) {
            window.__artiBridge.versionNumber = VERSION_NUMBER;
          }
          if (hostCapabilities !== null) {
            hostCapabilities = {
              mode: hostCapabilities.mode,
              canSave: hostCapabilities.canSave,
              canFork: hostCapabilities.canFork,
              versionNumber: VERSION_NUMBER
            };
          }
        }
      }
      if (typeof data.error === "string") {
        saveResult.error = data.error;
      }
      if (typeof data.code === "string") {
        saveResult.code = data.code;
      }
      var pending = saveReqId ? pendingSaves[saveReqId] : null;
      if (pending) {
        clearTimeout(pending.timer);
        delete pendingSaves[saveReqId];
        pending.resolve(saveResult);
      }
      return;
    }

    if (data.type === "arti:preview:hot-swap") {
      var ephemeralBundleUrl =
        typeof data.ephemeralBundleUrl === "string" ? data.ephemeralBundleUrl : "";
      var compileSeq =
        typeof data.compileSeq === "number" && isFinite(data.compileSeq) ? data.compileSeq : -1;
      if (ephemeralBundleUrl.length > 0 && compileSeq >= 0) {
        var hotSwapDetail = {
          ephemeralBundleUrl: ephemeralBundleUrl,
          compileSeq: compileSeq
        };
        try {
          window.dispatchEvent(new CustomEvent("arti:hot-swap", { detail: hotSwapDetail }));
        } catch (_err) {
          // Ignore CustomEvent failures.
        }
        var handlersSnapshot = hotSwapHandlers.slice();
        for (var h = 0; h < handlersSnapshot.length; h++) {
          try {
            handlersSnapshot[h](hotSwapDetail);
          } catch (err) {
            emitError(err instanceof Error ? err.message : String(err), {
              stack: err instanceof Error && err.stack ? String(err.stack) : undefined
            });
          }
        }
      }
      return;
    }

    if (data.type === "arti:request-export") {
      var allowedFormats = { svg: true, png: true, html: true, pdf: true, csv: true, json: true };
      var format = typeof data.format === "string" && allowedFormats[data.format] ? data.format : "html";
      var requestId = typeof data.requestId === "string" ? data.requestId : undefined;
      if (format === "pdf") {
        try {
          if (!document.querySelector("style[data-arti-print-css]")) {
            var printStyle = document.createElement("style");
            printStyle.setAttribute("data-arti-print-css", "true");
            printStyle.textContent =
              "@media print { * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; } }";
            (document.head || document.documentElement).appendChild(printStyle);
          }
          window.print();
        } catch (err) {
          emitError("PDF print failed: " + (err instanceof Error ? err.message : String(err)));
        }
        return;
      }
      var mimeByFormat = {
        svg: "image/svg+xml",
        png: "image/png",
        csv: "text/csv; charset=utf-8",
        json: "application/json; charset=utf-8",
        html: "text/html"
      };
      var exportMime = mimeByFormat[format] || "text/html";

      function sendExportResult(resultValue, errMessage) {
        if (typeof resultValue === "string") {
          post({
            protocol: PROTOCOL,
            type: "arti:export-result",
            artifactId: ARTIFACT_ID,
            versionNumber: VERSION_NUMBER,
            requestId: requestId,
            format: format,
            mimeType: exportMime,
            data: resultValue
          });
        } else {
          post({
            protocol: PROTOCOL,
            type: "arti:export-result",
            artifactId: ARTIFACT_ID,
            versionNumber: VERSION_NUMBER,
            requestId: requestId,
            format: format,
            mimeType: exportMime,
            data: "",
            error: errMessage || ("No exportable content available for format: " + format)
          });
        }
      }

      try {
        var exported = null;
        if (customExporter) {
          exported = customExporter(format);
        }
        if (exported && typeof exported.then === "function") {
          exported.then(
            function (resolved) { sendExportResult(resolved, null); },
            function (err) { sendExportResult(null, err instanceof Error ? err.message : String(err)); }
          );
          return;
        }
        if (exported === null || exported === undefined) {
          if (format === "svg") {
            var svgEl = document.querySelector("svg");
            if (svgEl) {
              exported = new XMLSerializer().serializeToString(svgEl);
            }
          } else if (format === "html") {
            ${exportHtmlStatement}
          }
        }
        sendExportResult(exported, null);
      } catch (err) {
        sendExportResult(null, err instanceof Error ? err.message : String(err));
      }
    }
  });

  // Notify host that preview runtime is ready
  function notifyReady() {
    post({
      protocol: PROTOCOL,
      type: "arti:ready",
      artifactId: ARTIFACT_ID,
      versionNumber: VERSION_NUMBER
    });
    scheduleResize();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", notifyReady, { once: true });
  } else {
    notifyReady();
  }
})();`;
}
