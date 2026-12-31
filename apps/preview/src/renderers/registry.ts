import type { compileArtifact } from "@arti/compiler";
import type { ArtifactMimeType } from "@arti/shared";
import { hasAssets } from "./asset-base.js";
import { renderCoreArtifact } from "./core.js";
import { renderCsvArtifact, renderJsonArtifact, renderVegaLiteArtifact } from "./data.js";
import { renderReactArtifact } from "./react.js";
import { renderSlidesArtifact } from "./slides.js";

type CompileArtifactOptions = Parameters<typeof compileArtifact>[1];
type CompileCacheOption = NonNullable<CompileArtifactOptions>["cache"];

export interface PreviewRenderInput {
  readonly artifactId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly mimeType: ArtifactMimeType;
  readonly entrypoint: string;
  readonly content: string;
  readonly files?: Record<string, string> | undefined;
  readonly treeHash?: string | undefined;
  readonly nonce: string;
  readonly targetOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly assetBaseUrl: string;
  /** VFS paths of the version's binary assets. */
  readonly assetPaths?: readonly string[] | undefined;
  readonly initialTheme?: "light" | "dark" | undefined;
  readonly cdnBaseUrl?: string | undefined;
  readonly cache?: CompileCacheOption | undefined;
}

export interface PreviewRenderOutput {
  readonly html: string;
  /** True when the page has an injected <base>, so its CSP must allow one. */
  readonly hasAssetBase?: boolean | undefined;
}

export type PreviewRenderer = (
  input: PreviewRenderInput,
) => PreviewRenderOutput | Promise<PreviewRenderOutput>;

export const RENDERER_REGISTRY: Readonly<Record<ArtifactMimeType, PreviewRenderer>> = {
  "application/vnd.arti.react": async (input) => {
    const rendered = await renderReactArtifact({
      artifactId: input.artifactId,
      versionNumber: input.versionNumber,
      title: input.title,
      mimeType: "application/vnd.arti.react",
      entrypoint: input.entrypoint,
      content: input.content,
      files: input.files,
      treeHash: input.treeHash,
      nonce: input.nonce,
      targetOrigin: input.targetOrigin,
      allowedOrigins: input.allowedOrigins,
      assetBaseUrl: input.assetBaseUrl,
      assetPaths: input.assetPaths,
      initialTheme: input.initialTheme,
      cdnBaseUrl: input.cdnBaseUrl,
      cache: input.cache,
    });
    return { html: rendered.html, hasAssetBase: rendered.hasAssetBase };
  },
  "text/html": (input) => ({ html: renderCoreArtifact(input).html }),
  "image/svg+xml": (input) => ({ html: renderCoreArtifact(input).html }),
  "text/vnd.mermaid": (input) => ({ html: renderCoreArtifact(input).html }),
  "text/markdown": (input) => ({
    html: renderCoreArtifact(input).html,
    hasAssetBase: hasAssets(input),
  }),
  "text/mdx": async (input) => {
    const rendered = await renderReactArtifact({
      artifactId: input.artifactId,
      versionNumber: input.versionNumber,
      title: input.title,
      mimeType: "text/mdx",
      entrypoint: input.entrypoint,
      content: input.content,
      files: input.files,
      treeHash: input.treeHash,
      nonce: input.nonce,
      targetOrigin: input.targetOrigin,
      allowedOrigins: input.allowedOrigins,
      assetBaseUrl: input.assetBaseUrl,
      assetPaths: input.assetPaths,
      initialTheme: input.initialTheme,
      cdnBaseUrl: input.cdnBaseUrl,
      cache: input.cache,
    });
    return { html: rendered.html, hasAssetBase: rendered.hasAssetBase };
  },
  "text/code": (input) => ({ html: renderCoreArtifact(input).html }),
  "text/csv": (input) => ({ html: renderCsvArtifact(input) }),
  "application/json": (input) => ({ html: renderJsonArtifact(input) }),
  "application/vnd.arti.vega-lite": (input) => ({ html: renderVegaLiteArtifact(input) }),
  "text/vnd.slides": (input) => ({
    html: renderSlidesArtifact(input),
    hasAssetBase: hasAssets(input),
  }),
};

export async function renderArtifact(input: PreviewRenderInput): Promise<PreviewRenderOutput> {
  const renderer = RENDERER_REGISTRY[input.mimeType];
  return renderer(input);
}
