export const COMPILER_PACKAGE = "@arti/compiler" as const;

export {
  type ComputeCacheKeyParams,
  computeCompileCacheKey,
  MemoryLruCompileCache,
  type MemoryLruCompileCacheOptions,
  StorageBackedCompileCache,
  type StorageBackedCompileCacheOptions,
} from "./cache.js";
export { compileArtifact } from "./compile.js";
export {
  type BlockedPackage,
  BlockedPackageError,
  type BuildImportMapOptions,
  buildImportMap,
  DEFAULT_CDN_BASE_URL,
  DEFAULT_UI_BASE_URL,
  getShadcnVirtualModuleFromSpecifier,
  isLocalAliasImport,
  isRelativeImport,
  isShadcnVirtualSpecifier,
  isUrlImport,
  PINNED_PACKAGES,
  parsePackageSpecifier,
  REACT_DEPS_QUERY,
  REACT_VERSION,
  type ResolveImportMapResult,
  resolveImportMap,
  scanImportSpecifiers,
} from "./import-map.js";
export {
  compilePartial,
  DebouncedPartialCompiler,
  type DebouncedPartialCompilerOptions,
  type PartialCompileCallback,
  type PartialCompileOptions,
  type PartialCompileResult,
  type PartialCompileSuccess,
} from "./partial.js";
export {
  getShadcnModuleSource,
  isShadcnVirtualModuleName,
  SHADCN_THEME_CSS,
  SHADCN_VIRTUAL_MODULES,
  type ShadcnVirtualModuleName,
} from "./shadcn-kit.js";
export {
  type CachedCompileOutput,
  COMPILER_VERSION,
  type CompileCache,
  type CompileInput,
  type CompileResult,
  type CompilerDiagnostic,
  type CompileTier,
} from "./types.js";
