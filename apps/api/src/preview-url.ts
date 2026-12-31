import { artifactPreviewOrigin } from "@arti/shared";
import type { ApiConfig } from "./config.js";

/** URL of a private preview, on the artifact's own origin when isolation is enabled. */
export function buildPreviewUrl(
  config: Pick<ApiConfig, "previewOrigin" | "previewIsolation">,
  artifactId: string,
  versionNumber: number,
  token: string,
): string {
  const baseOrigin = config.previewOrigin.replace(/\/+$/, "");
  const origin = config.previewIsolation
    ? (artifactPreviewOrigin(baseOrigin, artifactId) ?? baseOrigin)
    : baseOrigin;
  return `${origin}/p/${artifactId}/${versionNumber}?token=${token}`;
}
