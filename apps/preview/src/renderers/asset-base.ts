import { escapeHtml } from "./sanitize.js";

export interface AssetBaseInput {
  readonly assetBaseUrl?: string | undefined;
  readonly assetPaths?: readonly string[] | undefined;
  readonly nonce: string;
}

export function normalizeAssetBaseUrl(assetBaseUrl: string): string {
  const trimmed = assetBaseUrl.trim();
  if (!trimmed) {
    return "/";
  }
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function hasAssets(input: AssetBaseInput): boolean {
  return input.assetBaseUrl !== undefined && (input.assetPaths?.length ?? 0) > 0;
}

/**
 * With a <base>, `<a href="#x">` points at the base URL instead of this document. This handles those
 * clicks in place. It listens on the document in the bubble phase so that an artifact's own handler
 * runs first and can call preventDefault().
 */
const HASH_LINK_SCRIPT = `(function () {
  "use strict";
  document.addEventListener("click", function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var origin = event.target && event.target.closest ? event.target : null;
    var link = origin ? origin.closest('a[href^="#"]') : null;
    if (!link) return;
    event.preventDefault();
    var fragment = link.getAttribute("href").slice(1);
    var id = fragment;
    try { id = decodeURIComponent(fragment); } catch (_err) {}
    window.location.hash = fragment;
    var target = id
      ? document.getElementById(fragment) || document.getElementById(id) || document.getElementsByName(id)[0]
      : null;
    if (target) {
      target.scrollIntoView();
    } else if (id === "" || id.toLowerCase() === "top") {
      window.scrollTo(0, 0);
    }
  });
})();`;

/**
 * Head markup that makes relative URLs resolve to the version's assets, or "" when it has none.
 * It must come before any artifact content: the first <base> in a document wins.
 */
export function buildAssetBaseTags(input: AssetBaseInput): string {
  if (input.assetBaseUrl === undefined || !hasAssets(input)) {
    return "";
  }
  const href = escapeHtml(normalizeAssetBaseUrl(input.assetBaseUrl));
  return `\n  <base href="${href}" />\n  <script nonce="${escapeHtml(input.nonce)}">${HASH_LINK_SCRIPT}</script>`;
}
