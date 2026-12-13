import { z } from "zod";

export const ARTIFACT_MIME_TYPES = [
  "application/vnd.arti.react",
  "text/html",
  "image/svg+xml",
  "text/vnd.mermaid",
  "text/markdown",
  "text/mdx",
  "text/code",
  "text/csv",
  "application/json",
  "application/vnd.arti.vega-lite",
  "text/vnd.slides",
] as const;

export type ArtifactMimeType = (typeof ARTIFACT_MIME_TYPES)[number];

export const artifactMimeTypeSchema = z.enum(ARTIFACT_MIME_TYPES);

const ARTIFACT_MIME_TYPE_SET: ReadonlySet<string> = new Set(ARTIFACT_MIME_TYPES);

export function isArtifactMimeType(value: unknown): value is ArtifactMimeType {
  return typeof value === "string" && ARTIFACT_MIME_TYPE_SET.has(value);
}

export const RENDERER_FAMILIES = [
  "react",
  "html",
  "svg",
  "mermaid",
  "markdown",
  "code",
  "data",
  "slides",
] as const;

export type RendererFamily = (typeof RENDERER_FAMILIES)[number];

export const rendererFamilySchema = z.enum(RENDERER_FAMILIES);

export interface MimeMetadata {
  readonly defaultEntrypoint: string;
  readonly rendererFamily: RendererFamily;
  readonly allowedExtensions: readonly string[];
  readonly maxPayloadBytes: number;
  readonly label: string;
}

const KB = 1024;
const MB = 1024 * KB;

export const MIME_REGISTRY: Readonly<Record<ArtifactMimeType, MimeMetadata>> = {
  "application/vnd.arti.react": {
    defaultEntrypoint: "App.tsx",
    rendererFamily: "react",
    allowedExtensions: [".tsx", ".ts", ".jsx", ".js", ".css", ".json", ".md", ".txt"],
    maxPayloadBytes: 5 * MB,
    label: "React Component",
  },
  "text/html": {
    defaultEntrypoint: "index.html",
    rendererFamily: "html",
    allowedExtensions: [".html", ".htm", ".css", ".js", ".svg", ".json"],
    maxPayloadBytes: 5 * MB,
    label: "HTML Document",
  },
  "image/svg+xml": {
    defaultEntrypoint: "diagram.svg",
    rendererFamily: "svg",
    allowedExtensions: [".svg"],
    maxPayloadBytes: 2 * MB,
    label: "SVG Graphic",
  },
  "text/vnd.mermaid": {
    defaultEntrypoint: "diagram.mmd",
    rendererFamily: "mermaid",
    allowedExtensions: [".mmd", ".mermaid"],
    maxPayloadBytes: 512 * KB,
    label: "Mermaid Diagram",
  },
  "text/markdown": {
    defaultEntrypoint: "README.md",
    rendererFamily: "markdown",
    allowedExtensions: [".md", ".markdown"],
    maxPayloadBytes: 2 * MB,
    label: "Markdown Document",
  },
  "text/mdx": {
    defaultEntrypoint: "index.mdx",
    rendererFamily: "markdown",
    allowedExtensions: [".mdx", ".md"],
    maxPayloadBytes: 2 * MB,
    label: "MDX Document",
  },
  "text/code": {
    defaultEntrypoint: "main.ts",
    rendererFamily: "code",
    allowedExtensions: [
      ".ts",
      ".tsx",
      ".js",
      ".jsx",
      ".py",
      ".go",
      ".rs",
      ".java",
      ".c",
      ".cpp",
      ".h",
      ".sh",
      ".sql",
      ".yaml",
      ".yml",
      ".toml",
      ".css",
      ".html",
      ".json",
      ".txt",
    ],
    maxPayloadBytes: 2 * MB,
    label: "Source Code",
  },
  "text/csv": {
    defaultEntrypoint: "data.csv",
    rendererFamily: "data",
    allowedExtensions: [".csv", ".tsv"],
    maxPayloadBytes: 10 * MB,
    label: "CSV Dataset",
  },
  "application/json": {
    defaultEntrypoint: "data.json",
    rendererFamily: "data",
    allowedExtensions: [".json"],
    maxPayloadBytes: 5 * MB,
    label: "JSON Data",
  },
  "application/vnd.arti.vega-lite": {
    defaultEntrypoint: "chart.vl.json",
    rendererFamily: "data",
    allowedExtensions: [".vl.json", ".json"],
    maxPayloadBytes: 2 * MB,
    label: "Vega-Lite Chart",
  },
  "text/vnd.slides": {
    defaultEntrypoint: "slides.md",
    rendererFamily: "slides",
    allowedExtensions: [".md", ".slides.md"],
    maxPayloadBytes: 2 * MB,
    label: "Slide Deck",
  },
};

export const DEFAULT_ENTRYPOINTS: Readonly<Record<ArtifactMimeType, string>> = {
  "application/vnd.arti.react": MIME_REGISTRY["application/vnd.arti.react"].defaultEntrypoint,
  "text/html": MIME_REGISTRY["text/html"].defaultEntrypoint,
  "image/svg+xml": MIME_REGISTRY["image/svg+xml"].defaultEntrypoint,
  "text/vnd.mermaid": MIME_REGISTRY["text/vnd.mermaid"].defaultEntrypoint,
  "text/markdown": MIME_REGISTRY["text/markdown"].defaultEntrypoint,
  "text/mdx": MIME_REGISTRY["text/mdx"].defaultEntrypoint,
  "text/code": MIME_REGISTRY["text/code"].defaultEntrypoint,
  "text/csv": MIME_REGISTRY["text/csv"].defaultEntrypoint,
  "application/json": MIME_REGISTRY["application/json"].defaultEntrypoint,
  "application/vnd.arti.vega-lite":
    MIME_REGISTRY["application/vnd.arti.vega-lite"].defaultEntrypoint,
  "text/vnd.slides": MIME_REGISTRY["text/vnd.slides"].defaultEntrypoint,
};
