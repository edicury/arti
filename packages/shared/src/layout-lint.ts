import type { ArtifactMimeType } from "./mime.js";

export type LayoutWarningCode = "GRID_WITH_SPACE_Y" | "SIBLING_MARGIN_TOP_WITH_GRID";

export interface LayoutWarning {
  readonly code: LayoutWarningCode;
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
}

const LAYOUT_CHECKED_MIMES = new Set<ArtifactMimeType>([
  "application/vnd.arti.react",
  "text/html",
  "text/mdx",
]);

const MARKUP_EXT_RE = /\.(?:tsx|jsx|html|htm|mdx)$/i;
const CSS_EXT_RE = /\.css$/i;

const CLASS_ATTR_RE = /\bclass(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*`([^`]*)`\s*\})/g;
const STYLE_TAG_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const CSS_RULE_RE = /([^{}@;]+)\{([^{}]*)\}/g;
const GRID_TOKEN_RE = /^(?:(?:sm|md|lg|xl|2xl):)?grid$/;
const SPACE_Y_TOKEN_RE = /^(?:(?:sm|md|lg|xl|2xl):)?space-y-(?!0(?:\b|$))/;
const NON_ZERO_MARGIN_TOP_RE =
  /\bmargin-top\s*:\s*(?!0(?:\s|;|!|$)|0(?:px|rem|em|%)(?:\s|;|!|$))[^;]+/i;
const USES_CSS_GRID_RE = /\bdisplay\s*:\s*grid\b|\bgrid-template-columns\s*:|\bgrid-cols-/i;

function indexToLineCol(
  source: string,
  index: number,
): { readonly line: number; readonly column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: index - lastNewline };
}

function scanCssForSiblingMarginTop(
  file: string,
  fullSource: string,
  cssText: string,
  cssOffset: number,
  out: LayoutWarning[],
): void {
  CSS_RULE_RE.lastIndex = 0;
  let match: RegExpExecArray | null = CSS_RULE_RE.exec(cssText);
  while (match !== null) {
    const rawSelector = match[1] ?? "";
    const declarations = match[2] ?? "";
    const selector = rawSelector.replace(/\/\*[\s\S]*?\*\//g, "").trim();

    if (selector.includes("+") && NON_ZERO_MARGIN_TOP_RE.test(declarations)) {
      const strippedDecls = declarations.replace(/\/\*[\s\S]*?\*\//g, "");
      if (NON_ZERO_MARGIN_TOP_RE.test(strippedDecls)) {
        const selectorOffset = cssOffset + match.index + rawSelector.indexOf(selector.slice(0, 1));
        const { line, column } = indexToLineCol(fullSource, Math.max(0, selectorOffset));
        out.push({
          code: "SIBLING_MARGIN_TOP_WITH_GRID",
          file,
          line,
          column,
          message: `CSS rule "${selector}" sets margin-top via a sibling combinator in an artifact that uses CSS Grid. When these elements are placed inside a grid, columns 2..N shift downward relative to column 1. Use a flex-column container with gap instead, or reset margin-top: 0 on grid children.`,
        });
      }
    }

    match = CSS_RULE_RE.exec(cssText);
  }
}

/**
 * Detect common CSS/Tailwind layout footguns that misalign multi-column grids.
 * Always returns non-blocking warnings so valid artifacts are never rejected.
 */
export function detectLayoutWarnings(
  files: Readonly<Record<string, string>>,
  mimeType: ArtifactMimeType,
): readonly LayoutWarning[] {
  if (!LAYOUT_CHECKED_MIMES.has(mimeType)) {
    return [];
  }

  const warnings: LayoutWarning[] = [];
  const entries = Object.entries(files);
  const artifactUsesGrid = entries.some(([, content]) => USES_CSS_GRID_RE.test(content));

  for (const [file, content] of entries) {
    if (MARKUP_EXT_RE.test(file)) {
      CLASS_ATTR_RE.lastIndex = 0;
      let match: RegExpExecArray | null = CLASS_ATTR_RE.exec(content);
      while (match !== null) {
        const classValue = match[1] ?? match[2] ?? match[3] ?? "";
        const tokens = classValue.trim().split(/\s+/).filter(Boolean);
        const hasGrid = tokens.some((t) => GRID_TOKEN_RE.test(t));
        const spaceYToken = tokens.find((t) => SPACE_Y_TOKEN_RE.test(t));
        if (hasGrid && spaceYToken !== undefined) {
          const { line, column } = indexToLineCol(content, match.index);
          warnings.push({
            code: "GRID_WITH_SPACE_Y",
            file,
            line,
            column,
            message: `Avoid combining "grid" with "${spaceYToken}" on the same element — sibling margins misalign multi-column grid items. Use "gap-*" (or "gap-x-* gap-y-*") instead.`,
          });
        }
        match = CLASS_ATTR_RE.exec(content);
      }

      if (artifactUsesGrid) {
        STYLE_TAG_RE.lastIndex = 0;
        let styleMatch: RegExpExecArray | null = STYLE_TAG_RE.exec(content);
        while (styleMatch !== null) {
          const cssBody = styleMatch[1] ?? "";
          const cssOffset = styleMatch.index + styleMatch[0].indexOf(cssBody);
          scanCssForSiblingMarginTop(file, content, cssBody, cssOffset, warnings);
          styleMatch = STYLE_TAG_RE.exec(content);
        }
      }
    } else if (CSS_EXT_RE.test(file) && artifactUsesGrid) {
      scanCssForSiblingMarginTop(file, content, content, 0, warnings);
    }
  }

  return warnings;
}
