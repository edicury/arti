import { compile as compileMdx } from "@mdx-js/mdx";
import * as esbuild from "esbuild-wasm";
import { transform as sucraseTransform, type Transform } from "sucrase";
import { computeCompileCacheKey } from "./cache.js";
import {
  isLocalAliasImport,
  isRelativeImport,
  isShadcnVirtualSpecifier,
  isUrlImport,
  resolveImportMap,
  scanImportSpecifiers,
} from "./import-map.js";
import type {
  CachedCompileOutput,
  CompileCache,
  CompileInput,
  CompileResult,
  CompilerDiagnostic,
} from "./types.js";

const VFS_NAMESPACE = "arti-vfs";
const PROBE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".css", ".json"] as const;
const INDEX_FILES = ["/index.tsx", "/index.ts", "/index.jsx", "/index.js", "/index.mjs"] as const;

let esbuildInitPromise: Promise<void> | null = null;

async function ensureEsbuildInitialized(): Promise<void> {
  if (esbuildInitPromise === null) {
    esbuildInitPromise = esbuild.initialize({}).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('Cannot call "initialize" more than once')) {
        return;
      }
      esbuildInitPromise = null;
      throw err;
    });
  }
  await esbuildInitPromise;
}

function normalizeVfsKey(rawPath: string): string {
  const replaced = rawPath.replace(/\\/g, "/");
  const segments = replaced.split("/");
  const stack: string[] = [];
  for (const seg of segments) {
    if (seg === "" || seg === ".") {
      continue;
    }
    if (seg === "..") {
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join("/");
}

function dirnamePosix(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? "" : path.slice(0, idx);
}

function resolveRelativePosix(fromDir: string, relPath: string): string | null {
  const baseSegments = fromDir.length > 0 ? fromDir.split("/") : [];
  const relSegments = relPath.replace(/\\/g, "/").split("/");
  const stack = [...baseSegments];

  for (const seg of relSegments) {
    if (seg === "" || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (stack.length === 0) {
        return null;
      }
      stack.pop();
    } else {
      stack.push(seg);
    }
  }

  return stack.join("/");
}

function probeVfsFile(files: ReadonlyMap<string, string>, candidate: string): string | null {
  if (files.has(candidate)) {
    return candidate;
  }
  for (const ext of PROBE_EXTENSIONS) {
    const withExt = `${candidate}${ext}`;
    if (files.has(withExt)) {
      return withExt;
    }
  }
  for (const idxSuffix of INDEX_FILES) {
    const withIdx = `${candidate}${idxSuffix}`;
    if (files.has(withIdx)) {
      return withIdx;
    }
  }
  return null;
}

function loaderForPath(filePath: string): esbuild.Loader {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".ts") || lower.endsWith(".mts")) return "ts";
  if (lower.endsWith(".jsx")) return "jsx";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md") || lower.endsWith(".txt")) return "text";
  return "js";
}

function sucraseTransformsForPath(filePath: string): Transform[] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".ts") || lower.endsWith(".mts")) {
    return ["typescript"];
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) {
    return ["jsx"];
  }
  return ["typescript", "jsx"];
}

function needsBundler(specifiers: readonly string[]): boolean {
  for (const spec of specifiers) {
    if (isRelativeImport(spec) || isLocalAliasImport(spec)) {
      return true;
    }
    const lower = spec.toLowerCase();
    if (
      lower.endsWith(".css") ||
      lower.endsWith(".json") ||
      lower.endsWith(".md") ||
      lower.endsWith(".txt")
    ) {
      return true;
    }
  }
  return false;
}

function extractSnippet(source: string | undefined, line: number): string | undefined {
  if (source === undefined || line < 1) {
    return undefined;
  }
  const lines = source.split("\n");
  const text = lines[line - 1];
  return text !== undefined ? text : undefined;
}

function findSpecifierLocation(
  files: ReadonlyMap<string, string>,
  specifier: string,
  fallbackFile: string,
): {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly snippet?: string | undefined;
} {
  const needleDouble = `"${specifier}"`;
  const needleSingle = `'${specifier}'`;

  for (const [filePath, content] of files.entries()) {
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i] ?? "";
      const idxDouble = lineText.indexOf(needleDouble);
      const idxSingle = idxDouble === -1 ? lineText.indexOf(needleSingle) : -1;
      const col = idxDouble !== -1 ? idxDouble + 1 : idxSingle !== -1 ? idxSingle + 1 : -1;
      if (col !== -1) {
        return {
          file: filePath,
          line: i + 1,
          column: col,
          snippet: lineText,
        };
      }
    }
  }

  return {
    file: fallbackFile,
    line: 1,
    column: 1,
    snippet: extractSnippet(files.get(fallbackFile), 1),
  };
}

function parseSucraseError(err: unknown, file: string, source: string): CompilerDiagnostic {
  const fallbackMessage = err instanceof Error ? err.message : String(err);
  let line = 1;
  let column = 1;

  if (typeof err === "object" && err !== null && "loc" in err) {
    const loc = (err as { loc?: { line?: unknown; column?: unknown } }).loc;
    if (loc !== undefined && typeof loc.line === "number" && Number.isFinite(loc.line)) {
      line = Math.max(1, loc.line);
    }
    if (loc !== undefined && typeof loc.column === "number" && Number.isFinite(loc.column)) {
      column = Math.max(1, loc.column);
    }
  } else {
    const match = /\((\d+):(\d+)\)/.exec(fallbackMessage);
    if (match !== null) {
      const parsedLine = Number(match[1]);
      const parsedCol = Number(match[2]);
      if (Number.isFinite(parsedLine) && parsedLine >= 1) {
        line = parsedLine;
      }
      if (Number.isFinite(parsedCol) && parsedCol >= 0) {
        column = Math.max(1, parsedCol);
      }
    }
  }

  return {
    file,
    line,
    column,
    message: fallbackMessage,
    snippet: extractSnippet(source, line),
  };
}

function parseMdxError(err: unknown, file: string, source: string): CompilerDiagnostic {
  const message =
    typeof err === "object" && err !== null && "reason" in err && typeof err.reason === "string"
      ? err.reason
      : err instanceof Error
        ? err.message
        : String(err);

  let line = 1;
  let column = 1;

  if (typeof err === "object" && err !== null) {
    const rec = err as {
      line?: unknown;
      column?: unknown;
      place?: { start?: { line?: unknown; column?: unknown } };
    };
    if (typeof rec.line === "number" && Number.isFinite(rec.line)) {
      line = Math.max(1, rec.line);
    } else if (typeof rec.place?.start?.line === "number") {
      line = Math.max(1, rec.place.start.line);
    }
    if (typeof rec.column === "number" && Number.isFinite(rec.column)) {
      column = Math.max(1, rec.column);
    } else if (typeof rec.place?.start?.column === "number") {
      column = Math.max(1, rec.place.start.column);
    }
  }

  return {
    file,
    line,
    column,
    message,
    snippet: extractSnippet(source, line),
  };
}

function parseEsbuildErrors(
  err: unknown,
  fallbackFile: string,
  files: ReadonlyMap<string, string>,
): CompilerDiagnostic[] {
  if (typeof err === "object" && err !== null && "errors" in err && Array.isArray(err.errors)) {
    const messages = err.errors as esbuild.Message[];
    if (messages.length > 0) {
      return messages.map((msg) => {
        const rawFile = msg.location?.file ?? fallbackFile;
        const cleanFile = rawFile.startsWith(`${VFS_NAMESPACE}:`)
          ? rawFile.slice(VFS_NAMESPACE.length + 1)
          : rawFile;
        const line = Math.max(1, msg.location?.line ?? 1);
        const column = Math.max(1, (msg.location?.column ?? 0) + 1);
        const snippet = msg.location?.lineText ?? extractSnippet(files.get(cleanFile), line);
        return {
          file: cleanFile,
          line,
          column,
          message: msg.text,
          snippet,
        };
      });
    }
  }

  return [
    {
      file: fallbackFile,
      line: 1,
      column: 1,
      message: err instanceof Error ? err.message : String(err),
      snippet: extractSnippet(files.get(fallbackFile), 1),
    },
  ];
}

function createArtiVfsPlugin(
  files: ReadonlyMap<string, string>,
  normalizedEntrypoint: string,
  externalSpecifiers: Set<string>,
): esbuild.Plugin {
  return {
    name: "arti-vfs",
    setup(build: esbuild.PluginBuild) {
      build.onResolve({ filter: /.*/ }, (args: esbuild.OnResolveArgs) => {
        if (args.kind === "entry-point") {
          return { path: normalizedEntrypoint, namespace: VFS_NAMESPACE };
        }

        const spec = args.path;

        // Registered shadcn/ui virtual modules & utils -> external via importMap
        if (isShadcnVirtualSpecifier(spec)) {
          externalSpecifiers.add(spec);
          return { path: spec, external: true };
        }

        // URL imports -> external
        if (isUrlImport(spec)) {
          return { path: spec, external: true };
        }

        // Relative imports -> resolve strictly inside VFS
        if (isRelativeImport(spec)) {
          const importerDir = dirnamePosix(args.importer);
          const candidate = resolveRelativePosix(importerDir, spec);
          if (candidate !== null) {
            const resolved = probeVfsFile(files, candidate);
            if (resolved !== null) {
              return { path: resolved, namespace: VFS_NAMESPACE };
            }
          }
          return {
            errors: [
              {
                text: `Could not resolve "${spec}" from "${args.importer || normalizedEntrypoint}" in artifact VFS`,
              },
            ],
          };
        }

        // Non-shadcn `@/` local alias -> resolve strictly inside VFS
        if (spec.startsWith("@/")) {
          const rest = spec.slice(2);
          const fromSrc = probeVfsFile(files, normalizeVfsKey(`src/${rest}`));
          if (fromSrc !== null) {
            return { path: fromSrc, namespace: VFS_NAMESPACE };
          }
          const fromRoot = probeVfsFile(files, normalizeVfsKey(rest));
          if (fromRoot !== null) {
            return { path: fromRoot, namespace: VFS_NAMESPACE };
          }
          return {
            errors: [
              {
                text: `Could not resolve alias "${spec}" from "${args.importer || normalizedEntrypoint}" in artifact VFS`,
              },
            ],
          };
        }

        // Bare npm package specifier -> external via importMap
        externalSpecifiers.add(spec);
        return { path: spec, external: true };
      });

      build.onLoad({ filter: /.*/, namespace: VFS_NAMESPACE }, (args: esbuild.OnLoadArgs) => {
        const contents = files.get(args.path);
        if (contents === undefined) {
          return {
            errors: [{ text: `File "${args.path}" not found in artifact VFS` }],
          };
        }
        return {
          contents,
          loader: loaderForPath(args.path),
        };
      });
    },
  };
}

export async function compileArtifact(
  input: CompileInput,
  options?: { cache?: CompileCache | undefined },
): Promise<CompileResult> {
  const startMs = performance.now();
  const elapsed = (): number => Math.max(0, performance.now() - startMs);

  // Normalize all VFS file paths
  const vfsFiles = new Map<string, string>();
  for (const [rawPath, content] of Object.entries(input.files)) {
    vfsFiles.set(normalizeVfsKey(rawPath), content);
  }

  const normalizedEntrypoint = normalizeVfsKey(input.entrypoint);
  const rawEntrySource = vfsFiles.get(normalizedEntrypoint);
  if (rawEntrySource === undefined) {
    return {
      ok: false,
      diagnostics: [
        {
          file: input.entrypoint,
          line: 1,
          column: 1,
          message: `Entrypoint "${input.entrypoint}" not found in artifact files.`,
        },
      ],
      durationMs: elapsed(),
    };
  }

  // Preprocess MDX if needed
  let workingFiles = vfsFiles;
  const effectiveEntrypoint = normalizedEntrypoint;
  let effectiveEntrySource = rawEntrySource;
  let isMdxPreprocessed = false;

  if (input.mimeType === "text/mdx") {
    try {
      const compiled = await compileMdx(rawEntrySource, {
        jsx: false,
        development: false,
      });
      const mdxJs = String(compiled);
      workingFiles = new Map(vfsFiles);
      workingFiles.set(normalizedEntrypoint, mdxJs);
      effectiveEntrySource = mdxJs;
      isMdxPreprocessed = true;
    } catch (err: unknown) {
      return {
        ok: false,
        diagnostics: [parseMdxError(err, input.entrypoint, rawEntrySource)],
        durationMs: elapsed(),
      };
    }
  }

  // Scan specifiers from entrypoint to determine tier
  const entrySpecifiers = scanImportSpecifiers(effectiveEntrySource);
  const useBundler = needsBundler(entrySpecifiers);

  // Collect specifiers across all files (for Tier 2) or entrypoint (for Tier 1)
  const allSpecifiers = new Set<string>(entrySpecifiers);
  if (useBundler) {
    for (const [filePath, content] of workingFiles.entries()) {
      if (filePath === effectiveEntrypoint) {
        continue;
      }
      const lower = filePath.toLowerCase();
      if (
        lower.endsWith(".ts") ||
        lower.endsWith(".tsx") ||
        lower.endsWith(".js") ||
        lower.endsWith(".jsx") ||
        lower.endsWith(".mjs")
      ) {
        for (const spec of scanImportSpecifiers(content)) {
          allSpecifiers.add(spec);
        }
      }
    }
  }

  // Build import map and enforce allowlist/denylist
  const { importMap, blocked } = resolveImportMap(Array.from(allSpecifiers), {
    cdnBaseUrl: input.cdnBaseUrl,
    uiBaseUrl: input.uiBaseUrl,
    allowlist: input.allowlist,
    denylist: input.denylist,
  });

  if (blocked.length > 0) {
    const diagnostics: CompilerDiagnostic[] = blocked.map((item) => {
      const loc = findSpecifierLocation(workingFiles, item.specifier, normalizedEntrypoint);
      return {
        file: loc.file,
        line: loc.line,
        column: loc.column,
        message: item.reason,
        snippet: loc.snippet,
      };
    });
    return {
      ok: false,
      diagnostics,
      durationMs: elapsed(),
    };
  }

  // Content-addressed cache lookup
  const cache = options?.cache;
  const cacheKey = computeCompileCacheKey({
    treeHash: input.treeHash,
    importMap,
    mimeType: input.mimeType,
    entrypoint: normalizedEntrypoint,
  });

  if (cache !== undefined) {
    const cached = await cache.get(cacheKey);
    if (cached !== null) {
      return {
        ok: true,
        js: cached.js,
        css: cached.css,
        importMap: cached.importMap,
        tier: cached.tier,
        durationMs: elapsed(),
        cacheHit: true,
      };
    }
  }

  // Tier 1: Sucrase fast path (single-file React/TSX or single-file MDX without local imports)
  if (!useBundler) {
    let js: string;
    if (isMdxPreprocessed) {
      js = effectiveEntrySource;
    } else {
      try {
        const result = sucraseTransform(effectiveEntrySource, {
          transforms: sucraseTransformsForPath(effectiveEntrypoint),
          jsxRuntime: "automatic",
          production: true,
          filePath: normalizedEntrypoint,
        });
        js = result.code;
      } catch (err: unknown) {
        return {
          ok: false,
          diagnostics: [parseSucraseError(err, normalizedEntrypoint, effectiveEntrySource)],
          durationMs: elapsed(),
        };
      }
    }

    const output: CachedCompileOutput = {
      js,
      css: "",
      importMap,
      tier: "sucrase",
    };

    if (cache !== undefined) {
      await cache.set(cacheKey, output);
    }

    return {
      ok: true,
      ...output,
      durationMs: elapsed(),
      cacheHit: false,
    };
  }

  // Tier 2: esbuild-wasm hermetic VFS bundler
  try {
    await ensureEsbuildInitialized();
    const discoveredExternals = new Set<string>();
    const buildResult = await esbuild.build({
      entryPoints: [effectiveEntrypoint],
      bundle: true,
      write: false,
      format: "esm",
      jsx: "automatic",
      target: "es2022",
      outdir: "out",
      logLevel: "silent",
      plugins: [createArtiVfsPlugin(workingFiles, effectiveEntrypoint, discoveredExternals)],
    });

    let js = "";
    let css = "";
    for (const file of buildResult.outputFiles ?? []) {
      if (file.path.endsWith(".js")) {
        js = file.text;
      } else if (file.path.endsWith(".css")) {
        css = file.text;
      }
    }

    // Ensure any externals discovered by esbuild are also in importMap
    const finalImportMapResult = resolveImportMap([...allSpecifiers, ...discoveredExternals], {
      cdnBaseUrl: input.cdnBaseUrl,
      uiBaseUrl: input.uiBaseUrl,
      allowlist: input.allowlist,
      denylist: input.denylist,
    });

    if (finalImportMapResult.blocked.length > 0) {
      const diagnostics: CompilerDiagnostic[] = finalImportMapResult.blocked.map((item) => {
        const loc = findSpecifierLocation(workingFiles, item.specifier, normalizedEntrypoint);
        return {
          file: loc.file,
          line: loc.line,
          column: loc.column,
          message: item.reason,
          snippet: loc.snippet,
        };
      });
      return {
        ok: false,
        diagnostics,
        durationMs: elapsed(),
      };
    }

    const output: CachedCompileOutput = {
      js,
      css,
      importMap: finalImportMapResult.importMap,
      tier: "esbuild-wasm",
    };

    if (cache !== undefined) {
      await cache.set(cacheKey, output);
    }

    return {
      ok: true,
      ...output,
      durationMs: elapsed(),
      cacheHit: false,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      diagnostics: parseEsbuildErrors(err, normalizedEntrypoint, workingFiles),
      durationMs: elapsed(),
    };
  }
}
