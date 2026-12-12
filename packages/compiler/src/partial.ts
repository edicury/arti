import { compileArtifact } from "./compile.js";
import type { CompileCache, CompileInput, CompilerDiagnostic } from "./types.js";

export interface PartialCompileOptions {
  readonly signal?: AbortSignal | undefined;
  readonly cache?: CompileCache | undefined;
}

export type PartialCompileResult =
  | {
      readonly ok: true;
      readonly js: string;
      readonly css: string;
      readonly importMap: Record<string, string>;
      readonly durationMs: number;
      readonly cancelled: false;
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly CompilerDiagnostic[];
      readonly durationMs: number;
      readonly cancelled: boolean;
    };

export type PartialCompileSuccess = Extract<PartialCompileResult, { readonly ok: true }>;

export async function compilePartial(
  input: CompileInput,
  options?: PartialCompileOptions,
): Promise<PartialCompileResult> {
  const startMs = performance.now();
  const elapsed = (): number => Math.max(0, performance.now() - startMs);
  const isAborted = (): boolean => options?.signal?.aborted === true;

  if (isAborted()) {
    return {
      ok: false,
      diagnostics: [],
      durationMs: elapsed(),
      cancelled: true,
    };
  }

  try {
    const result = await compileArtifact(
      input,
      options?.cache !== undefined ? { cache: options.cache } : undefined,
    );

    if (isAborted()) {
      return {
        ok: false,
        diagnostics: [],
        durationMs: elapsed(),
        cancelled: true,
      };
    }

    if (result.ok) {
      return {
        ok: true,
        js: result.js,
        css: result.css,
        importMap: result.importMap,
        durationMs: elapsed(),
        cancelled: false,
      };
    }

    return {
      ok: false,
      diagnostics: result.diagnostics,
      durationMs: elapsed(),
      cancelled: false,
    };
  } catch (err: unknown) {
    if (isAborted()) {
      return {
        ok: false,
        diagnostics: [],
        durationMs: elapsed(),
        cancelled: true,
      };
    }

    return {
      ok: false,
      diagnostics: [
        {
          file: input.entrypoint,
          line: 1,
          column: 1,
          message: err instanceof Error ? err.message : String(err),
        },
      ],
      durationMs: elapsed(),
      cancelled: false,
    };
  }
}

export interface DebouncedPartialCompilerOptions {
  readonly debounceMs?: number | undefined;
  readonly cache?: CompileCache | undefined;
}

export type PartialCompileCallback = (result: PartialCompileResult) => void | Promise<void>;

interface PendingJob {
  readonly input: CompileInput;
  readonly onResult: PartialCompileCallback;
}

export class DebouncedPartialCompiler {
  private readonly debounceMs: number;
  private readonly cache: CompileCache | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlightController: AbortController | null = null;
  private pending: PendingJob | null = null;
  private activeRun: Promise<PartialCompileResult | null> | null = null;
  private _lastGoodResult: PartialCompileSuccess | null = null;
  private generation = 0;

  constructor(options?: DebouncedPartialCompilerOptions) {
    this.debounceMs = Math.max(0, options?.debounceMs ?? 250);
    this.cache = options?.cache;
  }

  get lastGoodResult(): PartialCompileSuccess | null {
    return this._lastGoodResult;
  }

  schedule(input: CompileInput, onResult: PartialCompileCallback): void {
    this.generation += 1;

    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.inFlightController !== null) {
      this.inFlightController.abort();
      this.inFlightController = null;
    }

    this.pending = { input, onResult };
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.executePending();
    }, this.debounceMs);
  }

  async flush(): Promise<PartialCompileResult | null> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.pending !== null) {
      return await this.executePending();
    }

    if (this.activeRun !== null) {
      return await this.activeRun;
    }

    return null;
  }

  cancel(): void {
    this.generation += 1;

    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    this.pending = null;

    if (this.inFlightController !== null) {
      this.inFlightController.abort();
      this.inFlightController = null;
    }
  }

  private executePending(): Promise<PartialCompileResult | null> {
    const job = this.pending;
    if (job === null) {
      return Promise.resolve(null);
    }
    this.pending = null;

    const runGeneration = this.generation;
    const controller = new AbortController();
    this.inFlightController = controller;

    const runPromise = (async (): Promise<PartialCompileResult | null> => {
      const result = await compilePartial(job.input, {
        signal: controller.signal,
        cache: this.cache,
      });

      if (this.inFlightController === controller) {
        this.inFlightController = null;
      }

      if (runGeneration !== this.generation || controller.signal.aborted || result.cancelled) {
        return {
          ok: false,
          diagnostics: [],
          durationMs: result.durationMs,
          cancelled: true,
        };
      }

      if (result.ok) {
        this._lastGoodResult = result;
      }

      await job.onResult(result);
      return result;
    })();

    this.activeRun = runPromise;
    void runPromise.finally(() => {
      if (this.activeRun === runPromise) {
        this.activeRun = null;
      }
    });

    return runPromise;
  }
}
