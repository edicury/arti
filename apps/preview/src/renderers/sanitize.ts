/**
 * Pure TypeScript, zero-DOM-dependency HTML & SVG sanitizer for untrusted
 * preview artifacts.
 */

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const SVG_FORBIDDEN_PAIRED_TAGS = [
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "textarea",
  "button",
  "meta",
  "link",
  "base",
  "audio",
  "video",
] as const;

const HTML_FORBIDDEN_PAIRED_TAGS = [
  "script",
  "iframe",
  "object",
  "embed",
  "form",
  "applet",
  "base",
  "meta",
  "link",
  "style",
  "noscript",
  "template",
] as const;

const URL_ATTRIBUTES: ReadonlySet<string> = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
  "poster",
  "background",
  "data",
]);

const MAX_SANITIZE_PASSES = 10;

export function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Decodes numeric and common named HTML character references and removes
 * ASCII control characters / whitespace to normalize URLs before scheme checks.
 */
function normalizeForSchemeCheck(rawValue: string): string {
  const decoded = rawValue
    .replace(/&#x([0-9a-fA-F]+);?/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);?/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
    .replace(/&amp;/gi, "&");

  let cleaned = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    if (code > 0x20 && code !== 0x7f) {
      cleaned += decoded[i] ?? "";
    }
  }
  return cleaned.toLowerCase();
}

function isDangerousUrl(value: string): boolean {
  const normalized = normalizeForSchemeCheck(value);
  return (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:application/xhtml")
  );
}

function isDangerousStyle(value: string): boolean {
  const normalized = normalizeForSchemeCheck(value);
  return (
    normalized.includes("expression(") ||
    normalized.includes("javascript:") ||
    normalized.includes("vbscript:") ||
    normalized.includes("data:text/html") ||
    normalized.includes("@import") ||
    normalized.includes("behavior:") ||
    normalized.includes("-moz-binding")
  );
}

function stripForbiddenElements(input: string, tags: readonly string[]): string {
  const tagAlternation = tags.join("|");
  const pairedRe = new RegExp(
    `<(${tagAlternation})(?=[\\s/>]|$)(?:[^>"']|"[^"]*"|'[^']*')*>[\\s\\S]*?<\\/\\1\\s*>`,
    "gi",
  );
  const openOrSelfClosingRe = new RegExp(
    `<\\/?(${tagAlternation})(?=[\\s/>]|$)(?:[^>"']|"[^"]*"|'[^']*')*\\/?>`,
    "gi",
  );

  let current = input;
  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass++) {
    const next = current.replace(pairedRe, "").replace(openOrSelfClosingRe, "");
    if (next === current) {
      break;
    }
    current = next;
  }
  return current;
}

function sanitizeTagAttributes(input: string, isSvg: boolean): string {
  return input.replace(
    /<([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g,
    (_fullMatch, tagName: string, rawAttrs: string, selfClose: string) => {
      if (!rawAttrs) {
        return `<${tagName}${selfClose}>`;
      }

      const lowerTag = tagName.toLowerCase();
      const attrRe =
        /([\s/]+)([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

      const keptAttrs: string[] = [];
      let match: RegExpExecArray | null = attrRe.exec(rawAttrs);
      while (match !== null) {
        const attrName = match[2];
        if (!attrName) {
          match = attrRe.exec(rawAttrs);
          continue;
        }
        const lowerAttr = attrName.toLowerCase();
        const dqVal = match[3];
        const sqVal = match[4];
        const uqVal = match[5];
        const attrValue = dqVal ?? sqVal ?? uqVal;

        // Strip all inline event handlers and srcdoc
        if (lowerAttr.startsWith("on") || lowerAttr === "srcdoc") {
          match = attrRe.exec(rawAttrs);
          continue;
        }

        // Prevent SVG SMIL animation elements from mutating href or event attributes
        if (
          isSvg &&
          (lowerTag === "animate" || lowerTag === "set" || lowerTag === "animatetransform") &&
          lowerAttr === "attributename" &&
          attrValue !== undefined
        ) {
          const targetAttr = normalizeForSchemeCheck(attrValue);
          if (targetAttr.startsWith("on") || targetAttr === "href" || targetAttr === "xlink:href") {
            match = attrRe.exec(rawAttrs);
            continue;
          }
        }

        // Validate URL-bearing attributes
        if (URL_ATTRIBUTES.has(lowerAttr) && attrValue !== undefined) {
          if (isDangerousUrl(attrValue)) {
            match = attrRe.exec(rawAttrs);
            continue;
          }
        }

        // Validate inline style attributes
        if (lowerAttr === "style" && attrValue !== undefined) {
          if (isDangerousStyle(attrValue)) {
            match = attrRe.exec(rawAttrs);
            continue;
          }
        }

        if (dqVal !== undefined) {
          keptAttrs.push(`${attrName}="${dqVal}"`);
        } else if (sqVal !== undefined) {
          keptAttrs.push(`${attrName}='${sqVal}'`);
        } else if (uqVal !== undefined) {
          keptAttrs.push(`${attrName}="${escapeHtml(uqVal)}"`);
        } else {
          keptAttrs.push(attrName);
        }

        match = attrRe.exec(rawAttrs);
      }

      const attrString = keptAttrs.length > 0 ? ` ${keptAttrs.join(" ")}` : "";
      return `<${tagName}${attrString}${selfClose}>`;
    },
  );
}

/**
 * Sanitizes raw SVG markup by removing active/executable elements, XML entity
 * declarations, event handler attributes, and dangerous URL schemes.
 */
export function sanitizeSvg(rawSvg: string): string {
  // Strip XML DOCTYPE / ENTITY declarations and xml-stylesheet processing instructions
  let cleaned = rawSvg
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!ENTITY[\s\S]*?>/gi, "")
    .replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, "");

  cleaned = stripForbiddenElements(cleaned, SVG_FORBIDDEN_PAIRED_TAGS);
  cleaned = sanitizeTagAttributes(cleaned, true);
  return cleaned.trim();
}

/**
 * Escapes forbidden tags that stripForbiddenElements could not match: an unbalanced quote or a
 * missing ">" defeats its patterns, and deep nesting outlasts its pass limit, but a browser still
 * parses the tag.
 */
function escapeLeftoverForbiddenTags(input: string, tags: readonly string[]): string {
  return input.replace(new RegExp(`<(?=\\/?(?:${tags.join("|")})(?:[\\s/>]|$))`, "gi"), "&lt;");
}

/**
 * Sanitizes an HTML fragment (such as Markdown compiler output) by removing
 * executable/embedded tags, event handler attributes, and dangerous URL schemes.
 */
export function sanitizeHtmlFragment(rawHtml: string): string {
  let cleaned = stripForbiddenElements(rawHtml, HTML_FORBIDDEN_PAIRED_TAGS);
  cleaned = sanitizeTagAttributes(cleaned, false);
  return escapeLeftoverForbiddenTags(cleaned, HTML_FORBIDDEN_PAIRED_TAGS);
}
