import { inferCsvColumnStats, parseCsv, validateVegaLiteSpec } from "@arti/shared";
import { buildBridgeScript } from "./bridge-script.js";
import { escapeHtml } from "./sanitize.js";

export interface RenderDataInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly entrypoint: string;
  readonly content: string;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly initialTheme?: "light" | "dark" | undefined;
}

const DATA_THEME_CSS = `
:root, :root[data-theme="light"] {
  --bg: #ffffff;
  --surface: #f6f8fa;
  --surface-elevated: #ffffff;
  --surface-hover: #eef2f6;
  --border: #d0d7de;
  --text: #1f2328;
  --text-muted: #656d76;
  --accent: #0969da;
  --accent-soft: rgba(9, 105, 218, 0.1);
  --warn-bg: #fff8c5;
  --warn-border: #d4a72c;
  --warn-text: #7d4e00;
  --danger-bg: #ffebe9;
  --danger-border: #ff8182;
  --danger-text: #cf222e;
  --type-num-bg: #ddf4ff;
  --type-num-fg: #0550ae;
  --type-bool-bg: #fbefff;
  --type-bool-fg: #8250df;
  --type-date-bg: #dafbe1;
  --type-date-fg: #116329;
  --type-str-bg: #eaeef2;
  --type-str-fg: #57606a;
  --json-key: #0550ae;
  --json-string: #0a3069;
  --json-number: #953800;
  --json-boolean: #8250df;
  --json-null: #6e7781;
}
:root[data-theme="dark"] {
  --bg: #0d1117;
  --surface: #161b22;
  --surface-elevated: #1c2128;
  --surface-hover: #21262d;
  --border: #30363d;
  --text: #e6edf3;
  --text-muted: #8b949e;
  --accent: #58a6ff;
  --accent-soft: rgba(88, 166, 255, 0.14);
  --warn-bg: #342a0a;
  --warn-border: #9e6a03;
  --warn-text: #f2cc60;
  --danger-bg: #3b1219;
  --danger-border: #f85149;
  --danger-text: #ff7b72;
  --type-num-bg: rgba(56, 139, 253, 0.16);
  --type-num-fg: #79c0ff;
  --type-bool-bg: rgba(163, 113, 247, 0.16);
  --type-bool-fg: #d2a8ff;
  --type-date-bg: rgba(46, 160, 67, 0.18);
  --type-date-fg: #7ee787;
  --type-str-bg: rgba(110, 118, 129, 0.22);
  --type-str-fg: #b1bac4;
  --json-key: #79c0ff;
  --json-string: #a5d6ff;
  --json-number: #ffa657;
  --json-boolean: #d2a8ff;
  --json-null: #8b949e;
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.45;
  height: 100%;
}
body {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  flex-shrink: 0;
}
.toolbar-spacer { flex: 1; min-width: 8px; }
.meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-elevated);
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.search-input {
  background: var(--surface-elevated);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 5px 10px;
  font-size: 12px;
  min-width: 200px;
  outline: none;
}
.search-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.btn {
  background: var(--surface-elevated);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover { border-color: var(--accent); }
.btn[aria-pressed="true"] {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}
.select-control {
  background: var(--surface-elevated);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
}
.error-overlay {
  max-width: 640px;
  margin: 32px auto;
  padding: 20px 24px;
  border-radius: 10px;
  background: var(--danger-bg);
  border: 1px solid var(--danger-border);
  color: var(--text);
}
.error-overlay-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(207, 34, 46, 0.14);
  color: var(--danger-text);
  margin-bottom: 8px;
}
.error-overlay-title {
  margin: 0 0 8px 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--danger-text);
}
.error-overlay-message {
  margin: 0 0 10px 0;
  font-size: 13px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  white-space: pre-wrap;
  word-break: break-word;
}
.error-overlay-snippet {
  margin: 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  overflow-x: auto;
  white-space: pre;
}
`;

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/<\/script/gi, "<\\/script")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function formatDelimiterLabel(delimiter: string): string {
  if (delimiter === "\t") return "TAB";
  if (delimiter === ",") return "comma (,)";
  if (delimiter === ";") return "semicolon (;)";
  if (delimiter === "|") return "pipe (|)";
  return delimiter;
}

function formatStatNumber(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function extractJsonSyntaxLocation(
  raw: string,
  errorMessage: string,
): { readonly line?: number; readonly column?: number; readonly snippet?: string } {
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(errorMessage);
  if (lineColMatch?.[1] && lineColMatch[2]) {
    const line = Number.parseInt(lineColMatch[1], 10);
    const column = Number.parseInt(lineColMatch[2], 10);
    if (Number.isFinite(line) && Number.isFinite(column)) {
      return { line, column, snippet: buildLineSnippet(raw, line, column) };
    }
  }

  const posMatch = /position\s+(\d+)/i.exec(errorMessage);
  if (posMatch?.[1]) {
    const pos = Number.parseInt(posMatch[1], 10);
    if (Number.isFinite(pos) && pos >= 0) {
      const prefix = raw.slice(0, Math.min(pos, raw.length));
      const lines = prefix.split(/\r?\n/);
      const line = lines.length;
      const column = (lines[lines.length - 1]?.length ?? 0) + 1;
      return { line, column, snippet: buildLineSnippet(raw, line, column) };
    }
  }

  return {};
}

function buildLineSnippet(raw: string, line: number, column: number): string {
  const lines = raw.split(/\r?\n/);
  const idx = Math.max(0, Math.min(lines.length - 1, line - 1));
  const targetLine = lines[idx] ?? "";
  const caretPad = " ".repeat(Math.max(0, column - 1));
  return `${line} | ${targetLine}\n${" ".repeat(String(line).length)} | ${caretPad}^`;
}

function renderDataErrorOverlay(params: {
  readonly input: RenderDataInput;
  readonly badge: string;
  readonly heading: string;
  readonly message: string;
  readonly dataAttr: string;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly snippet?: string | undefined;
}): string {
  const { input, badge, heading, message, dataAttr, line, column, snippet } = params;
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const escapedNonce = escapeHtml(input.nonce);
  const locationText =
    line !== undefined && column !== undefined ? ` (line ${line}, column ${column})` : "";
  const snippetHtml =
    snippet !== undefined && snippet.length > 0
      ? `<pre class="error-overlay-snippet"><code>${escapeHtml(snippet)}</code></pre>`
      : "";
  const emitPayload = serializeJsonForScript({
    message,
    source: input.entrypoint,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
  });

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)} — ${escapeHtml(badge)}</title>
  <style>${DATA_THEME_CSS}
  body { overflow: auto; padding: 16px; }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <main class="error-overlay" role="alert" ${dataAttr}="true">
    <span class="error-overlay-badge">${escapeHtml(badge)}</span>
    <h1 class="error-overlay-title">${escapeHtml(heading)}${escapeHtml(locationText)}</h1>
    <p class="error-overlay-message">${escapeHtml(message)}</p>
    ${snippetHtml}
  </main>
  <script nonce="${escapedNonce}">
  (function () {
    var payload = ${emitPayload};
    if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
      window.__artiBridge.emitError(payload.message, {
        source: payload.source,
        line: payload.line,
        column: payload.column
      });
    }
  })();
  </script>
</body>
</html>`;
}

export function renderCsvArtifact(input: RenderDataInput): string {
  const parsed = parseCsv(input.content);
  const stats = inferCsvColumnStats(parsed.rows, parsed.headers);
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const escapedNonce = escapeHtml(input.nonce);
  const baseFilename = input.entrypoint.replace(/\.[^.]+$/, "") || "data";

  const warningBannerHtml =
    parsed.warnings.length > 0
      ? `<div class="warn-banner" role="status" data-arti-csv-warnings="true">
          <strong>CSV parse warnings (${parsed.warnings.length}):</strong>
          <ul>${parsed.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>
        </div>`
      : "";

  const statsCardsHtml = stats
    .map((col) => {
      const numericDetails =
        col.type === "number"
          ? `<div class="stat-metric"><span>Min</span><strong>${escapeHtml(formatStatNumber(col.min))}</strong></div>
             <div class="stat-metric"><span>Max</span><strong>${escapeHtml(formatStatNumber(col.max))}</strong></div>
             <div class="stat-metric"><span>Mean</span><strong>${escapeHtml(formatStatNumber(col.mean))}</strong></div>`
          : "";
      return `<article class="stat-card" data-column-name="${escapeHtml(col.name)}" data-column-type="${escapeHtml(col.type)}">
        <div class="stat-card-head">
          <span class="stat-col-name">${escapeHtml(col.name)}</span>
          <span class="type-badge type-${escapeHtml(col.type)}">${escapeHtml(col.type)}</span>
        </div>
        <div class="stat-grid">
          <div class="stat-metric"><span>Rows</span><strong>${col.rowCount}</strong></div>
          <div class="stat-metric"><span>Non-null</span><strong>${col.nonNullCount}</strong></div>
          <div class="stat-metric"><span>Distinct</span><strong>${col.distinctCount}</strong></div>
          ${numericDetails}
        </div>
      </article>`;
    })
    .join("\n");

  const headerCellsHtml = parsed.headers
    .map((header, idx) => {
      const colStat = stats[idx];
      const colType = colStat ? colStat.type : "string";
      return `<th class="col-header" data-col-index="${idx}" tabindex="0" scope="col">
        <div class="col-header-inner">
          <span class="col-title">${escapeHtml(header)}</span>
          <span class="type-badge type-${escapeHtml(colType)}">${escapeHtml(colType)}</span>
          <span class="sort-indicator" aria-hidden="true"></span>
        </div>
      </th>`;
    })
    .join("");

  const embeddedPayload = serializeJsonForScript({
    delimiter: parsed.delimiter,
    headers: parsed.headers,
    rows: parsed.rows,
    stats,
    warnings: parsed.warnings,
    baseFilename,
  });

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)}</title>
  <style>${DATA_THEME_CSS}
  .warn-banner {
    background: var(--warn-bg);
    border-bottom: 1px solid var(--warn-border);
    color: var(--warn-text);
    padding: 8px 14px;
    font-size: 12px;
    flex-shrink: 0;
  }
  .warn-banner ul { margin: 4px 0 0 18px; padding: 0; }
  .stats-drawer {
    display: none;
    padding: 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    max-height: 240px;
    overflow-y: auto;
    flex-shrink: 0;
  }
  .stats-drawer.open { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 10px; }
  .stat-card {
    background: var(--surface-elevated);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 12px;
  }
  .stat-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 8px;
  }
  .stat-col-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .stat-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .stat-metric { display: flex; flex-direction: column; }
  .stat-metric span { font-size: 10px; color: var(--text-muted); text-transform: uppercase; }
  .stat-metric strong { font-size: 12px; font-variant-numeric: tabular-nums; }
  .type-badge {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    flex-shrink: 0;
  }
  .type-number { background: var(--type-num-bg); color: var(--type-num-fg); }
  .type-boolean { background: var(--type-bool-bg); color: var(--type-bool-fg); }
  .type-date { background: var(--type-date-bg); color: var(--type-date-fg); }
  .type-string { background: var(--type-str-bg); color: var(--type-str-fg); }
  .table-viewport {
    flex: 1;
    overflow: auto;
    position: relative;
    background: var(--bg);
  }
  .csv-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .csv-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 7px 10px;
    text-align: left;
    font-weight: 600;
    cursor: pointer;
    user-select: none;
    white-space: nowrap;
  }
  .csv-table thead th:hover { background: var(--surface-hover); }
  .col-header-inner { display: inline-flex; align-items: center; gap: 6px; }
  .sort-indicator { color: var(--accent); font-size: 11px; min-width: 10px; }
  .row-num-col {
    width: 56px;
    min-width: 48px;
    text-align: right;
    color: var(--text-muted);
    background: var(--surface);
    cursor: default;
  }
  .csv-table tbody td {
    height: 32px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    white-space: nowrap;
    max-width: 360px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .csv-table tbody tr:hover td { background: var(--surface-hover); }
  .csv-table tbody td.cell-num { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .spacer-row td { padding: 0; border: 0; height: 0; }
  .empty-state {
    padding: 32px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <header class="toolbar">
    <input type="search" id="csv-search" class="search-input" placeholder="Search rows..." aria-label="Search CSV rows" />
    <span class="meta-pill" id="row-count-pill">${parsed.rows.length} rows × ${parsed.headers.length} cols</span>
    <span class="meta-pill" data-csv-delimiter="${escapeHtml(parsed.delimiter)}">Delimiter: ${escapeHtml(formatDelimiterLabel(parsed.delimiter))}</span>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="toggle-stats" aria-pressed="false">Column Stats</button>
    <button type="button" class="btn" id="export-csv">Download CSV</button>
    <button type="button" class="btn" id="export-json">Download JSON</button>
  </header>
  ${warningBannerHtml}
  <section class="stats-drawer" id="stats-drawer" aria-label="Column summary statistics">
    ${statsCardsHtml}
  </section>
  <div class="table-viewport" id="csv-viewport" data-arti-csv-table="true">
    <table class="csv-table">
      <thead>
        <tr>
          <th class="row-num-col" scope="col">#</th>
          ${headerCellsHtml}
        </tr>
      </thead>
      <tbody id="csv-tbody"></tbody>
    </table>
    <div class="empty-state" id="csv-empty" hidden>No matching rows.</div>
  </div>
  <script nonce="${escapedNonce}">
  (function () {
    "use strict";
    var DATA = ${embeddedPayload};
    var ROW_HEIGHT = 32;
    var OVERSCAN = 15;

    var viewport = document.getElementById("csv-viewport");
    var tbody = document.getElementById("csv-tbody");
    var emptyEl = document.getElementById("csv-empty");
    var searchInput = document.getElementById("csv-search");
    var countPill = document.getElementById("row-count-pill");
    var statsDrawer = document.getElementById("stats-drawer");
    var statsBtn = document.getElementById("toggle-stats");

    var colTypes = DATA.stats.map(function (s) { return s.type; });
    var filteredIndices = [];
    for (var i = 0; i < DATA.rows.length; i++) {
      filteredIndices.push(i);
    }

    var sortCol = -1;
    var sortDir = 0; // 0 none, 1 asc, -1 desc
    var searchQuery = "";
    var rafPending = false;

    function rebuildIndices() {
      var q = searchQuery.trim().toLowerCase();
      var next = [];
      for (var r = 0; r < DATA.rows.length; r++) {
        var row = DATA.rows[r];
        if (!q) {
          next.push(r);
          continue;
        }
        var matched = false;
        for (var c = 0; c < row.length; c++) {
          if (String(row[c] || "").toLowerCase().indexOf(q) !== -1) {
            matched = true;
            break;
          }
        }
        if (matched) next.push(r);
      }

      if (sortCol >= 0 && sortDir !== 0) {
        var isNum = colTypes[sortCol] === "number";
        next.sort(function (aIdx, bIdx) {
          var aVal = String(DATA.rows[aIdx][sortCol] || "");
          var bVal = String(DATA.rows[bIdx][sortCol] || "");
          if (aVal === "" && bVal === "") return 0;
          if (aVal === "") return 1;
          if (bVal === "") return -1;
          if (isNum) {
            var aNum = Number(aVal);
            var bNum = Number(bVal);
            if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
              return (aNum - bNum) * sortDir;
            }
          }
          return aVal.localeCompare(bVal, undefined, { numeric: true, sensitivity: "base" }) * sortDir;
        });
      }

      filteredIndices = next;
      countPill.textContent = filteredIndices.length + " / " + DATA.rows.length + " rows × " + DATA.headers.length + " cols";
      viewport.scrollTop = 0;
      renderVisibleRows();
    }

    function renderVisibleRows() {
      rafPending = false;
      var total = filteredIndices.length;
      if (total === 0) {
        tbody.textContent = "";
        emptyEl.hidden = false;
        return;
      }
      emptyEl.hidden = true;

      var scrollTop = viewport.scrollTop || 0;
      var viewHeight = viewport.clientHeight || 480;
      var start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
      var visibleCount = Math.ceil(viewHeight / ROW_HEIGHT) + OVERSCAN * 2;
      var end = Math.min(total, start + visibleCount);

      var frag = document.createDocumentFragment();
      var colSpan = DATA.headers.length + 1;

      if (start > 0) {
        var topSpacer = document.createElement("tr");
        topSpacer.className = "spacer-row";
        var topTd = document.createElement("td");
        topTd.colSpan = colSpan;
        topTd.style.height = (start * ROW_HEIGHT) + "px";
        topSpacer.appendChild(topTd);
        frag.appendChild(topSpacer);
      }

      for (var i = start; i < end; i++) {
        var rowIdx = filteredIndices[i];
        var row = DATA.rows[rowIdx];
        var tr = document.createElement("tr");

        var numTd = document.createElement("td");
        numTd.className = "row-num-col";
        numTd.textContent = String(rowIdx + 1);
        tr.appendChild(numTd);

        for (var c = 0; c < DATA.headers.length; c++) {
          var td = document.createElement("td");
          if (colTypes[c] === "number") {
            td.className = "cell-num";
          }
          var cellVal = c < row.length && row[c] !== undefined ? String(row[c]) : "";
          td.textContent = cellVal;
          td.title = cellVal;
          tr.appendChild(td);
        }
        frag.appendChild(tr);
      }

      if (end < total) {
        var botSpacer = document.createElement("tr");
        botSpacer.className = "spacer-row";
        var botTd = document.createElement("td");
        botTd.colSpan = colSpan;
        botTd.style.height = ((total - end) * ROW_HEIGHT) + "px";
        botSpacer.appendChild(botTd);
        frag.appendChild(botSpacer);
      }

      tbody.textContent = "";
      tbody.appendChild(frag);
    }

    function scheduleRender() {
      if (rafPending) return;
      rafPending = true;
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(renderVisibleRows);
      } else {
        renderVisibleRows();
      }
    }

    viewport.addEventListener("scroll", scheduleRender, { passive: true });
    window.addEventListener("resize", scheduleRender);

    var searchTimer = 0;
    searchInput.addEventListener("input", function () {
      searchQuery = searchInput.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(rebuildIndices, 80);
    });

    var headerEls = document.querySelectorAll("th.col-header");
    function updateSortIndicators() {
      for (var i = 0; i < headerEls.length; i++) {
        var th = headerEls[i];
        var idx = Number(th.getAttribute("data-col-index"));
        var ind = th.querySelector(".sort-indicator");
        if (!ind) continue;
        if (idx === sortCol && sortDir === 1) {
          ind.textContent = "▲";
          th.setAttribute("aria-sort", "ascending");
        } else if (idx === sortCol && sortDir === -1) {
          ind.textContent = "▼";
          th.setAttribute("aria-sort", "descending");
        } else {
          ind.textContent = "";
          th.setAttribute("aria-sort", "none");
        }
      }
    }

    for (var h = 0; h < headerEls.length; h++) {
      (function (th) {
        function toggleSort() {
          var idx = Number(th.getAttribute("data-col-index"));
          if (sortCol !== idx) {
            sortCol = idx;
            sortDir = 1;
          } else if (sortDir === 1) {
            sortDir = -1;
          } else {
            sortCol = -1;
            sortDir = 0;
          }
          updateSortIndicators();
          rebuildIndices();
        }
        th.addEventListener("click", toggleSort);
        th.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleSort();
          }
        });
      })(headerEls[h]);
    }

    statsBtn.addEventListener("click", function () {
      var isOpen = statsDrawer.classList.toggle("open");
      statsBtn.setAttribute("aria-pressed", String(isOpen));
    });

    function csvEscapeCell(val, delim) {
      var s = String(val === undefined || val === null ? "" : val);
      if (s.indexOf(delim) !== -1 || s.indexOf('"') !== -1 || s.indexOf("\\n") !== -1 || s.indexOf("\\r") !== -1) {
        return '"' + s.replace(/"/g, '""') + '"';
      }
      return s;
    }

    function buildCsvExport() {
      var delim = DATA.delimiter || ",";
      var lines = [DATA.headers.map(function (h) { return csvEscapeCell(h, delim); }).join(delim)];
      for (var i = 0; i < filteredIndices.length; i++) {
        var row = DATA.rows[filteredIndices[i]];
        var cells = [];
        for (var c = 0; c < DATA.headers.length; c++) {
          cells.push(csvEscapeCell(row[c], delim));
        }
        lines.push(cells.join(delim));
      }
      return lines.join("\\n");
    }

    function buildJsonExport() {
      var out = [];
      for (var i = 0; i < filteredIndices.length; i++) {
        var row = DATA.rows[filteredIndices[i]];
        var obj = {};
        for (var c = 0; c < DATA.headers.length; c++) {
          obj[DATA.headers[c]] = c < row.length ? row[c] : "";
        }
        out.push(obj);
      }
      return JSON.stringify(out, null, 2);
    }

    function triggerDownload(content, mime, filename) {
      var blob = new Blob([content], { type: mime });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }

    document.getElementById("export-csv").addEventListener("click", function () {
      triggerDownload(buildCsvExport(), "text/csv;charset=utf-8", DATA.baseFilename + ".csv");
    });
    document.getElementById("export-json").addEventListener("click", function () {
      triggerDownload(buildJsonExport(), "application/json;charset=utf-8", DATA.baseFilename + ".json");
    });

    if (window.__artiBridge && typeof window.__artiBridge.setExporter === "function") {
      window.__artiBridge.setExporter(function (format) {
        if (format === "csv") return buildCsvExport();
        if (format === "json") return buildJsonExport();
        return null;
      });
    }

    renderVisibleRows();
  })();
  </script>
</body>
</html>`;
}

export function renderJsonArtifact(input: RenderDataInput): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.content);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid JSON syntax";
    const loc = extractJsonSyntaxLocation(input.content, message);
    return renderDataErrorOverlay({
      input,
      badge: "JSON Parse Error",
      heading: "Invalid JSON document",
      message,
      dataAttr: "data-arti-json-error",
      line: loc.line,
      column: loc.column,
      snippet: loc.snippet,
    });
  }

  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const escapedNonce = escapeHtml(input.nonce);
  const byteSize = Buffer.byteLength(input.content, "utf8");
  const isLargePayload = byteSize > 1_000_000;
  const defaultExpandDepth = isLargePayload ? 4 : 3;
  const rootSummary = Array.isArray(parsed)
    ? `Array (${parsed.length} items)`
    : parsed !== null && typeof parsed === "object"
      ? `Object (${Object.keys(parsed).length} keys)`
      : typeof parsed;
  const baseFilename = input.entrypoint.replace(/\.[^.]+$/, "") || "data";

  const embeddedPayload = serializeJsonForScript({
    data: parsed,
    defaultExpandDepth,
    isLargePayload,
    baseFilename,
  });

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)}</title>
  <style>${DATA_THEME_CSS}
  .json-container {
    flex: 1;
    overflow: auto;
    padding: 12px 16px 32px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px;
    line-height: 1.55;
  }
  .json-tree { list-style: none; margin: 0; padding: 0; }
  .json-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 2px 6px;
    border-radius: 4px;
    min-height: 24px;
  }
  .json-row:hover { background: var(--surface-hover); }
  .json-toggle {
    width: 16px;
    height: 16px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 10px;
    flex-shrink: 0;
  }
  .json-toggle-spacer { display: inline-block; width: 16px; flex-shrink: 0; }
  .json-key { color: var(--json-key); font-weight: 500; }
  .json-colon { color: var(--text-muted); margin-right: 4px; }
  .json-val-string { color: var(--json-string); word-break: break-word; }
  .json-val-number { color: var(--json-number); }
  .json-val-boolean { color: var(--json-boolean); font-weight: 600; }
  .json-val-null { color: var(--json-null); font-style: italic; }
  .json-meta { color: var(--text-muted); font-size: 12px; }
  .json-actions {
    margin-left: auto;
    display: inline-flex;
    gap: 4px;
    opacity: 0;
    transition: opacity 0.1s ease;
  }
  .json-row:hover .json-actions, .json-row:focus-within .json-actions { opacity: 1; }
  .mini-btn {
    border: 1px solid var(--border);
    background: var(--surface-elevated);
    color: var(--text-muted);
    border-radius: 4px;
    padding: 0 6px;
    font-size: 10px;
    cursor: pointer;
  }
  .mini-btn:hover { color: var(--text); border-color: var(--accent); }
  .json-raw {
    margin: 0;
    white-space: pre;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 13px;
    line-height: 1.5;
  }
  .json-status {
    padding: 6px 12px;
    font-size: 11px;
    color: var(--text-muted);
    background: var(--surface);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
  }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <header class="toolbar">
    <input type="search" id="json-search" class="search-input" placeholder="Filter keys, values, or $.path..." aria-label="Filter JSON tree" />
    <span class="meta-pill">${escapeHtml(rootSummary)}</span>
    <span class="meta-pill">${escapeHtml(formatByteSize(byteSize))}</span>
    <select id="depth-select" class="select-control" aria-label="Expand depth">
      <option value="1">Depth 1</option>
      <option value="2">Depth 2</option>
      <option value="3">Depth 3</option>
      <option value="4">Depth 4</option>
      <option value="all">All</option>
    </select>
    <button type="button" class="btn" id="expand-all">Expand All</button>
    <button type="button" class="btn" id="collapse-all">Collapse All</button>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="toggle-raw" aria-pressed="false">Raw JSON</button>
    <button type="button" class="btn" id="download-json">Download</button>
  </header>
  <main class="json-container" id="json-viewport" data-arti-json-tree="true">
    <div id="json-tree" class="json-tree" role="tree"></div>
    <pre id="json-raw" class="json-raw" hidden></pre>
  </main>
  <footer class="json-status" id="json-status">Ready</footer>
  <script nonce="${escapedNonce}">
  (function () {
    "use strict";
    var PAYLOAD = ${embeddedPayload};
    var ROOT = PAYLOAD.data;
    var MAX_RENDER_NODES = 1500;

    var treeEl = document.getElementById("json-tree");
    var rawEl = document.getElementById("json-raw");
    var statusEl = document.getElementById("json-status");
    var searchInput = document.getElementById("json-search");
    var depthSelect = document.getElementById("depth-select");
    var rawBtn = document.getElementById("toggle-raw");

    var expandedPaths = new Set();
    var currentFilter = "";
    var rawMode = false;
    var rawRendered = false;

    function isContainer(val) {
      return val !== null && typeof val === "object";
    }

    function formatChildPath(parentPath, key, isArray) {
      if (isArray) return parentPath + "[" + key + "]";
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return parentPath + "." + key;
      return parentPath + "[" + JSON.stringify(key) + "]";
    }

    function expandToDepth(node, path, depth, maxDepth) {
      if (!isContainer(node)) return;
      if (depth < maxDepth) {
        expandedPaths.add(path);
        if (Array.isArray(node)) {
          for (var i = 0; i < node.length; i++) {
            expandToDepth(node[i], formatChildPath(path, String(i), true), depth + 1, maxDepth);
          }
        } else {
          var keys = Object.keys(node);
          for (var k = 0; k < keys.length; k++) {
            expandToDepth(node[keys[k]], formatChildPath(path, keys[k], false), depth + 1, maxDepth);
          }
        }
      }
    }

    function resolveJsonPath(root, expr) {
      var trimmed = expr.trim();
      if (trimmed === "$") return [{ path: "$", key: "$", value: root }];
      if (trimmed.indexOf("$..") === 0) {
        var targetKey = trimmed.slice(3).trim();
        var found = [];
        function walk(node, path) {
          if (!isContainer(node)) return;
          if (Array.isArray(node)) {
            for (var i = 0; i < node.length; i++) {
              walk(node[i], formatChildPath(path, String(i), true));
            }
          } else {
            var keys = Object.keys(node);
            for (var k = 0; k < keys.length; k++) {
              var key = keys[k];
              var childPath = formatChildPath(path, key, false);
              if (key === targetKey) {
                found.push({ path: childPath, key: key, value: node[key] });
              }
              walk(node[key], childPath);
            }
          }
        }
        walk(root, "$");
        return found;
      }

      var tokenRe = /\\.([A-Za-z0-9_$-]+)|\\[(\\d+|"[^"]*"|'[^']*')\\]/g;
      var current = root;
      var curPath = "$";
      var lastKey = "$";
      var match = tokenRe.exec(trimmed);
      while (match !== null) {
        if (!isContainer(current)) return [];
        if (match[1] !== undefined) {
          var prop = match[1];
          if (!(prop in current)) return [];
          current = current[prop];
          curPath = formatChildPath(curPath, prop, false);
          lastKey = prop;
        } else if (match[2] !== undefined) {
          var rawToken = match[2];
          var idxKey = rawToken;
          if ((rawToken.startsWith('"') && rawToken.endsWith('"')) || (rawToken.startsWith("'") && rawToken.endsWith("'"))) {
            idxKey = rawToken.slice(1, -1);
          }
          if (Array.isArray(current)) {
            var numIdx = Number(idxKey);
            if (!Number.isInteger(numIdx) || numIdx < 0 || numIdx >= current.length) return [];
            current = current[numIdx];
            curPath = formatChildPath(curPath, String(numIdx), true);
            lastKey = "[" + numIdx + "]";
          } else {
            if (!(idxKey in current)) return [];
            current = current[idxKey];
            curPath = formatChildPath(curPath, idxKey, false);
            lastKey = idxKey;
          }
        }
        match = tokenRe.exec(trimmed);
      }
      return [{ path: curPath, key: lastKey, value: current }];
    }

    function flattenNodes(root, query) {
      var rows = [];
      var q = query.trim();

      if (q.startsWith("$")) {
        var matches = resolveJsonPath(root, q);
        for (var m = 0; m < matches.length && rows.length < MAX_RENDER_NODES; m++) {
          collectSubtree(matches[m].value, matches[m].path, matches[m].key, 0, rows);
        }
        return rows;
      }

      if (q.length > 0) {
        var lower = q.toLowerCase();
        function searchWalk(node, path, keyLabel, depth) {
          if (rows.length >= MAX_RENDER_NODES) return;
          var keyMatches = keyLabel.toLowerCase().indexOf(lower) !== -1;
          var valMatches = !isContainer(node) && String(node).toLowerCase().indexOf(lower) !== -1;
          if (keyMatches || valMatches) {
            rows.push({ path: path, key: keyLabel, value: node, depth: depth, expandable: false, expanded: false });
          }
          if (isContainer(node)) {
            if (Array.isArray(node)) {
              for (var i = 0; i < node.length && rows.length < MAX_RENDER_NODES; i++) {
                searchWalk(node[i], formatChildPath(path, String(i), true), "[" + i + "]", depth + 1);
              }
            } else {
              var keys = Object.keys(node);
              for (var k = 0; k < keys.length && rows.length < MAX_RENDER_NODES; k++) {
                searchWalk(node[keys[k]], formatChildPath(path, keys[k], false), keys[k], depth + 1);
              }
            }
          }
        }
        searchWalk(root, "$", "$", 0);
        return rows;
      }

      collectSubtree(root, "$", "$", 0, rows);
      return rows;
    }

    function collectSubtree(node, path, keyLabel, depth, rows) {
      if (rows.length >= MAX_RENDER_NODES) return;
      var container = isContainer(node);
      var expanded = container && expandedPaths.has(path);
      rows.push({ path: path, key: keyLabel, value: node, depth: depth, expandable: container, expanded: expanded });
      if (!expanded) return;

      if (Array.isArray(node)) {
        for (var i = 0; i < node.length && rows.length < MAX_RENDER_NODES; i++) {
          collectSubtree(node[i], formatChildPath(path, String(i), true), "[" + i + "]", depth + 1, rows);
        }
      } else {
        var keys = Object.keys(node);
        for (var k = 0; k < keys.length && rows.length < MAX_RENDER_NODES; k++) {
          collectSubtree(node[keys[k]], formatChildPath(path, keys[k], false), keys[k], depth + 1, rows);
        }
      }
    }

    function copyText(text, btn) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          var orig = btn.textContent;
          btn.textContent = "Copied";
          setTimeout(function () { btn.textContent = orig; }, 1200);
        }).catch(function () {});
      }
    }

    function renderTree() {
      var rows = flattenNodes(ROOT, currentFilter);
      var frag = document.createDocumentFragment();

      for (var i = 0; i < rows.length; i++) {
        (function (item) {
          var rowEl = document.createElement("div");
          rowEl.className = "json-row";
          rowEl.style.paddingLeft = (item.depth * 18 + 6) + "px";

          if (item.expandable) {
            var toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "json-toggle";
            toggleBtn.textContent = item.expanded ? "▼" : "▶";
            toggleBtn.setAttribute("aria-label", item.expanded ? "Collapse" : "Expand");
            toggleBtn.addEventListener("click", function () {
              if (expandedPaths.has(item.path)) {
                expandedPaths.delete(item.path);
              } else {
                expandedPaths.add(item.path);
              }
              renderTree();
            });
            rowEl.appendChild(toggleBtn);
          } else {
            var spacer = document.createElement("span");
            spacer.className = "json-toggle-spacer";
            rowEl.appendChild(spacer);
          }

          var keySpan = document.createElement("span");
          keySpan.className = "json-key";
          keySpan.textContent = item.key;
          rowEl.appendChild(keySpan);

          var colon = document.createElement("span");
          colon.className = "json-colon";
          colon.textContent = ":";
          rowEl.appendChild(colon);

          var valSpan = document.createElement("span");
          if (Array.isArray(item.value)) {
            valSpan.className = "json-meta";
            valSpan.textContent = "[ " + item.value.length + (item.value.length === 1 ? " item ]" : " items ]");
          } else if (item.value !== null && typeof item.value === "object") {
            var count = Object.keys(item.value).length;
            valSpan.className = "json-meta";
            valSpan.textContent = "{ " + count + (count === 1 ? " key }" : " keys }");
          } else if (typeof item.value === "string") {
            valSpan.className = "json-val-string";
            valSpan.textContent = JSON.stringify(item.value);
          } else if (typeof item.value === "number") {
            valSpan.className = "json-val-number";
            valSpan.textContent = String(item.value);
          } else if (typeof item.value === "boolean") {
            valSpan.className = "json-val-boolean";
            valSpan.textContent = String(item.value);
          } else {
            valSpan.className = "json-val-null";
            valSpan.textContent = "null";
          }
          rowEl.appendChild(valSpan);

          var actions = document.createElement("span");
          actions.className = "json-actions";

          var copyPathBtn = document.createElement("button");
          copyPathBtn.type = "button";
          copyPathBtn.className = "mini-btn";
          copyPathBtn.textContent = "Copy path";
          copyPathBtn.addEventListener("click", function () { copyText(item.path, copyPathBtn); });
          actions.appendChild(copyPathBtn);

          var copyValBtn = document.createElement("button");
          copyValBtn.type = "button";
          copyValBtn.className = "mini-btn";
          copyValBtn.textContent = "Copy value";
          copyValBtn.addEventListener("click", function () {
            copyText(JSON.stringify(item.value, null, 2), copyValBtn);
          });
          actions.appendChild(copyValBtn);

          rowEl.appendChild(actions);
          frag.appendChild(rowEl);
        })(rows[i]);
      }

      treeEl.textContent = "";
      treeEl.appendChild(frag);
      statusEl.textContent =
        rows.length >= MAX_RENDER_NODES
          ? "Showing first " + MAX_RENDER_NODES + " nodes (use filter or collapse branches to narrow view)"
          : "Showing " + rows.length + " visible " + (rows.length === 1 ? "node" : "nodes") + (PAYLOAD.isLargePayload ? " • Large payload auto-collapsed past depth 4" : "");
    }

    expandToDepth(ROOT, "$", 0, PAYLOAD.defaultExpandDepth);
    depthSelect.value = String(PAYLOAD.defaultExpandDepth);
    renderTree();

    depthSelect.addEventListener("change", function () {
      expandedPaths.clear();
      var val = depthSelect.value;
      var maxDepth = val === "all" ? 32 : Number(val);
      expandToDepth(ROOT, "$", 0, maxDepth);
      renderTree();
    });

    document.getElementById("expand-all").addEventListener("click", function () {
      expandedPaths.clear();
      expandToDepth(ROOT, "$", 0, PAYLOAD.isLargePayload ? 4 : 32);
      renderTree();
    });

    document.getElementById("collapse-all").addEventListener("click", function () {
      expandedPaths.clear();
      renderTree();
    });

    var filterTimer = 0;
    searchInput.addEventListener("input", function () {
      currentFilter = searchInput.value;
      clearTimeout(filterTimer);
      filterTimer = setTimeout(renderTree, 80);
    });

    rawBtn.addEventListener("click", function () {
      rawMode = !rawMode;
      rawBtn.setAttribute("aria-pressed", String(rawMode));
      if (rawMode && !rawRendered) {
        rawEl.textContent = JSON.stringify(ROOT, null, 2);
        rawRendered = true;
      }
      treeEl.hidden = rawMode;
      rawEl.hidden = !rawMode;
    });

    document.getElementById("download-json").addEventListener("click", function () {
      var formatted = JSON.stringify(ROOT, null, 2);
      var blob = new Blob([formatted], { type: "application/json;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = PAYLOAD.baseFilename + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });

    if (window.__artiBridge && typeof window.__artiBridge.setExporter === "function") {
      window.__artiBridge.setExporter(function (format) {
        return format === "json" ? JSON.stringify(ROOT, null, 2) : null;
      });
    }
  })();
  </script>
</body>
</html>`;
}

export function renderVegaLiteArtifact(input: RenderDataInput): string {
  const validation = validateVegaLiteSpec(input.content, { allowExternalData: false });
  if (!validation.ok) {
    return renderDataErrorOverlay({
      input,
      badge: "Vega-Lite Validation Error",
      heading: "Invalid Vega-Lite specification",
      message: validation.error,
      dataAttr: "data-arti-vega-error",
    });
  }

  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
  });
  const theme = input.initialTheme === "dark" ? "dark" : "light";
  const escapedNonce = escapeHtml(input.nonce);
  const baseFilename = input.entrypoint.replace(/(\.vl)?\.json$/i, "") || "chart";
  const embeddedSpec = serializeJsonForScript(validation.spec);
  const serializedFilename = serializeJsonForScript(baseFilename);

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)}</title>
  <style>${DATA_THEME_CSS}
  .chart-viewport {
    flex: 1;
    overflow: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .vega-stage {
    width: 100%;
    max-width: 1080px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .vega-stage .vega-embed { width: 100%; }
  .runtime-error {
    display: none;
    max-width: 560px;
    width: 100%;
    background: var(--danger-bg);
    border: 1px solid var(--danger-border);
    border-radius: 10px;
    padding: 16px 20px;
  }
  .runtime-error.visible { display: block; }
  .runtime-error h2 { margin: 0 0 6px 0; font-size: 15px; color: var(--danger-text); }
  .runtime-error pre {
    margin: 0;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <header class="toolbar">
    <span class="meta-pill">Vega-Lite v5</span>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="export-svg">Export SVG</button>
    <button type="button" class="btn" id="export-png">Export PNG</button>
  </header>
  <main class="chart-viewport">
    <div id="vega-stage" class="vega-stage" data-arti-vega-chart="true"></div>
    <div id="vega-runtime-error" class="runtime-error" role="alert">
      <h2>Chart Render Error</h2>
      <pre id="vega-runtime-error-msg"></pre>
    </div>
  </main>
  <script type="module" nonce="${escapedNonce}">
    const SPEC = ${embeddedSpec};
    const BASE_FILENAME = ${serializedFilename};
    const stage = document.getElementById("vega-stage");
    const errorBox = document.getElementById("vega-runtime-error");
    const errorMsg = document.getElementById("vega-runtime-error-msg");

    let activeView = null;
    let embedFn = null;

    function buildThemeConfig(theme) {
      const dark = theme === "dark";
      const textColor = dark ? "#e6edf3" : "#1f2328";
      const mutedColor = dark ? "#8b949e" : "#656d76";
      const gridColor = dark ? "#30363d" : "#d0d7de";
      const bgColor = dark ? "#0d1117" : "#ffffff";
      return {
        background: bgColor,
        title: { color: textColor, subtitleColor: mutedColor },
        axis: {
          domainColor: gridColor,
          gridColor: gridColor,
          tickColor: gridColor,
          labelColor: mutedColor,
          titleColor: textColor
        },
        legend: { labelColor: textColor, titleColor: textColor },
        header: { labelColor: textColor, titleColor: textColor },
        view: { stroke: gridColor }
      };
    }

    function showError(err) {
      const msg = err instanceof Error ? err.message : String(err || "Failed to render Vega-Lite chart");
      stage.textContent = "";
      errorMsg.textContent = msg;
      errorBox.classList.add("visible");
      if (window.__artiBridge && typeof window.__artiBridge.emitError === "function") {
        window.__artiBridge.emitError(msg);
      }
    }

    function triggerDownload(href, filename, isBlobUrl) {
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (isBlobUrl) {
        setTimeout(() => URL.revokeObjectURL(href), 1000);
      }
    }

    async function renderChart(theme) {
      try {
        if (!embedFn) {
          const mod = await import("https://cdn.jsdelivr.net/npm/vega-embed@6/+esm");
          embedFn = mod.default || mod;
        }
        const responsiveSpec = Object.assign({}, SPEC);
        if (responsiveSpec.width === undefined && !responsiveSpec.hconcat && !responsiveSpec.vconcat && !responsiveSpec.concat && !responsiveSpec.facet && !responsiveSpec.repeat) {
          responsiveSpec.width = "container";
        }
        const result = await embedFn(stage, responsiveSpec, {
          actions: false,
          renderer: "svg",
          config: buildThemeConfig(theme)
        });
        activeView = result && result.view ? result.view : null;
        errorBox.classList.remove("visible");
      } catch (err) {
        showError(err);
      }
    }

    document.getElementById("export-svg").addEventListener("click", async () => {
      if (!activeView) return;
      try {
        const svg = await activeView.toSVG();
        const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
        triggerDownload(URL.createObjectURL(blob), BASE_FILENAME + ".svg", true);
      } catch (err) {
        showError(err);
      }
    });

    document.getElementById("export-png").addEventListener("click", async () => {
      if (!activeView) return;
      try {
        const pngUrl = await activeView.toImageURL("png");
        triggerDownload(pngUrl, BASE_FILENAME + ".png", false);
      } catch (err) {
        showError(err);
      }
    });

    if (window.__artiBridge && typeof window.__artiBridge.setExporter === "function") {
      window.__artiBridge.setExporter(async (format) => {
        if (!activeView) return null;
        if (format === "svg") return activeView.toSVG();
        if (format === "png") return activeView.toImageURL("png");
        return null;
      });
    }

    const initialTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
    await renderChart(initialTheme);

    window.addEventListener("arti:theme-change", (event) => {
      const nextTheme = event && event.detail && event.detail.theme === "dark" ? "dark" : "light";
      void renderChart(nextTheme);
    });
  </script>
</body>
</html>`;
}
