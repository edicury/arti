import { afterEach, describe, expect, it, vi } from "vitest";
import { compilePartial, DebouncedPartialCompiler, type PartialCompileResult } from "./partial.js";
import type { CompileInput } from "./types.js";

function makeInput(source: string, treeHash = "0".repeat(64)): CompileInput {
  return {
    files: {
      "App.tsx": source,
    },
    entrypoint: "App.tsx",
    mimeType: "application/vnd.arti.react",
    treeHash,
  };
}

describe("compilePartial", () => {
  it("compiles valid TSX and returns ok: true with cancelled: false", async () => {
    const input = makeInput(
      `export default function App() {
  return <div className="hello">Hello World</div>;
}`,
    );

    const result = await compilePartial(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cancelled).toBe(false);
      expect(result.js).toContain("Hello World");
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(result.importMap).toBeDefined();
    }
  });

  it("returns structured diagnostics without throwing on truncated TSX syntax error", async () => {
    const input = makeInput(
      `export default function App() {
  return (
    <div className="broken">
      <span>Unclosed tag
  );
}`,
    );

    const result = await compilePartial(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.cancelled).toBe(false);
      expect(result.diagnostics.length).toBeGreaterThan(0);
      const first = result.diagnostics[0];
      expect(first?.file).toBe("App.tsx");
      expect(first?.line).toBeGreaterThanOrEqual(1);
      expect(first?.column).toBeGreaterThanOrEqual(1);
      expect(first?.message.length).toBeGreaterThan(0);
    }
  });

  it("respects an already-aborted AbortSignal", async () => {
    const controller = new AbortController();
    controller.abort();

    const input = makeInput(`export default function App() { return <div />; }`);
    const result = await compilePartial(input, { signal: controller.signal });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.cancelled).toBe(true);
      expect(result.diagnostics).toEqual([]);
    }
  });
});

describe("DebouncedPartialCompiler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("coalesces rapid bursts into a single compile for the latest input", async () => {
    const compiler = new DebouncedPartialCompiler({ debounceMs: 40 });
    const results: PartialCompileResult[] = [];

    compiler.schedule(
      makeInput(`export default function App() { return <div>v1</div>; }`, "1".repeat(64)),
      (r) => {
        results.push(r);
      },
    );
    compiler.schedule(
      makeInput(`export default function App() { return <div>v2</div>; }`, "2".repeat(64)),
      (r) => {
        results.push(r);
      },
    );
    compiler.schedule(
      makeInput(`export default function App() { return <div>v3</div>; }`, "3".repeat(64)),
      (r) => {
        results.push(r);
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(results).toHaveLength(1);
    const only = results[0];
    expect(only?.ok).toBe(true);
    if (only?.ok) {
      expect(only.js).toContain("v3");
    }
    expect(compiler.lastGoodResult?.js).toContain("v3");
  });

  it("preserves lastGoodResult across mid-stream syntax errors and updates on recovery", async () => {
    const compiler = new DebouncedPartialCompiler({ debounceMs: 250 });
    const received: PartialCompileResult[] = [];

    // 1. Valid frame
    compiler.schedule(
      makeInput(`export default function App() { return <h1>Good v1</h1>; }`, "a".repeat(64)),
      (r) => {
        received.push(r);
      },
    );
    const first = await compiler.flush();
    expect(first?.ok).toBe(true);
    expect(compiler.lastGoodResult?.js).toContain("Good v1");

    // 2. Broken mid-stream chunk
    compiler.schedule(
      makeInput(`export default function App() { return <h1>Broken`, "b".repeat(64)),
      (r) => {
        received.push(r);
      },
    );
    const second = await compiler.flush();
    expect(second?.ok).toBe(false);
    if (second !== null && !second.ok) {
      expect(second.cancelled).toBe(false);
      expect(second.diagnostics.length).toBeGreaterThan(0);
    }
    // Last good result must still be Good v1
    expect(compiler.lastGoodResult?.js).toContain("Good v1");

    // 3. Recovery valid chunk
    compiler.schedule(
      makeInput(`export default function App() { return <h1>Good v2</h1>; }`, "c".repeat(64)),
      (r) => {
        received.push(r);
      },
    );
    const third = await compiler.flush();
    expect(third?.ok).toBe(true);
    expect(compiler.lastGoodResult?.js).toContain("Good v2");
    expect(received).toHaveLength(3);
  });

  it("cancels pending scheduled compilation without invoking onResult", async () => {
    const compiler = new DebouncedPartialCompiler({ debounceMs: 50 });
    const onResult = vi.fn();

    compiler.schedule(
      makeInput(`export default function App() { return <div>Cancelled</div>; }`),
      onResult,
    );
    compiler.cancel();

    await new Promise((resolve) => setTimeout(resolve, 90));

    expect(onResult).not.toHaveBeenCalled();
    expect(compiler.lastGoodResult).toBeNull();
  });
});
