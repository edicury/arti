/**
 * Query parameters forwarded from the Arti web host URL (`/s/:slug`, `/embed/:slugOrId`,
 * `/a/:id`) into the sandboxed preview iframe URL so interactive artifacts (such as
 * design-system mockups) can deep-link into live preview mode or specific scenarios.
 */
export const FORWARDED_PREVIEW_QUERY_PARAMS = [
  "preview",
  "scenario",
  "screen",
  "uiState",
  "mockupTheme",
  "viewport",
  "motion",
] as const;

export type ForwardedPreviewQueryParam = (typeof FORWARDED_PREVIEW_QUERY_PARAMS)[number];

/**
 * Returns true when the URL search string requests chromeless live preview mode
 * (`?preview=live`, `?preview=1`, or `?preview=true`).
 */
export function isLivePreviewSearch(sourceSearch: string): boolean {
  if (!sourceSearch) return false;
  const val = new URLSearchParams(sourceSearch).get("preview")?.trim().toLowerCase();
  return val === "live" || val === "1" || val === "true";
}

/**
 * Extracts supported deep-link query params from a `window.location.search` string
 * and appends them to the target URLSearchParams without overriding existing keys.
 */
export function appendForwardedPreviewParams(
  target: URLSearchParams,
  sourceSearch: string,
): URLSearchParams {
  if (!sourceSearch) return target;
  const source = new URLSearchParams(sourceSearch);
  for (const key of FORWARDED_PREVIEW_QUERY_PARAMS) {
    if (target.has(key)) continue;
    const value = source.get(key);
    if (value !== null && value.length > 0) {
      target.set(key, value);
    }
  }
  return target;
}
