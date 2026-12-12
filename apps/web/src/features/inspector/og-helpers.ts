import { MIME_REGISTRY } from "@arti/shared";

export interface OgMetaTag {
  readonly attr: "property" | "name";
  readonly key: string;
  readonly content: string;
}

export interface BuildOgMetaTagsInput {
  readonly title: string;
  readonly description?: string | null | undefined;
  readonly thumbnailUrl?: string | null | undefined;
  readonly pageUrl?: string | null | undefined;
}

const DEFAULT_DESCRIPTION = "Interactive artifact built and shared on Arti.";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncate(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function buildOgMetaTags(input: BuildOgMetaTagsInput): OgMetaTag[] {
  const cleanTitle = input.title.trim() || "Arti Artifact";
  const cleanDescription =
    input.description !== undefined &&
    input.description !== null &&
    input.description.trim().length > 0
      ? input.description.trim()
      : DEFAULT_DESCRIPTION;

  const tags: OgMetaTag[] = [
    { attr: "property", key: "og:type", content: "website" },
    { attr: "property", key: "og:title", content: cleanTitle },
    { attr: "property", key: "og:description", content: cleanDescription },
    { attr: "name", key: "twitter:card", content: "summary_large_image" },
    { attr: "name", key: "twitter:title", content: cleanTitle },
    { attr: "name", key: "twitter:description", content: cleanDescription },
  ];

  if (
    input.thumbnailUrl !== undefined &&
    input.thumbnailUrl !== null &&
    input.thumbnailUrl.trim().length > 0
  ) {
    const image = input.thumbnailUrl.trim();
    tags.push(
      { attr: "property", key: "og:image", content: image },
      { attr: "name", key: "twitter:image", content: image },
    );
  }

  if (input.pageUrl !== undefined && input.pageUrl !== null && input.pageUrl.trim().length > 0) {
    tags.push({ attr: "property", key: "og:url", content: input.pageUrl.trim() });
  }

  return tags;
}

export function applyOgMetaTags(
  doc: Document,
  pageTitle: string,
  tags: readonly OgMetaTag[],
): () => void {
  const previousTitle = doc.title;
  doc.title = pageTitle;

  const modified: Array<{
    readonly el: HTMLMetaElement;
    readonly created: boolean;
    readonly previousContent: string | null;
  }> = [];

  for (const tag of tags) {
    const selector = `meta[${tag.attr}="${tag.key}"]`;
    const existing = doc.head.querySelector<HTMLMetaElement>(selector);
    if (existing !== null) {
      const previousContent = existing.getAttribute("content");
      existing.setAttribute("content", tag.content);
      modified.push({ el: existing, created: false, previousContent });
    } else {
      const el = doc.createElement("meta");
      el.setAttribute(tag.attr, tag.key);
      el.setAttribute("content", tag.content);
      doc.head.appendChild(el);
      modified.push({ el, created: true, previousContent: null });
    }
  }

  return () => {
    doc.title = previousTitle;
    for (const entry of modified) {
      if (entry.created) {
        entry.el.remove();
      } else if (entry.previousContent !== null) {
        entry.el.setAttribute("content", entry.previousContent);
      }
    }
  };
}

function accentForMimeType(mimeType: string): { readonly bg: string; readonly accent: string } {
  if (mimeType.includes("react")) {
    return { bg: "#0f172a", accent: "#38bdf8" };
  }
  if (mimeType.includes("mermaid")) {
    return { bg: "#111827", accent: "#a855f7" };
  }
  if (mimeType.includes("svg")) {
    return { bg: "#18181b", accent: "#f59e0b" };
  }
  if (mimeType.includes("markdown")) {
    return { bg: "#09090b", accent: "#22c55e" };
  }
  if (mimeType.includes("html")) {
    return { bg: "#0f172a", accent: "#f97316" };
  }
  return { bg: "#0f172a", accent: "#6366f1" };
}

export function buildPlaceholderThumbnailSvg(title: string, mimeType: string): string {
  const safeTitle = escapeXml(truncate(title || "Untitled Artifact", 54));
  const mimeLabel =
    mimeType in MIME_REGISTRY
      ? MIME_REGISTRY[mimeType as keyof typeof MIME_REGISTRY].label
      : mimeType;
  const safeMime = escapeXml(truncate(mimeLabel, 32));
  const { bg, accent } = accentForMimeType(mimeType);

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="',
    safeTitle,
    '">',
    "<defs>",
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="#020617"/></linearGradient>`,
    `<linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${accent}"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient>`,
    "</defs>",
    '<rect width="1200" height="630" fill="url(#bg)"/>',
    '<rect x="64" y="64" width="1072" height="502" rx="24" fill="#0b1120" stroke="#1e293b" stroke-width="2"/>',
    '<rect x="64" y="64" width="1072" height="8" rx="4" fill="url(#bar)"/>',
    `<rect x="112" y="132" width="220" height="40" rx="20" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.45"/>`,
    `<text x="222" y="158" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="18" font-weight="600" fill="${accent}">${safeMime}</text>`,
    `<text x="112" y="300" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="52" font-weight="700" fill="#f8fafc">${safeTitle}</text>`,
    '<text x="112" y="510" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" font-size="22" font-weight="600" fill="#94a3b8">Arti — Artifact Platform</text>',
    "</svg>",
  ].join("");
}
