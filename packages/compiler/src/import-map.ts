import { isShadcnVirtualModuleName } from "./shadcn-kit.js";

export const DEFAULT_CDN_BASE_URL = "https://esm.sh";
export const DEFAULT_UI_BASE_URL = "/_arti/ui";
export const REACT_VERSION = "19.1.0";
export const REACT_DEPS_QUERY = `deps=react@${REACT_VERSION},react-dom@${REACT_VERSION}`;

export const PINNED_PACKAGES: Readonly<Record<string, string>> = {
  react: REACT_VERSION,
  "react/jsx-runtime": REACT_VERSION,
  "react/jsx-dev-runtime": REACT_VERSION,
  "react-dom": REACT_VERSION,
  "react-dom/client": REACT_VERSION,
  "lucide-react": "0.511.0",
  recharts: "2.15.3",
  clsx: "2.1.1",
  "tailwind-merge": "3.3.0",
  "framer-motion": "12.12.1",
  "date-fns": "4.1.0",
  d3: "7.9.0",
};

const CORE_REACT_SPECIFIERS = [
  "react",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "react-dom",
  "react-dom/client",
] as const;

const CORE_REACT_PACKAGE_NAMES = new Set(["react", "react-dom"]);

const UI_PREFIX = "@/components/ui/";

export interface BlockedPackage {
  readonly specifier: string;
  readonly packageName: string;
  readonly reason: string;
}

export class BlockedPackageError extends Error {
  readonly blocked: readonly BlockedPackage[];

  constructor(blocked: readonly BlockedPackage[]) {
    const summary = blocked.map((b) => `${b.specifier} (${b.reason})`).join(", ");
    super(`Blocked package import(s): ${summary}`);
    this.name = "BlockedPackageError";
    this.blocked = blocked;
  }
}

export interface BuildImportMapOptions {
  readonly cdnBaseUrl?: string | undefined;
  readonly uiBaseUrl?: string | undefined;
  readonly allowlist?: readonly string[] | undefined;
  readonly denylist?: readonly string[] | undefined;
}

export interface ResolveImportMapResult {
  readonly importMap: Record<string, string>;
  readonly blocked: readonly BlockedPackage[];
}

export function isRelativeImport(specifier: string): boolean {
  return (
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier === "." ||
    specifier === ".."
  );
}

export function isUrlImport(specifier: string): boolean {
  return (
    specifier.startsWith("http://") ||
    specifier.startsWith("https://") ||
    specifier.startsWith("data:") ||
    specifier.startsWith("blob:")
  );
}

export function getShadcnVirtualModuleFromSpecifier(specifier: string): string | null {
  if (specifier === "@/lib/utils") {
    return "utils";
  }
  if (specifier.startsWith(UI_PREFIX)) {
    const rawName = specifier.slice(UI_PREFIX.length);
    const name = rawName.endsWith(".js") ? rawName.slice(0, -3) : rawName;
    if (name !== "utils" && isShadcnVirtualModuleName(name)) {
      return name;
    }
  }
  return null;
}

export function isShadcnVirtualSpecifier(specifier: string): boolean {
  return getShadcnVirtualModuleFromSpecifier(specifier) !== null;
}

export function isLocalAliasImport(specifier: string): boolean {
  return specifier.startsWith("@/") && !isShadcnVirtualSpecifier(specifier);
}

export function parsePackageSpecifier(specifier: string): {
  readonly packageName: string;
  readonly subpath: string;
} {
  if (specifier.startsWith("@")) {
    const firstSlash = specifier.indexOf("/");
    if (firstSlash === -1) {
      return { packageName: specifier, subpath: "" };
    }
    const secondSlash = specifier.indexOf("/", firstSlash + 1);
    if (secondSlash === -1) {
      return { packageName: specifier, subpath: "" };
    }
    return {
      packageName: specifier.slice(0, secondSlash),
      subpath: specifier.slice(secondSlash + 1),
    };
  }

  const slash = specifier.indexOf("/");
  if (slash === -1) {
    return { packageName: specifier, subpath: "" };
  }
  return {
    packageName: specifier.slice(0, slash),
    subpath: specifier.slice(slash + 1),
  };
}

function stripCommentsPreservingStrings(code: string): string {
  let out = "";
  let i = 0;
  const len = code.length;

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && code[i] !== "\n") {
        i++;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(code[i] === "*" && code[i + 1] === "/")) {
        if (code[i] === "\n") {
          out += "\n";
        }
        i++;
      }
      i += 2;
      continue;
    }

    // String or template literal
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out += ch;
      i++;
      while (i < len) {
        const cur = code[i];
        out += cur;
        if (cur === "\\" && i + 1 < len) {
          i++;
          out += code[i];
        } else if (cur === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

const STATIC_IMPORT_EXPORT_RE =
  /(?:^|[^\w$.])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"'\n]+)["']/gm;
const DYNAMIC_IMPORT_RE = /(?:^|[^\w$.])import\s*\(\s*["']([^"'\n]+)["']\s*\)/gm;

export function scanImportSpecifiers(code: string): string[] {
  const cleaned = stripCommentsPreservingStrings(code);
  const seen = new Set<string>();
  const result: string[] = [];

  const add = (specifier: string | undefined): void => {
    if (specifier !== undefined && specifier.length > 0 && !seen.has(specifier)) {
      seen.add(specifier);
      result.push(specifier);
    }
  };

  STATIC_IMPORT_EXPORT_RE.lastIndex = 0;
  for (
    let match = STATIC_IMPORT_EXPORT_RE.exec(cleaned);
    match !== null;
    match = STATIC_IMPORT_EXPORT_RE.exec(cleaned)
  ) {
    add(match[1]);
  }

  DYNAMIC_IMPORT_RE.lastIndex = 0;
  for (
    let match = DYNAMIC_IMPORT_RE.exec(cleaned);
    match !== null;
    match = DYNAMIC_IMPORT_RE.exec(cleaned)
  ) {
    add(match[1]);
  }

  return result;
}

function trimTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

function buildCdnUrl(specifier: string, cdnBaseUrl: string): string {
  const { packageName, subpath } = parsePackageSpecifier(specifier);
  const pinnedVersion = PINNED_PACKAGES[specifier] ?? PINNED_PACKAGES[packageName];
  const versionedPkg =
    pinnedVersion !== undefined ? `${packageName}@${pinnedVersion}` : packageName;
  const pathPart = subpath.length > 0 ? `${versionedPkg}/${subpath}` : versionedPkg;
  const baseUrl = `${cdnBaseUrl}/${pathPart}`;

  if (packageName === "react") {
    return baseUrl;
  }
  if (packageName === "react-dom") {
    return `${baseUrl}?deps=react@${REACT_VERSION}`;
  }
  return `${baseUrl}?${REACT_DEPS_QUERY}`;
}

export function resolveImportMap(
  specifiers: readonly string[],
  opts: BuildImportMapOptions = {},
): ResolveImportMapResult {
  const cdnBaseUrl = trimTrailingSlashes(opts.cdnBaseUrl ?? DEFAULT_CDN_BASE_URL);
  const uiBaseUrl = trimTrailingSlashes(opts.uiBaseUrl ?? DEFAULT_UI_BASE_URL);
  const allowlist = opts.allowlist !== undefined ? new Set(opts.allowlist) : null;
  const denylist = opts.denylist !== undefined ? new Set(opts.denylist) : null;

  const importMap: Record<string, string> = {};
  const blocked: BlockedPackage[] = [];
  const blockedSeen = new Set<string>();

  // Always map core React 19 entries to guarantee a single React instance
  for (const coreSpec of CORE_REACT_SPECIFIERS) {
    importMap[coreSpec] = buildCdnUrl(coreSpec, cdnBaseUrl);
  }

  for (const specifier of specifiers) {
    if (isRelativeImport(specifier) || isUrlImport(specifier)) {
      continue;
    }

    const shadcnModule = getShadcnVirtualModuleFromSpecifier(specifier);
    if (shadcnModule !== null) {
      importMap[specifier] = `${uiBaseUrl}/${shadcnModule}.js`;
      continue;
    }

    if (specifier.startsWith("@/")) {
      // Local VFS alias — resolved by bundler, not import map
      continue;
    }

    const { packageName } = parsePackageSpecifier(specifier);

    if (denylist !== null && (denylist.has(specifier) || denylist.has(packageName))) {
      if (!blockedSeen.has(specifier)) {
        blockedSeen.add(specifier);
        blocked.push({
          specifier,
          packageName,
          reason: `Package "${packageName}" is blocked by denylist`,
        });
      }
      continue;
    }

    if (
      allowlist !== null &&
      !CORE_REACT_PACKAGE_NAMES.has(packageName) &&
      !allowlist.has(specifier) &&
      !allowlist.has(packageName)
    ) {
      if (!blockedSeen.has(specifier)) {
        blockedSeen.add(specifier);
        blocked.push({
          specifier,
          packageName,
          reason: `Package "${packageName}" is not in allowlist`,
        });
      }
      continue;
    }

    importMap[specifier] = buildCdnUrl(specifier, cdnBaseUrl);
  }

  return { importMap, blocked };
}

export function buildImportMap(
  specifiers: readonly string[],
  opts: BuildImportMapOptions = {},
): Record<string, string> {
  const { importMap, blocked } = resolveImportMap(specifiers, opts);
  if (blocked.length > 0) {
    throw new BlockedPackageError(blocked);
  }
  return importMap;
}
