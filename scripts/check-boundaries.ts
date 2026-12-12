import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOWED_WORKSPACE_DEPS: Readonly<Record<string, readonly string[]>> = {
  "@arti/shared": [],
  "@arti/storage": ["@arti/shared"],
  "@arti/db": ["@arti/shared"],
  "@arti/compiler": ["@arti/shared", "@arti/storage"],
  "@arti/api": ["@arti/shared", "@arti/db", "@arti/storage", "@arti/compiler"],
  "@arti/preview": ["@arti/shared", "@arti/compiler"],
  "@arti/web": ["@arti/shared"],
  "@arti/mcp": ["@arti/shared"],
  "@arti/mcp-stdio": ["@arti/shared"],
  "@arti/cli": ["@arti/shared"],
  "@arti/inspector": ["@arti/shared"],
};

const SHARED_ALLOWED_RUNTIME_DEPS = new Set(["zod"]);
const WORKSPACE_ROOT_DIRS = ["packages", "apps"] as const;
const IGNORED_DIRS = new Set(["node_modules", "dist", ".turbo", "coverage"]);
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

export interface BoundaryViolation {
  readonly packageName: string;
  readonly filePath: string;
  readonly specifier: string;
  readonly reason: string;
}

export interface BoundaryCheckResult {
  readonly ok: boolean;
  readonly checkedPackages: readonly string[];
  readonly violations: readonly BoundaryViolation[];
}

interface PackageJsonShape {
  readonly name?: unknown;
  readonly dependencies?: Record<string, unknown>;
  readonly devDependencies?: Record<string, unknown>;
  readonly peerDependencies?: Record<string, unknown>;
  readonly optionalDependencies?: Record<string, unknown>;
}

interface WorkspacePackage {
  readonly name: string;
  readonly dir: string;
  readonly pkgJsonPath: string;
  readonly pkgJson: PackageJsonShape;
}

const FROM_SPECIFIER_RE =
  /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?[^;"']*?\s+from\s+["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|[\n;])\s*import\s+["']([^"']+)["']/g;

function extractStaticSpecifiers(source: string): string[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const specifiers: string[] = [];

  for (const regex of [FROM_SPECIFIER_RE, SIDE_EFFECT_IMPORT_RE]) {
    regex.lastIndex = 0;
    let match = regex.exec(withoutComments);
    while (match !== null) {
      const specifier = match[1];
      if (specifier !== undefined) {
        specifiers.push(specifier);
      }
      match = regex.exec(withoutComments);
    }
  }

  return specifiers;
}

function getArtiPackageName(specifier: string): string | null {
  if (!specifier.startsWith("@arti/")) {
    return null;
  }
  const parts = specifier.split("/");
  const scope = parts[0];
  const pkg = parts[1];
  if (scope === undefined || pkg === undefined || pkg.length === 0) {
    return null;
  }
  return `${scope}/${pkg}`;
}

function collectTypeScriptFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }

  const files: string[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTypeScriptFiles(fullPath));
    } else if (entry.isFile() && TS_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }

  return files;
}

function discoverWorkspacePackages(rootDir: string): WorkspacePackage[] {
  const packages: WorkspacePackage[] = [];

  for (const group of WORKSPACE_ROOT_DIRS) {
    const groupDir = path.join(rootDir, group);
    if (!fs.existsSync(groupDir)) {
      continue;
    }
    const entries = fs.readdirSync(groupDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const pkgDir = path.join(groupDir, entry.name);
      const pkgJsonPath = path.join(pkgDir, "package.json");
      if (!fs.existsSync(pkgJsonPath)) {
        continue;
      }
      const raw = fs.readFileSync(pkgJsonPath, "utf8");
      const parsed = JSON.parse(raw) as PackageJsonShape;
      if (typeof parsed.name !== "string" || parsed.name.length === 0) {
        continue;
      }
      packages.push({
        name: parsed.name,
        dir: path.resolve(pkgDir),
        pkgJsonPath: path.resolve(pkgJsonPath),
        pkgJson: parsed,
      });
    }
  }

  return packages.sort((a, b) => a.name.localeCompare(b.name));
}

function isPathInside(targetPath: string, parentDir: string): boolean {
  const rel = path.relative(parentDir, targetPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function checkWorkspaceBoundaries(rootDir: string): BoundaryCheckResult {
  const resolvedRoot = path.resolve(rootDir);
  const packages = discoverWorkspacePackages(resolvedRoot);
  const violations: BoundaryViolation[] = [];

  for (const pkg of packages) {
    const relPkgJson = path.relative(resolvedRoot, pkg.pkgJsonPath);
    const allowedDeps = ALLOWED_WORKSPACE_DEPS[pkg.name];

    if (allowedDeps === undefined) {
      violations.push({
        packageName: pkg.name,
        filePath: relPkgJson,
        specifier: pkg.name,
        reason: `Workspace package "${pkg.name}" is not declared in ALLOWED_WORKSPACE_DEPS.`,
      });
      continue;
    }

    const allowedSet = new Set(allowedDeps);

    // 1. Check @arti/shared runtime dependency restriction (only zod allowed).
    if (pkg.name === "@arti/shared" && pkg.pkgJson.dependencies !== undefined) {
      for (const depName of Object.keys(pkg.pkgJson.dependencies)) {
        if (!SHARED_ALLOWED_RUNTIME_DEPS.has(depName)) {
          violations.push({
            packageName: pkg.name,
            filePath: relPkgJson,
            specifier: depName,
            reason: `@arti/shared cannot have runtime dependency "${depName}" (only "zod" is allowed).`,
          });
        }
      }
    }

    // 2. Check package.json internal workspace dependencies against DAG.
    const depSections = [
      pkg.pkgJson.dependencies,
      pkg.pkgJson.devDependencies,
      pkg.pkgJson.peerDependencies,
      pkg.pkgJson.optionalDependencies,
    ];
    for (const section of depSections) {
      if (section === undefined) {
        continue;
      }
      for (const depName of Object.keys(section)) {
        const artiDep = getArtiPackageName(depName);
        if (artiDep !== null && !allowedSet.has(artiDep)) {
          violations.push({
            packageName: pkg.name,
            filePath: relPkgJson,
            specifier: depName,
            reason: `"${pkg.name}" is not allowed to depend on "${artiDep}". Allowed: [${allowedDeps.join(", ")}].`,
          });
        }
      }
    }

    // 3. Check TypeScript source static import/export specifiers.
    const tsFiles = collectTypeScriptFiles(pkg.dir);
    for (const filePath of tsFiles) {
      const relFilePath = path.relative(resolvedRoot, filePath);
      const source = fs.readFileSync(filePath, "utf8");
      const specifiers = extractStaticSpecifiers(source);

      for (const specifier of specifiers) {
        const artiDep = getArtiPackageName(specifier);
        if (artiDep !== null) {
          if (!allowedSet.has(artiDep)) {
            violations.push({
              packageName: pkg.name,
              filePath: relFilePath,
              specifier,
              reason: `"${pkg.name}" cannot import "${artiDep}". Allowed: [${allowedDeps.join(", ")}].`,
            });
          }
          continue;
        }

        if (specifier.startsWith(".")) {
          const resolvedTarget = path.resolve(path.dirname(filePath), specifier);
          if (!isPathInside(resolvedTarget, pkg.dir)) {
            const targetPkg = packages.find((candidate) =>
              isPathInside(resolvedTarget, candidate.dir),
            );
            const targetLabel =
              targetPkg !== undefined
                ? targetPkg.name
                : path.relative(resolvedRoot, resolvedTarget);
            violations.push({
              packageName: pkg.name,
              filePath: relFilePath,
              specifier,
              reason: `Relative import "${specifier}" escapes "${pkg.name}" into "${targetLabel}". Use allowed workspace package imports only.`,
            });
          }
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    checkedPackages: packages.map((p) => p.name),
    violations,
  };
}

function runCli(): void {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const result = checkWorkspaceBoundaries(rootDir);

  if (!result.ok) {
    console.error(`Boundary check failed with ${result.violations.length} violation(s):`);
    for (const violation of result.violations) {
      console.error(`  - [${violation.packageName}] ${violation.filePath}: ${violation.reason}`);
    }
    process.exit(1);
  }

  console.log(
    `Boundary check passed (${result.checkedPackages.length} workspace packages verified).`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  runCli();
}
