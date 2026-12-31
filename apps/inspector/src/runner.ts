import {
  type InspectionConsoleEntry,
  type InspectionFailedRequest,
  type InspectionLayoutMetrics,
  type InspectionReport,
  type InspectionStatus,
  type InternalInspectRequest,
  type InternalThumbnailRequest,
  resolveViewportSize,
} from "@arti/shared";
import { type Browser, type BrowserContext, chromium, type Request } from "playwright-core";
import { isAllowedInspectorRequestUrl } from "./ssrf.js";

export interface InspectorRunResult {
  report: InspectionReport;
  screenshotPng?: Uint8Array | undefined;
}

export interface InspectionRunner {
  inspect(input: InternalInspectRequest, opts: { timeoutMs: number }): Promise<InspectorRunResult>;
  thumbnail(input: InternalThumbnailRequest, opts: { timeoutMs: number }): Promise<Uint8Array>;
  isReady(): boolean;
  close(): Promise<void>;
}

export interface PlaywrightInspectionRunnerOptions {
  previewOrigin: string;
  allowedCdnOrigins?: readonly string[];
  maxConsoleEntries?: number;
  maxScreenshotBytes?: number;
  /** Close idle Chromium after this many ms (0 disables auto-close). Default: 300_000 (5 min). */
  idleCloseMs?: number;
  /** Optional custom launcher (primarily for tests). */
  launchBrowser?: () => Promise<Browser>;
}

export class InspectorTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Inspection job timed out after ${timeoutMs}ms`);
    this.name = "InspectorTimeoutError";
  }
}

interface EvaluatedDomMetrics {
  layout: InspectionLayoutMetrics;
  a11ySummary: string | null;
}

function mapConsoleLevel(playwrightType: string): InspectionConsoleEntry["level"] {
  switch (playwrightType) {
    case "error":
      return "error";
    case "warning":
      return "warn";
    case "info":
      return "info";
    default:
      return "log";
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new InspectorTimeoutError(timeoutMs));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function closeContextSafely(context: BrowserContext | null): Promise<void> {
  if (context === null) {
    return;
  }
  try {
    await withTimeout(context.close(), 3_000);
  } catch {
    // Best-effort cleanup if browser/context is already torn down or wedged.
  }
}

export class PlaywrightInspectionRunner implements InspectionRunner {
  private readonly previewOrigin: string;
  private readonly allowedCdnOrigins: readonly string[];
  private readonly maxConsoleEntries: number;
  private readonly maxScreenshotBytes: number;
  private readonly idleCloseMs: number;
  private readonly launchBrowser: () => Promise<Browser>;
  private browser: Browser | null = null;
  private launchPromise: Promise<Browser> | null = null;
  private activeJobs = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: PlaywrightInspectionRunnerOptions) {
    this.previewOrigin = options.previewOrigin;
    this.allowedCdnOrigins = options.allowedCdnOrigins ?? [];
    this.maxConsoleEntries = options.maxConsoleEntries ?? 100;
    this.maxScreenshotBytes = options.maxScreenshotBytes ?? 2_097_152;
    this.idleCloseMs = options.idleCloseMs ?? 300_000;
    this.launchBrowser = options.launchBrowser ?? (() => chromium.launch({ headless: true }));
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer();
    if (this.idleCloseMs <= 0 || this.activeJobs > 0 || !this.browser?.isConnected()) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.activeJobs > 0) {
        return;
      }
      console.info(
        JSON.stringify({
          level: "info",
          service: "inspector",
          event: "browser_idle_close",
          idleCloseMs: this.idleCloseMs,
          msg: "Closing idle Chromium browser to release memory",
        }),
      );
      void this.close().catch((err: unknown) => {
        console.error("Error while closing idle Playwright browser:", err);
      });
    }, this.idleCloseMs);
    this.idleTimer.unref();
  }

  isReady(): boolean {
    return this.browser?.isConnected() ?? false;
  }

  async close(): Promise<void> {
    this.clearIdleTimer();
    const current = this.browser;
    this.browser = null;
    this.launchPromise = null;
    if (current?.isConnected()) {
      await current.close();
    }
  }

  private async getBrowser(): Promise<Browser> {
    const existing = this.browser;
    if (existing?.isConnected()) {
      return existing;
    }

    if (this.launchPromise !== null) {
      return this.launchPromise;
    }

    this.browser = null;
    const launch = this.launchBrowser()
      .then((launched) => {
        this.browser = launched;
        this.launchPromise = null;
        launched.on("disconnected", () => {
          if (this.browser === launched) {
            this.browser = null;
            this.clearIdleTimer();
          }
        });
        return launched;
      })
      .catch((error: unknown) => {
        this.launchPromise = null;
        throw error;
      });

    this.launchPromise = launch;
    return launch;
  }

  async inspect(
    input: InternalInspectRequest,
    opts: { timeoutMs: number },
  ): Promise<InspectorRunResult> {
    const startedAt = Date.now();
    const deadline = startedAt + opts.timeoutMs;
    const remainingMs = (): number => Math.max(100, deadline - Date.now());
    const viewport = resolveViewportSize(input.viewport);

    let context: BrowserContext | null = null;

    const runJob = async (): Promise<InspectorRunResult> => {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        viewport,
        ignoreHTTPSErrors: false,
      });

      const page = await context.newPage();
      page.setDefaultTimeout(opts.timeoutMs);
      page.setDefaultNavigationTimeout(opts.timeoutMs);

      const consoleEntries: InspectionConsoleEntry[] = [];
      const pageErrors: string[] = [];
      const failedRequests: InspectionFailedRequest[] = [];
      const blockedRequests = new Set<Request>();

      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = request.url();
        const decision = isAllowedInspectorRequestUrl(
          url,
          this.previewOrigin,
          this.allowedCdnOrigins,
        );
        if (!decision.allowed) {
          blockedRequests.add(request);
          const reason = decision.reason ?? "Blocked by SSRF policy";
          console.warn(
            JSON.stringify({
              level: "warn",
              service: "inspector",
              event: "ssrf_blocked",
              url,
              reason,
            }),
          );
          if (failedRequests.length < this.maxConsoleEntries) {
            failedRequests.push({
              url,
              status: null,
              reason,
              blocked: true,
            });
          }
          await route.abort("blockedbyclient");
          return;
        }
        await route.continue();
      });

      page.on("console", (msg) => {
        if (consoleEntries.length >= this.maxConsoleEntries) {
          return;
        }
        consoleEntries.push({
          level: mapConsoleLevel(msg.type()),
          text: msg.text(),
        });
      });

      page.on("pageerror", (error) => {
        if (pageErrors.length >= this.maxConsoleEntries) {
          return;
        }
        pageErrors.push(error.stack ?? error.message);
      });

      page.on("response", (response) => {
        if (response.status() < 400 || failedRequests.length >= this.maxConsoleEntries) {
          return;
        }
        failedRequests.push({
          url: response.url(),
          status: response.status(),
          reason: response.statusText() || `HTTP ${response.status()}`,
          blocked: false,
        });
      });

      page.on("requestfailed", (request) => {
        if (blockedRequests.has(request) || failedRequests.length >= this.maxConsoleEntries) {
          return;
        }
        failedRequests.push({
          url: request.url(),
          status: null,
          reason: request.failure()?.errorText ?? "Request failed",
          blocked: false,
        });
      });

      await page.goto(input.previewUrl, {
        waitUntil: "load",
        timeout: remainingMs(),
      });

      if (typeof page.waitForLoadState === "function") {
        await page
          .waitForLoadState("networkidle", { timeout: Math.min(3_000, remainingMs()) })
          .catch(() => undefined);
      }

      if (input.waitMs > 0) {
        const waitDuration = Math.min(input.waitMs, remainingMs());
        await page.waitForTimeout(waitDuration);
      }

      const evaluated: EvaluatedDomMetrics = await page.evaluate(() => {
        const root = document.getElementById("root") ?? document.body ?? document.documentElement;
        const rect = root ? root.getBoundingClientRect() : { width: 0, height: 0 };
        const rootWidth = Math.round(rect.width);
        const rootHeight = Math.round(rect.height);
        const docEl = document.documentElement;
        const hasHorizontalOverflow = docEl ? docEl.scrollWidth > window.innerWidth + 1 : false;
        const elementCount = root ? root.querySelectorAll("*").length : 0;
        const textLength = (root?.textContent ?? "").trim().length;
        const hasVisualElement = root
          ? root.querySelector("svg, canvas, img, video, iframe") !== null
          : false;
        const blankRender =
          rootWidth <= 0 ||
          rootHeight <= 0 ||
          (elementCount === 0 && textLength === 0 && !hasVisualElement);

        const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6").length;
        const interactive = document.querySelectorAll(
          "a[href], button, input, select, textarea, [role='button']",
        ).length;
        const landmarks = Array.from(
          document.querySelectorAll(
            "main, nav, header, footer, aside, [role='main'], [role='navigation']",
          ),
        )
          .slice(0, 6)
          .map((el) => el.getAttribute("role") ?? el.tagName.toLowerCase());
        const title = document.title.trim();
        const parts: string[] = [];
        if (title.length > 0) {
          parts.push(`title=${title.slice(0, 80)}`);
        }
        parts.push(`headings=${headings}`);
        parts.push(`interactive=${interactive}`);
        if (landmarks.length > 0) {
          parts.push(`landmarks=${landmarks.join(",")}`);
        }

        return {
          layout: {
            rootWidth,
            rootHeight,
            hasHorizontalOverflow,
            elementCount,
            blankRender,
          },
          a11ySummary: parts.length > 0 ? parts.join("; ") : null,
        };
      });

      let screenshotPng: Uint8Array | undefined;
      if (input.captureScreenshot) {
        const buffer = await page.screenshot({
          type: "png",
          fullPage: false,
          timeout: remainingMs(),
        });
        const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        if (bytes.byteLength <= this.maxScreenshotBytes) {
          screenshotPng = bytes;
        } else {
          console.warn(
            JSON.stringify({
              level: "warn",
              service: "inspector",
              event: "screenshot_too_large",
              bytes: bytes.byteLength,
              maxBytes: this.maxScreenshotBytes,
            }),
          );
        }
      }

      const hasConsoleErrors = consoleEntries.some((entry) => entry.level === "error");
      const hasIssues =
        hasConsoleErrors ||
        pageErrors.length > 0 ||
        failedRequests.length > 0 ||
        evaluated.layout.blankRender;
      const status: InspectionStatus = hasIssues ? "issues_detected" : "passed";

      const report: InspectionReport = {
        status,
        viewport: input.viewport,
        consoleEntries,
        pageErrors,
        failedRequests,
        layout: evaluated.layout,
        a11ySummary: evaluated.a11ySummary,
        durationMs: Math.max(0, Date.now() - startedAt),
      };

      return {
        report,
        screenshotPng,
      };
    };

    this.activeJobs += 1;
    this.clearIdleTimer();
    try {
      return await withTimeout(runJob(), opts.timeoutMs);
    } finally {
      await closeContextSafely(context);
      this.activeJobs = Math.max(0, this.activeJobs - 1);
      this.scheduleIdleClose();
    }
  }

  async thumbnail(
    input: InternalThumbnailRequest,
    opts: { timeoutMs: number },
  ): Promise<Uint8Array> {
    const deadline = Date.now() + opts.timeoutMs;
    const remainingMs = (): number => Math.max(100, deadline - Date.now());

    let context: BrowserContext | null = null;

    const runJob = async (): Promise<Uint8Array> => {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        viewport: { width: input.width, height: input.height },
        ignoreHTTPSErrors: false,
      });

      const page = await context.newPage();
      page.setDefaultTimeout(opts.timeoutMs);
      page.setDefaultNavigationTimeout(opts.timeoutMs);

      await page.route("**/*", async (route) => {
        const url = route.request().url();
        const decision = isAllowedInspectorRequestUrl(
          url,
          this.previewOrigin,
          this.allowedCdnOrigins,
        );
        if (!decision.allowed) {
          console.warn(
            JSON.stringify({
              level: "warn",
              service: "inspector",
              event: "ssrf_blocked",
              url,
              reason: decision.reason ?? "Blocked by SSRF policy",
            }),
          );
          await route.abort("blockedbyclient");
          return;
        }
        await route.continue();
      });

      await page.goto(input.previewUrl, {
        waitUntil: "load",
        timeout: remainingMs(),
      });

      await page.waitForTimeout(Math.min(300, remainingMs()));

      const buffer = await page.screenshot({
        type: "png",
        fullPage: false,
        timeout: remainingMs(),
      });
      const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
      if (bytes.byteLength > this.maxScreenshotBytes) {
        throw new Error(
          `Thumbnail exceeds maximum allowed size (${bytes.byteLength} > ${this.maxScreenshotBytes} bytes)`,
        );
      }
      return bytes;
    };

    this.activeJobs += 1;
    this.clearIdleTimer();
    try {
      return await withTimeout(runJob(), opts.timeoutMs);
    } finally {
      await closeContextSafely(context);
      this.activeJobs = Math.max(0, this.activeJobs - 1);
      this.scheduleIdleClose();
    }
  }
}
