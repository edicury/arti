import { describe, expect, it } from "vitest";
import {
  MAX_VFS_PATH_LENGTH,
  normalizeVfsPath,
  VfsPathError,
  validateVfsFileMap,
  vfsPathSchema,
} from "./index.js";

describe("normalizeVfsPath", () => {
  it("accepts valid relative POSIX paths", () => {
    expect(normalizeVfsPath("App.tsx")).toBe("App.tsx");
    expect(normalizeVfsPath("src/components/Button.tsx")).toBe("src/components/Button.tsx");
    expect(normalizeVfsPath(".env.example")).toBe(".env.example");
    expect(normalizeVfsPath("a..b/file...txt")).toBe("a..b/file...txt");
  });

  it("collapses consecutive slashes in valid POSIX paths", () => {
    expect(normalizeVfsPath("src//utils///math.ts")).toBe("src/utils/math.ts");
  });

  it("accepts paths at exactly the maximum length", () => {
    const exactMax = "a".repeat(MAX_VFS_PATH_LENGTH);
    expect(normalizeVfsPath(exactMax)).toBe(exactMax);
  });

  it("rejects empty paths, leading/trailing slashes, dot segments, backslashes, control chars, and oversized paths", () => {
    const invalidPaths = [
      "",
      "/",
      "/etc/passwd",
      "src/",
      "src/dir/",
      ".",
      "..",
      "./App.tsx",
      "../secret.txt",
      "src/../secret.txt",
      "src/./App.tsx",
      "src/..",
      "src/.",
      "src\\App.tsx",
      "App.tsx\0.png",
      "src/file\nname.ts",
      "src/file\tname.ts",
      "src/file\x7fname.ts",
      "a".repeat(MAX_VFS_PATH_LENGTH + 1),
    ];

    for (const badPath of invalidPaths) {
      expect(() => normalizeVfsPath(badPath), `Expected "${badPath}" to fail`).toThrow(
        VfsPathError,
      );
      expect(vfsPathSchema.safeParse(badPath).success).toBe(false);
    }
  });

  it("normalizes valid paths through vfsPathSchema", () => {
    expect(vfsPathSchema.parse("src//App.tsx")).toBe("src/App.tsx");
  });
});

describe("validateVfsFileMap", () => {
  it("normalizes all keys and preserves values", () => {
    const result = validateVfsFileMap({
      "App.tsx": "export default function App() {}",
      "src//utils///format.ts": "export const fmt = () => '';",
    });

    expect(result).toEqual({
      "App.tsx": "export default function App() {}",
      "src/utils/format.ts": "export const fmt = () => '';",
    });
  });

  it("rejects case-insensitive path collisions", () => {
    expect(() =>
      validateVfsFileMap({
        "App.tsx": "a",
        "app.tsx": "b",
      }),
    ).toThrow(VfsPathError);

    expect(() =>
      validateVfsFileMap({
        "src/Components/Card.tsx": "a",
        "src/components/card.tsx": "b",
      }),
    ).toThrow(/collision/i);
  });

  it("rejects collisions caused by collapsing consecutive slashes", () => {
    expect(() =>
      validateVfsFileMap({
        "src/app.ts": "a",
        "src//app.ts": "b",
      }),
    ).toThrow(VfsPathError);
  });

  it("rejects maps containing any invalid VFS path", () => {
    expect(() =>
      validateVfsFileMap({
        "App.tsx": "ok",
        "../escape.ts": "bad",
      }),
    ).toThrow(VfsPathError);
  });
});
