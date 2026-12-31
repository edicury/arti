export const COMPILER_VERSION: string = "0.1.0";

export interface CompilerDiagnostic {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
  readonly snippet?: string | undefined;
}

export interface CompileInput {
  readonly files: Record<string, string>;
  /** VFS paths of binary assets. Importing one yields its path as a string, never its bytes. */
  readonly assetPaths?: readonly string[] | undefined;
  readonly entrypoint: string;
  readonly mimeType: "application/vnd.arti.react" | "text/mdx";
  readonly treeHash: string;
  readonly cdnBaseUrl?: string | undefined;
  readonly uiBaseUrl?: string | undefined;
  readonly allowlist?: readonly string[] | undefined;
  readonly denylist?: readonly string[] | undefined;
}

export type CompileTier = "sucrase" | "esbuild-wasm";

export type CompileResult =
  | {
      readonly ok: true;
      readonly js: string;
      readonly css: string;
      readonly importMap: Record<string, string>;
      readonly tier: CompileTier;
      readonly durationMs: number;
      readonly cacheHit: boolean;
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly CompilerDiagnostic[];
      readonly durationMs: number;
    };

export interface CachedCompileOutput {
  readonly js: string;
  readonly css: string;
  readonly importMap: Record<string, string>;
  readonly tier: CompileTier;
}

export interface CompileCache {
  get(key: string): Promise<CachedCompileOutput | null> | CachedCompileOutput | null;
  set(key: string, value: CachedCompileOutput): Promise<void> | void;
}
