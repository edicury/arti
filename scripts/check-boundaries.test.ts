import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkWorkspaceBoundaries } from "./check-boundaries.js";

const tempDirs: string[] = [];

function createTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arti-boundaries-"));
  tempDirs.push(dir);
  return dir;
}

function writeWorkspaceFile(root: string, relPath: string, content: string): void {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("checkWorkspaceBoundaries", () => {
  it("passes when all package dependencies and imports follow the DAG", () => {
    const root = createTempWorkspace();

    writeWorkspaceFile(
      root,
      "packages/shared/package.json",
      JSON.stringify({
        name: "@arti/shared",
        dependencies: { zod: "^3.24.0" },
      }),
    );
    writeWorkspaceFile(root, "packages/shared/src/index.ts", "export const ok = true;\n");

    writeWorkspaceFile(
      root,
      "packages/storage/package.json",
      JSON.stringify({
        name: "@arti/storage",
        dependencies: { "@arti/shared": "workspace:*" },
      }),
    );
    writeWorkspaceFile(
      root,
      "packages/storage/src/index.ts",
      'import { ok } from "@arti/shared";\nexport const storageOk = ok;\n',
    );

    writeWorkspaceFile(
      root,
      "packages/compiler/package.json",
      JSON.stringify({
        name: "@arti/compiler",
        dependencies: {
          "@arti/shared": "workspace:*",
          "@arti/storage": "workspace:*",
        },
      }),
    );
    writeWorkspaceFile(
      root,
      "packages/compiler/src/index.ts",
      'import { ok } from "@arti/shared";\nimport { storageOk } from "@arti/storage";\nexport const ready = ok && storageOk;\n',
    );

    const result = checkWorkspaceBoundaries(root);
    expect(result.ok).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.checkedPackages).toEqual(["@arti/compiler", "@arti/shared", "@arti/storage"]);
  });

  it("fails when packages/shared imports @arti/db or escapes into apps/api", () => {
    const root = createTempWorkspace();

    writeWorkspaceFile(
      root,
      "packages/shared/package.json",
      JSON.stringify({
        name: "@arti/shared",
        dependencies: { zod: "^3.24.0" },
      }),
    );
    writeWorkspaceFile(
      root,
      "packages/shared/src/bad.ts",
      [
        'import { db } from "@arti/db";',
        'import { server } from "../../../apps/api/src/index.js";',
        "export const leak = { db, server };",
      ].join("\n"),
    );

    writeWorkspaceFile(
      root,
      "apps/api/package.json",
      JSON.stringify({
        name: "@arti/api",
        dependencies: { "@arti/shared": "workspace:*" },
      }),
    );
    writeWorkspaceFile(root, "apps/api/src/index.ts", "export const server = true;\n");

    const result = checkWorkspaceBoundaries(root);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(2);
    expect(result.violations[0]?.packageName).toBe("@arti/shared");
    expect(result.violations[0]?.specifier).toBe("@arti/db");
    expect(result.violations[1]?.packageName).toBe("@arti/shared");
    expect(result.violations[1]?.specifier).toBe("../../../apps/api/src/index.js");
  });

  it("fails when packages/shared declares runtime dependencies other than zod", () => {
    const root = createTempWorkspace();

    writeWorkspaceFile(
      root,
      "packages/shared/package.json",
      JSON.stringify({
        name: "@arti/shared",
        dependencies: { zod: "^3.24.0", lodash: "^4.17.21" },
      }),
    );

    const result = checkWorkspaceBoundaries(root);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.specifier).toBe("lodash");
  });

  it("fails when packages/compiler imports @arti/db", () => {
    const root = createTempWorkspace();

    writeWorkspaceFile(
      root,
      "packages/compiler/package.json",
      JSON.stringify({
        name: "@arti/compiler",
        dependencies: {
          "@arti/shared": "workspace:*",
          "@arti/db": "workspace:*",
        },
      }),
    );
    writeWorkspaceFile(
      root,
      "packages/compiler/src/index.ts",
      'import { db } from "@arti/db";\nexport const bad = db;\n',
    );

    const result = checkWorkspaceBoundaries(root);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(2);
    expect(result.violations.every((v) => v.packageName === "@arti/compiler")).toBe(true);
    expect(result.violations.every((v) => v.specifier === "@arti/db")).toBe(true);
  });
});
