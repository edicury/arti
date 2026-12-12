export interface VegaLiteValidationOptions {
  allowExternalData?: boolean;
}

export type VegaLiteValidationResult =
  | { ok: true; spec: Record<string, unknown> }
  | { ok: false; error: string };

const VIEW_SPEC_KEYS = [
  "mark",
  "layer",
  "hconcat",
  "vconcat",
  "concat",
  "facet",
  "repeat",
] as const;

const ARRAY_COMPOSITION_KEYS = ["layer", "hconcat", "vconcat", "concat"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findExternalDataUrlError(
  node: unknown,
  allowExternalData: boolean,
  path: string,
): string | null {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const err = findExternalDataUrlError(node[i], allowExternalData, `${path}[${i}]`);
      if (err !== null) {
        return err;
      }
    }
    return null;
  }

  if (!isPlainObject(node)) {
    return null;
  }

  if ("data" in node && node.data !== undefined) {
    const dataNode = node.data;
    if (isPlainObject(dataNode) && "url" in dataNode && dataNode.url !== undefined) {
      if (typeof dataNode.url !== "string" || dataNode.url.trim().length === 0) {
        return `${path}.data.url must be a non-empty string`;
      }
      if (!allowExternalData) {
        return `External data URLs (${path}.data.url) are not allowed unless external data loading is enabled`;
      }
    }
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "data") {
      continue;
    }
    if (typeof value === "object" && value !== null) {
      const err = findExternalDataUrlError(value, allowExternalData, `${path}.${key}`);
      if (err !== null) {
        return err;
      }
    }
  }

  return null;
}

export function validateVegaLiteSpec(
  raw: string,
  opts?: VegaLiteValidationOptions,
): VegaLiteValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Invalid JSON: ${message}` };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: "Vega-Lite specification must be a JSON object" };
  }

  if ("$schema" in parsed && parsed.$schema !== undefined && typeof parsed.$schema !== "string") {
    return { ok: false, error: "Vega-Lite $schema must be a string" };
  }

  const hasViewKey = VIEW_SPEC_KEYS.some((key) => key in parsed && parsed[key] !== undefined);
  if (!hasViewKey) {
    return {
      ok: false,
      error: `Vega-Lite specification must include at least one of: ${VIEW_SPEC_KEYS.join(", ")}`,
    };
  }

  if ("mark" in parsed && parsed.mark !== undefined) {
    const mark = parsed.mark;
    const validStringMark = typeof mark === "string" && mark.trim().length > 0;
    const validObjectMark =
      isPlainObject(mark) && typeof mark.type === "string" && mark.type.trim().length > 0;
    if (!validStringMark && !validObjectMark) {
      return {
        ok: false,
        error: "Vega-Lite 'mark' must be a non-empty string or an object with a 'type' string",
      };
    }
  }

  for (const key of ARRAY_COMPOSITION_KEYS) {
    if (key in parsed && parsed[key] !== undefined) {
      const value = parsed[key];
      if (!Array.isArray(value) || value.length === 0 || !value.every(isPlainObject)) {
        return {
          ok: false,
          error: `Vega-Lite '${key}' must be a non-empty array of view objects`,
        };
      }
    }
  }

  if ("facet" in parsed && parsed.facet !== undefined && !isPlainObject(parsed.facet)) {
    return { ok: false, error: "Vega-Lite 'facet' must be an object" };
  }

  if (
    "repeat" in parsed &&
    parsed.repeat !== undefined &&
    !isPlainObject(parsed.repeat) &&
    !Array.isArray(parsed.repeat)
  ) {
    return { ok: false, error: "Vega-Lite 'repeat' must be an object or array" };
  }

  const allowExternalData = opts?.allowExternalData === true;
  const externalDataError = findExternalDataUrlError(parsed, allowExternalData, "spec");
  if (externalDataError !== null) {
    return { ok: false, error: externalDataError };
  }

  return { ok: true, spec: parsed };
}
