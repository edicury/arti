import type {
  InspectionReport,
  InternalInspectRequest,
  InternalThumbnailRequest,
} from "@arti/shared";
import { describe, expect, it } from "vitest";
import { createInspectorApp } from "./app.js";
import { type InspectorConfig, parseInspectorConfig } from "./config.js";
import { type InspectionRunner, type InspectorRunResult, InspectorTimeoutError } from "./runner.js";
import { ConcurrencySemaphore } from "./semaphore.js";
import {
  assertAllowedPreviewTarget,
  isAllowedInspectorRequestUrl,
  PreviewTargetError,
} from "./ssrf.js";

const TEST_PREVIEW_ORIGIN = "http://localhost:4001";
const TEST_TOKEN = "test-inspector-secret-token";

const SAMPLE_PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function createTestConfig(overrides: Partial<InspectorConfig> = {}): InspectorConfig {
  return {
    ...parseInspectorConfig({}),
    previewOrigin: TEST_PREVIEW_ORIGIN,
    internalToken: TEST_TOKEN,
    concurrency: 2,
    timeoutMs: 5_000,
    ...overrides,
  };
}

function createMockRunner(overrides: Partial<InspectionRunner> = {}): InspectionRunner {
  const defaultReport: InspectionReport = {
    status: "passed",
    viewport: "desktop",
    consoleEntries: [],
    pageErrors: [],
    failedRequests: [],
    layout: {
      rootWidth: 1280,
      rootHeight: 720,
      hasHorizontalOverflow: false,
      elementCount: 12,
      blankRender: false,
    },
    a11ySummary: "title=Test; headings=1; interactive=2",
    durationMs: 42,
  };

  return {
    async inspect(
      input: InternalInspectRequest,
      _opts: { timeoutMs: number },
    ): Promise<InspectorRunResult> {
      return {
        report: {
          ...defaultReport,
          viewport: input.viewport,
        },
        screenshotPng: input.captureScreenshot ? SAMPLE_PNG_BYTES : undefined,
      };
    },
    async thumbnail(
      _input: InternalThumbnailRequest,
      _opts: { timeoutMs: number },
    ): Promise<Uint8Array> {
      return SAMPLE_PNG_BYTES;
    },
    isReady(): boolean {
      return true;
    },
    async close(): Promise<void> {
      // no-op
    },
    ...overrides,
  };
}

describe("SSRF & egress allowlist", () => {
  it("allows exact PREVIEW_ORIGIN, data:, and blob: URLs", () => {
    expect(
      isAllowedInspectorRequestUrl(
        "http://localhost:4001/p/art_123/index.html",
        TEST_PREVIEW_ORIGIN,
      ),
    ).toEqual({ allowed: true });

    expect(
      isAllowedInspectorRequestUrl("data:image/png;base64,iVBORw0KGgo=", TEST_PREVIEW_ORIGIN),
    ).toEqual({ allowed: true });

    expect(
      isAllowedInspectorRequestUrl(
        "blob:http://localhost:4001/550e8400-e29b-41d4-a716-446655440000",
        TEST_PREVIEW_ORIGIN,
      ),
    ).toEqual({ allowed: true });
  });

  it("blocks cloud metadata, loopback, RFC 1918 private IPs, IPv6 loopback, and external hosts", () => {
    const blockedUrls = [
      "http://169.254.169.254/latest/meta-data",
      "http://127.0.0.1:4000/v1/artifacts",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://192.168.1.1/",
      "http://[::1]:4001/",
      "https://evil.example.com/",
      "http://localhost:4000/v1/artifacts",
      "file:///etc/passwd",
    ];

    for (const url of blockedUrls) {
      const result = isAllowedInspectorRequestUrl(url, TEST_PREVIEW_ORIGIN);
      expect(result.allowed, `expected ${url} to be blocked`).toBe(false);
      expect(result.reason).toBeTruthy();
    }
  });

  it("assertAllowedPreviewTarget allows PREVIEW_ORIGIN and throws on other origins or non-HTTP schemes", () => {
    expect(() =>
      assertAllowedPreviewTarget("http://localhost:4001/p/art_1/index.html", TEST_PREVIEW_ORIGIN),
    ).not.toThrow();

    expect(() =>
      assertAllowedPreviewTarget("http://169.254.169.254/latest/meta-data", TEST_PREVIEW_ORIGIN),
    ).toThrow(PreviewTargetError);

    expect(() =>
      assertAllowedPreviewTarget("https://evil.example.com/index.html", TEST_PREVIEW_ORIGIN),
    ).toThrow(PreviewTargetError);

    expect(() =>
      assertAllowedPreviewTarget("data:text/html,<h1>hi</h1>", TEST_PREVIEW_ORIGIN),
    ).toThrow(PreviewTargetError);
  });
});

describe("ConcurrencySemaphore", () => {
  it("bounds parallel jobs to configured concurrency and tracks active/pending counts", async () => {
    const semaphore = new ConcurrencySemaphore(2);
    let currentInFlight = 0;
    let peakInFlight = 0;
    let peakPending = 0;

    const releaseResolvers: Array<() => void> = [];

    const startJob = () =>
      semaphore.run(async () => {
        currentInFlight += 1;
        peakInFlight = Math.max(peakInFlight, currentInFlight);
        peakPending = Math.max(peakPending, semaphore.pendingCount);
        await new Promise<void>((resolve) => {
          releaseResolvers.push(resolve);
        });
        currentInFlight -= 1;
      });

    const jobs = [startJob(), startJob(), startJob(), startJob()];

    // Let microtasks queue up.
    await Promise.resolve();
    expect(semaphore.activeCount).toBe(2);
    expect(semaphore.pendingCount).toBe(2);

    while (releaseResolvers.length > 0 || semaphore.activeCount > 0) {
      const resolver = releaseResolvers.shift();
      if (resolver !== undefined) {
        resolver();
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    await Promise.all(jobs);

    expect(peakInFlight).toBe(2);
    expect(peakPending).toBeGreaterThanOrEqual(1);
    expect(semaphore.activeCount).toBe(0);
    expect(semaphore.pendingCount).toBe(0);
  });

  it("releases slots even when a job throws or times out", async () => {
    const semaphore = new ConcurrencySemaphore(1);

    await expect(
      semaphore.run(async () => {
        throw new InspectorTimeoutError(100);
      }),
    ).rejects.toThrow(InspectorTimeoutError);

    expect(semaphore.activeCount).toBe(0);
    expect(semaphore.pendingCount).toBe(0);

    const value = await semaphore.run(async () => "recovered");
    expect(value).toBe("recovered");
    expect(semaphore.activeCount).toBe(0);
  });
});

describe("Inspector HTTP endpoints", () => {
  it("returns pool metrics on GET /health", async () => {
    let resolveInFlight: (() => void) | undefined;
    const runner = createMockRunner({
      isReady: () => true,
      async inspect(input) {
        await new Promise<void>((resolve) => {
          resolveInFlight = resolve;
        });
        return {
          report: {
            status: "passed",
            viewport: input.viewport,
            consoleEntries: [],
            pageErrors: [],
            failedRequests: [],
            layout: {
              rootWidth: 1280,
              rootHeight: 720,
              hasHorizontalOverflow: false,
              elementCount: 5,
              blankRender: false,
            },
            a11ySummary: null,
            durationMs: 10,
          },
        };
      },
    });

    const app = createInspectorApp({ config: createTestConfig({ concurrency: 3 }), runner });

    const initialRes = await app.request("/health");
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({
      status: "ok",
      service: "inspector",
      activeJobs: 0,
      maxConcurrency: 3,
      browserReady: true,
    });

    const inspectPromise = app.request("/internal/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: JSON.stringify({
        previewUrl: "http://localhost:4001/p/art_1/index.html",
      }),
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    const busyRes = await app.request("/health");
    expect(busyRes.status).toBe(200);
    expect(await busyRes.json()).toEqual({
      status: "ok",
      service: "inspector",
      activeJobs: 1,
      maxConcurrency: 3,
      browserReady: true,
    });

    resolveInFlight?.();
    const inspectRes = await inspectPromise;
    expect(inspectRes.status).toBe(200);

    const afterRes = await app.request("/health");
    expect(await afterRes.json()).toEqual({
      status: "ok",
      service: "inspector",
      activeJobs: 0,
      maxConcurrency: 3,
      browserReady: true,
    });
  });

  it("enforces X-Inspector-Token on /internal/* endpoints", async () => {
    const app = createInspectorApp({
      config: createTestConfig(),
      runner: createMockRunner(),
    });

    const payload = JSON.stringify({
      previewUrl: "http://localhost:4001/p/art_1/index.html",
    });

    const missingInspect = await app.request("/internal/inspect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    expect(missingInspect.status).toBe(401);

    const wrongInspect = await app.request("/internal/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": "wrong-token",
      },
      body: payload,
    });
    expect(wrongInspect.status).toBe(401);

    const missingThumb = await app.request("/internal/thumbnail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    expect(missingThumb.status).toBe(401);

    const validInspect = await app.request("/internal/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: payload,
    });
    expect(validInspect.status).toBe(200);
  });

  it("rejects non-PREVIEW_ORIGIN previewUrl with 400 on inspect and thumbnail", async () => {
    const app = createInspectorApp({
      config: createTestConfig(),
      runner: createMockRunner(),
    });

    const inspectRes = await app.request("/internal/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: JSON.stringify({
        previewUrl: "http://169.254.169.254/latest/meta-data",
      }),
    });
    expect(inspectRes.status).toBe(400);

    const thumbRes = await app.request("/internal/thumbnail", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: JSON.stringify({
        previewUrl: "https://evil.example.com/payload",
      }),
    });
    expect(thumbRes.status).toBe(400);
  });

  it("returns issues_detected report with blank render, console errors, and base64 screenshot", async () => {
    const brokenReport: InspectionReport = {
      status: "issues_detected",
      viewport: "desktop",
      consoleEntries: [{ level: "error", text: "ReferenceError: foo is not defined" }],
      pageErrors: ["ReferenceError: foo is not defined"],
      failedRequests: [
        {
          url: "https://evil.example.com/leak",
          status: null,
          reason: "Blocked request to disallowed origin https://evil.example.com",
          blocked: true,
        },
      ],
      layout: {
        rootWidth: 1280,
        rootHeight: 0,
        hasHorizontalOverflow: false,
        elementCount: 0,
        blankRender: true,
      },
      a11ySummary: "headings=0; interactive=0",
      durationMs: 120,
    };

    const app = createInspectorApp({
      config: createTestConfig(),
      runner: createMockRunner({
        async inspect() {
          return {
            report: brokenReport,
            screenshotPng: SAMPLE_PNG_BYTES,
          };
        },
      }),
    });

    const res = await app.request("/internal/inspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: JSON.stringify({
        previewUrl: "http://localhost:4001/p/art_broken/index.html",
        viewport: "desktop",
        waitMs: 100,
        captureScreenshot: true,
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      report: InspectionReport;
      screenshotBase64?: string;
    };
    expect(body.report.status).toBe("issues_detected");
    expect(body.report.layout.blankRender).toBe(true);
    expect(body.report.consoleEntries).toEqual([
      { level: "error", text: "ReferenceError: foo is not defined" },
    ]);
    expect(body.screenshotBase64).toBe(Buffer.from(SAMPLE_PNG_BYTES).toString("base64"));
  });

  it("returns PNG bytes with image/png Content-Type on POST /internal/thumbnail", async () => {
    const app = createInspectorApp({
      config: createTestConfig(),
      runner: createMockRunner(),
    });

    const res = await app.request("/internal/thumbnail", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Inspector-Token": TEST_TOKEN,
      },
      body: JSON.stringify({
        previewUrl: "http://localhost:4001/p/art_ok/index.html",
        width: 1200,
        height: 630,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(bytes).toEqual(SAMPLE_PNG_BYTES);
  });
});
