import { parseSlidesDeck } from "@arti/shared";
import { Marked } from "marked";
import { buildAssetBaseTags, hasAssets } from "./asset-base.js";
import { buildBridgeScript } from "./bridge-script.js";
import { escapeHtml, sanitizeHtmlFragment } from "./sanitize.js";

export interface RenderSlidesInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly entrypoint: string;
  readonly content: string;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly assetBaseUrl?: string | undefined;
  readonly assetPaths?: readonly string[] | undefined;
  readonly initialTheme?: "light" | "dark" | undefined;
}

const slideMarkdown = new Marked({
  gfm: true,
  breaks: false,
});

function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/<\/script/gi, "<\\/script")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function renderSlideMarkdown(markdown: string): string {
  const parsed = slideMarkdown.parse(markdown, { async: false });
  return sanitizeHtmlFragment(typeof parsed === "string" ? parsed : "");
}

export function renderSlidesArtifact(input: RenderSlidesInput): string {
  const deck = parseSlidesDeck(input.content);
  const bridge = buildBridgeScript({
    targetOrigin: input.targetOrigin,
    allowedOrigins: input.allowedOrigins,
    artifactId: input.artifactId,
    versionNumber: input.versionNumber,
    stripAssetBaseOnExport: hasAssets(input),
  });

  const theme = input.initialTheme ?? deck.frontmatter.theme ?? "light";
  const aspectRatio = deck.frontmatter.aspectRatio;
  const paginate = deck.frontmatter.paginate;
  const deckTitle = deck.frontmatter.title ?? input.title;
  const escapedNonce = escapeHtml(input.nonce);
  const totalSlides = deck.slides.length;
  const baseWidth = aspectRatio === "4:3" ? 1024 : 1280;
  const baseHeight = aspectRatio === "4:3" ? 768 : 720;

  const slidesHtml = deck.slides
    .map((slide, idx) => {
      const bodyHtml = renderSlideMarkdown(slide.markdown);
      const isActive = idx === 0 ? " active" : "";
      const pageNumHtml = paginate
        ? `<footer class="slide-page-num">${idx + 1} / ${totalSlides}</footer>`
        : "";
      return `<section class="slide${isActive}" data-slide-index="${slide.index}" aria-hidden="${idx === 0 ? "false" : "true"}">
        <div class="slide-inner prose">${bodyHtml}</div>
        ${pageNumHtml}
      </section>`;
    })
    .join("\n");

  const overviewCardsHtml = deck.slides
    .map((slide, idx) => {
      const bodyHtml = renderSlideMarkdown(slide.markdown);
      const isActive = idx === 0 ? " active" : "";
      return `<button type="button" class="overview-card${isActive}" data-goto-slide="${idx}" aria-label="Go to slide ${idx + 1}">
        <span class="overview-num">${idx + 1}</span>
        <div class="overview-thumb prose">${bodyHtml}</div>
      </button>`;
    })
    .join("\n");

  const notesList = deck.slides.map((slide) => slide.notes ?? "");
  const embeddedMeta = serializeJsonForScript({
    totalSlides,
    notes: notesList,
    baseWidth,
    baseHeight,
    aspectRatio,
    paginate,
  });

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />${buildAssetBaseTags(input)}
  <title>${escapeHtml(deckTitle)}</title>
  <style>
  :root, :root[data-theme="light"] {
    --bg: #eef1f5;
    --slide-bg: #ffffff;
    --surface: #f6f8fa;
    --surface-elevated: #ffffff;
    --border: #d0d7de;
    --text: #1f2328;
    --text-muted: #656d76;
    --accent: #0969da;
    --accent-soft: rgba(9, 105, 218, 0.12);
    --code-bg: #f6f8fa;
    --shadow: 0 12px 32px rgba(15, 23, 42, 0.12);
  }
  :root[data-theme="dark"] {
    --bg: #080b10;
    --slide-bg: #0d1117;
    --surface: #161b22;
    --surface-elevated: #1c2128;
    --border: #30363d;
    --text: #e6edf3;
    --text-muted: #8b949e;
    --accent: #58a6ff;
    --accent-soft: rgba(88, 166, 255, 0.16);
    --code-bg: #161b22;
    --shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  body {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  .slides-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    flex-shrink: 0;
  }
  .deck-title {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toolbar-spacer { flex: 1; }
  .slide-counter {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    min-width: 56px;
    text-align: center;
  }
  .btn {
    background: var(--surface-elevated);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .btn:hover { border-color: var(--accent); }
  .btn[aria-pressed="true"] {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }
  .stage-viewport {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 20px;
  }
  .slide-frame {
    position: relative;
    width: ${baseWidth}px;
    height: ${baseHeight}px;
    transform-origin: center center;
    flex-shrink: 0;
  }
  .slide {
    display: none;
    position: absolute;
    inset: 0;
    background: var(--slide-bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: var(--shadow);
    padding: 56px 68px;
    overflow: auto;
    flex-direction: column;
    justify-content: center;
  }
  .slide.active { display: flex; }
  .slide-inner { width: 100%; font-size: 26px; line-height: 1.45; }
  .slide-page-num {
    position: absolute;
    right: 28px;
    bottom: 20px;
    font-size: 15px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .prose h1 { font-size: 2.1em; margin: 0 0 0.45em 0; line-height: 1.15; }
  .prose h2 { font-size: 1.55em; margin: 0 0 0.45em 0; line-height: 1.2; }
  .prose h3 { font-size: 1.25em; margin: 0 0 0.4em 0; }
  .prose p { margin: 0 0 0.75em 0; }
  .prose ul, .prose ol { margin: 0 0 0.75em 0; padding-left: 1.3em; }
  .prose li { margin-bottom: 0.3em; }
  .prose a { color: var(--accent); }
  .prose blockquote {
    margin: 0 0 0.8em 0;
    padding: 0.2em 1em;
    border-left: 4px solid var(--accent);
    color: var(--text-muted);
  }
  .prose code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.82em;
    background: var(--code-bg);
    padding: 0.12em 0.32em;
    border-radius: 4px;
  }
  .prose pre {
    background: var(--code-bg);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px 20px;
    overflow-x: auto;
    margin: 0 0 0.9em 0;
  }
  .prose pre code { background: transparent; padding: 0; font-size: 0.72em; }
  .prose table { width: 100%; border-collapse: collapse; margin: 0 0 0.9em 0; font-size: 0.78em; }
  .prose th, .prose td { border: 1px solid var(--border); padding: 8px 12px; text-align: left; }
  .prose th { background: var(--surface); }
  .prose img { max-width: 100%; max-height: 460px; height: auto; border-radius: 6px; }
  .notes-drawer {
    display: none;
    padding: 12px 18px;
    background: var(--surface);
    border-top: 1px solid var(--border);
    max-height: 180px;
    overflow-y: auto;
    flex-shrink: 0;
  }
  .notes-drawer.open { display: block; }
  .notes-label {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    margin-bottom: 4px;
  }
  .notes-body {
    margin: 0;
    font-size: 13px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .progress-track {
    height: 4px;
    width: 100%;
    background: var(--border);
    flex-shrink: 0;
  }
  .progress-fill {
    height: 100%;
    background: var(--accent);
    width: ${totalSlides > 0 ? (100 / totalSlides).toFixed(2) : "100"}%;
    transition: width 0.18s ease;
  }
  .overview-overlay {
    display: none;
    position: fixed;
    inset: 44px 0 4px 0;
    z-index: 20;
    background: var(--bg);
    padding: 20px;
    overflow-y: auto;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 16px;
    align-content: start;
  }
  .overview-overlay.open { display: grid; }
  .overview-card {
    position: relative;
    display: flex;
    flex-direction: column;
    text-align: left;
    background: var(--slide-bg);
    color: var(--text);
    border: 2px solid var(--border);
    border-radius: 8px;
    padding: 14px;
    aspect-ratio: ${aspectRatio === "4:3" ? "4 / 3" : "16 / 9"};
    overflow: hidden;
    cursor: pointer;
  }
  .overview-card:hover { border-color: var(--accent); }
  .overview-card.active { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
  .overview-num {
    position: absolute;
    top: 6px;
    right: 8px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
  }
  .overview-thumb {
    font-size: 11px;
    line-height: 1.35;
    overflow: hidden;
    pointer-events: none;
  }
  @media print {
    @page { margin: 0; }
    html, body { height: auto; overflow: visible; background: #ffffff; }
    .slides-toolbar, .notes-drawer, .progress-track, .overview-overlay { display: none !important; }
    .stage-viewport { display: block; padding: 0; overflow: visible; }
    .slide-frame { width: 100% !important; height: auto !important; transform: none !important; }
    .slide {
      display: flex !important;
      position: relative !important;
      width: 100%;
      min-height: 100vh;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      page-break-after: always;
      break-after: page;
    }
    .slide:last-child {
      page-break-after: auto;
      break-after: auto;
    }
  }
  </style>
  <script nonce="${escapedNonce}">${bridge}</script>
</head>
<body>
  <header class="slides-toolbar">
    <span class="deck-title">${escapeHtml(deckTitle)}</span>
    <span class="toolbar-spacer"></span>
    <button type="button" class="btn" id="btn-prev" title="Previous slide (Left)">Prev</button>
    <span class="slide-counter" id="slide-counter">1 / ${totalSlides}</span>
    <button type="button" class="btn" id="btn-next" title="Next slide (Right / Space)">Next</button>
    <button type="button" class="btn" id="btn-overview" aria-pressed="false" title="Overview grid (O)">Overview (O)</button>
    <button type="button" class="btn" id="btn-notes" aria-pressed="false" title="Speaker notes (S)">Notes (S)</button>
    <button type="button" class="btn" id="btn-fullscreen" title="Fullscreen (F)">Fullscreen (F)</button>
  </header>
  <main class="stage-viewport" id="slides-viewport" data-arti-slides-deck="true" data-aspect-ratio="${escapeHtml(aspectRatio)}">
    <div class="slide-frame" id="slide-frame">
      ${slidesHtml}
    </div>
  </main>
  <aside class="notes-drawer" id="notes-drawer" aria-label="Speaker notes">
    <div class="notes-label">Speaker Notes</div>
    <p class="notes-body" id="notes-body"></p>
  </aside>
  <div class="progress-track" aria-hidden="true">
    <div class="progress-fill" id="slides-progress-bar"></div>
  </div>
  <div class="overview-overlay" id="overview-grid" role="dialog" aria-label="Slide overview">
    ${overviewCardsHtml}
  </div>
  <script nonce="${escapedNonce}">
  (function () {
    "use strict";
    var DECK = ${embeddedMeta};
    var currentIndex = 0;
    var overviewOpen = false;
    var notesOpen = false;

    var viewport = document.getElementById("slides-viewport");
    var frame = document.getElementById("slide-frame");
    var slideEls = document.querySelectorAll(".slide");
    var counterEl = document.getElementById("slide-counter");
    var progressBar = document.getElementById("slides-progress-bar");
    var notesDrawer = document.getElementById("notes-drawer");
    var notesBody = document.getElementById("notes-body");
    var notesBtn = document.getElementById("btn-notes");
    var overviewGrid = document.getElementById("overview-grid");
    var overviewBtn = document.getElementById("btn-overview");
    var overviewCards = document.querySelectorAll(".overview-card");

    function updateScale() {
      var rect = viewport.getBoundingClientRect();
      var availW = Math.max(160, rect.width - 40);
      var availH = Math.max(120, rect.height - 40);
      var scale = Math.min(availW / DECK.baseWidth, availH / DECK.baseHeight, 1.25);
      frame.style.transform = "scale(" + scale.toFixed(4) + ")";
    }

    function goTo(idx) {
      if (DECK.totalSlides <= 0) return;
      currentIndex = Math.max(0, Math.min(DECK.totalSlides - 1, idx));
      for (var i = 0; i < slideEls.length; i++) {
        var isCurrent = i === currentIndex;
        slideEls[i].classList.toggle("active", isCurrent);
        slideEls[i].setAttribute("aria-hidden", isCurrent ? "false" : "true");
      }
      for (var j = 0; j < overviewCards.length; j++) {
        overviewCards[j].classList.toggle("active", j === currentIndex);
      }
      counterEl.textContent = (currentIndex + 1) + " / " + DECK.totalSlides;
      progressBar.style.width = (((currentIndex + 1) / DECK.totalSlides) * 100).toFixed(2) + "%";
      var noteText = DECK.notes[currentIndex] || "";
      notesBody.textContent = noteText.trim().length > 0 ? noteText : "No speaker notes for this slide.";
    }

    function toggleOverview(force) {
      overviewOpen = typeof force === "boolean" ? force : !overviewOpen;
      overviewGrid.classList.toggle("open", overviewOpen);
      overviewBtn.setAttribute("aria-pressed", String(overviewOpen));
    }

    function toggleNotes(force) {
      notesOpen = typeof force === "boolean" ? force : !notesOpen;
      notesDrawer.classList.toggle("open", notesOpen);
      notesBtn.setAttribute("aria-pressed", String(notesOpen));
      updateScale();
    }

    function toggleFullscreen() {
      if (!document.fullscreenElement) {
        if (document.documentElement && document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(function () {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(function () {});
      }
    }

    document.getElementById("btn-prev").addEventListener("click", function () { goTo(currentIndex - 1); });
    document.getElementById("btn-next").addEventListener("click", function () { goTo(currentIndex + 1); });
    overviewBtn.addEventListener("click", function () { toggleOverview(); });
    notesBtn.addEventListener("click", function () { toggleNotes(); });
    document.getElementById("btn-fullscreen").addEventListener("click", toggleFullscreen);

    for (var c = 0; c < overviewCards.length; c++) {
      (function (card) {
        card.addEventListener("click", function () {
          var target = Number(card.getAttribute("data-goto-slide"));
          if (Number.isInteger(target)) {
            goTo(target);
            toggleOverview(false);
          }
        });
      })(overviewCards[c]);
    }

    window.addEventListener("keydown", function (e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea") return;

      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        goTo(currentIndex + 1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        goTo(currentIndex - 1);
      } else if (e.key === "Home") {
        e.preventDefault();
        goTo(0);
      } else if (e.key === "End") {
        e.preventDefault();
        goTo(DECK.totalSlides - 1);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === "o" || e.key === "O") {
        e.preventDefault();
        toggleOverview();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        toggleNotes();
      } else if (e.key === "Escape") {
        if (overviewOpen) toggleOverview(false);
        else if (notesOpen) toggleNotes(false);
      }
    });

    window.addEventListener("resize", updateScale);
    goTo(0);
    updateScale();
  })();
  </script>
</body>
</html>`;
}
