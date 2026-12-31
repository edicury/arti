import { artifactPreviewOrigin, type PublicConfigResponse } from "@arti/shared";

/** Origin that serves an artifact's preview: its own subdomain when isolation is enabled. */
export function resolvePreviewOrigin(
  config: PublicConfigResponse | null,
  artifactId?: string,
): string {
  const base = config?.previewOrigin.trim().replace(/\/+$/, "") || "http://localhost:4001";
  if (config?.previewIsolation !== true || artifactId === undefined) {
    return base;
  }
  return artifactPreviewOrigin(base, artifactId) ?? base;
}

/**
 * allow-same-origin gives an artifact its own storage and the browser cache. It is safe only when
 * the artifact has an origin to itself, which the preview server guarantees under isolation.
 */
export function previewSandbox(config: PublicConfigResponse | null, permissions: string): string {
  return config?.previewIsolation === true ? `${permissions} allow-same-origin` : permissions;
}
