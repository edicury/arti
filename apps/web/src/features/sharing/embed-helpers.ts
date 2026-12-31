export type EmbedTheme = "light" | "dark";
export type EmbedChrome = "none" | "minimal";

export interface BuildEmbedSnippetOptions {
  readonly webOrigin: string;
  readonly slug: string;
  readonly theme?: EmbedTheme | undefined;
  readonly chrome?: EmbedChrome | undefined;
  readonly height?: number | string | undefined;
}

export interface LineageParentInfo {
  readonly available?: boolean | undefined;
  readonly id?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly slug?: string | null | undefined;
  readonly versionNumber?: number | null | undefined;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildEmbedSnippet(options: BuildEmbedSnippetOptions): string {
  const normalizedOrigin = options.webOrigin.trim().replace(/\/+$/, "");
  const params = new URLSearchParams();
  if (options.theme !== undefined) {
    params.set("theme", options.theme);
  }
  if (options.chrome !== undefined) {
    params.set("chrome", options.chrome);
  }
  const query = params.toString();
  const basePath = `/embed/${encodeURIComponent(options.slug)}`;
  const src = `${normalizedOrigin}${basePath}${query.length > 0 ? `?${query}` : ""}`;
  const height = options.height !== undefined ? String(options.height) : "480";

  return `<iframe src="${escapeHtmlAttr(src)}" width="100%" height="${escapeHtmlAttr(height)}" style="border:0;border-radius:8px;overflow:hidden;" sandbox="allow-scripts allow-forms allow-downloads allow-popups" loading="lazy"></iframe>`;
}

export function formatLineageLabel(parent: LineageParentInfo | null | undefined): string {
  if (parent === null || parent === undefined || parent.available === false) {
    return "Forked from a private artifact";
  }

  const trimmedTitle = parent.title?.trim() ?? "";
  if (trimmedTitle.length === 0) {
    return "Forked from a private artifact";
  }

  if (
    parent.versionNumber !== undefined &&
    parent.versionNumber !== null &&
    Number.isFinite(parent.versionNumber) &&
    parent.versionNumber > 0
  ) {
    return `Forked from ${trimmedTitle} (v${parent.versionNumber})`;
  }

  return `Forked from ${trimmedTitle}`;
}
