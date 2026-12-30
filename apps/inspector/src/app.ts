import { createHash, timingSafeEqual } from "node:crypto";
import {
  formatHealthzPayload,
  internalInspectRequestSchema,
  internalThumbnailRequestSchema,
  MetricsRegistry,
  PROMETHEUS_CONTENT_TYPE,
} from "@arti/shared";
import { Hono } from "hono";
import type { InspectorConfig } from "./config.js";
import {
  type InspectionRunner,
  InspectorTimeoutError,
  PlaywrightInspectionRunner,
} from "./runner.js";
import { ConcurrencySemaphore } from "./semaphore.js";
import { assertAllowedPreviewTarget, PreviewTargetError } from "./ssrf.js";

export interface CreateInspectorAppOptions {
  config: InspectorConfig;
  runner?: InspectionRunner;
}

const INSPECTOR_VERSION = "0.1.0";

function isValidInspectorToken(provided: string | undefined, expected: string): boolean {
  if (provided === undefined || provided.length === 0) {
    return false;
  }
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function isAuthorizedMetricsRequest(
  authHeader: string | undefined,
  expectedToken: string,
): boolean {
  if (authHeader === undefined) {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return isValidInspectorToken(match?.[1], expectedToken);
}

export function createInspectorApp(options: CreateInspectorAppOptions): Hono {
  const { config } = options;
  const runner =
    options.runner ??
    new PlaywrightInspectionRunner({
      previewOrigin: config.previewOrigin,
      allowedCdnOrigins: config.allowedCdnOrigins,
      maxConsoleEntries: config.maxConsoleEntries,
      maxScreenshotBytes: config.maxScreenshotBytes,
      idleCloseMs: config.idleCloseMs,
    });
  const semaphore = new ConcurrencySemaphore(config.concurrency);

  const app = new Hono();
  const startedAtMs = Date.now();
  const metrics = new MetricsRegistry();

  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const durationMs = Date.now() - start;
    metrics.incCounter(
      "arti_http_requests_total",
      { service: "inspector", method: c.req.method, status: String(c.res.status) },
      1,
      "Total HTTP requests handled",
    );
    metrics.observeDurationMs(
      "arti_http_request_duration_ms",
      durationMs,
      { service: "inspector", method: c.req.method },
      "HTTP request duration in milliseconds",
    );
  });

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "inspector",
      activeJobs: semaphore.activeCount,
      maxConcurrency: config.concurrency,
      browserReady: runner.isReady(),
    });
  });

  app.get("/healthz", (c) => {
    return c.json(
      formatHealthzPayload({ service: "inspector", version: INSPECTOR_VERSION, startedAtMs }),
      200,
    );
  });

  app.get("/readyz", (c) => {
    return c.json(
      {
        status: "ok",
        service: "inspector",
        activeJobs: semaphore.activeCount,
        maxConcurrency: config.concurrency,
        browserReady: runner.isReady(),
      },
      200,
    );
  });

  app.get("/metrics", (c) => {
    const expectedToken = process.env.METRICS_TOKEN?.trim();
    if (expectedToken !== undefined && expectedToken.length > 0) {
      if (!isAuthorizedMetricsRequest(c.req.header("Authorization"), expectedToken)) {
        return c.json(
          { error: { code: "UNAUTHORIZED", message: "Invalid or missing metrics bearer token" } },
          401,
        );
      }
    }
    metrics.setGauge(
      "arti_inspector_active_jobs",
      semaphore.activeCount,
      { service: "inspector" },
      "Currently active inspector jobs",
    );
    return c.body(metrics.renderPrometheus(), 200, {
      "Content-Type": PROMETHEUS_CONTENT_TYPE,
    });
  });

  app.use("/internal/*", async (c, next) => {
    const token = c.req.header("X-Inspector-Token");
    if (!isValidInspectorToken(token, config.internalToken)) {
      return c.json(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Missing or invalid X-Inspector-Token header",
          },
        },
        401,
      );
    }
    await next();
  });

  app.post("/internal/inspect", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON",
          },
        },
        400,
      );
    }

    const parsed = internalInspectRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid inspect request payload",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    try {
      assertAllowedPreviewTarget(parsed.data.previewUrl, config.previewOrigin);
    } catch (error: unknown) {
      const message =
        error instanceof PreviewTargetError ? error.message : "Invalid previewUrl target";
      return c.json(
        {
          error: {
            code: "INVALID_PREVIEW_URL",
            message,
          },
        },
        400,
      );
    }

    try {
      const result = await semaphore.run(() =>
        runner.inspect(parsed.data, { timeoutMs: config.timeoutMs }),
      );

      if (result.screenshotPng !== undefined) {
        return c.json({
          report: result.report,
          screenshotBase64: Buffer.from(result.screenshotPng).toString("base64"),
        });
      }

      return c.json({
        report: result.report,
      });
    } catch (error: unknown) {
      if (error instanceof InspectorTimeoutError) {
        return c.json(
          {
            error: {
              code: "INSPECTOR_TIMEOUT",
              message: error.message,
            },
          },
          504,
        );
      }

      const message = error instanceof Error ? error.message : "Inspection failed";
      return c.json(
        {
          error: {
            code: "INSPECTOR_ERROR",
            message,
          },
        },
        500,
      );
    }
  });

  app.post("/internal/thumbnail", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_JSON",
            message: "Request body must be valid JSON",
          },
        },
        400,
      );
    }

    const parsed = internalThumbnailRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid thumbnail request payload",
            details: parsed.error.flatten(),
          },
        },
        400,
      );
    }

    try {
      assertAllowedPreviewTarget(parsed.data.previewUrl, config.previewOrigin);
    } catch (error: unknown) {
      const message =
        error instanceof PreviewTargetError ? error.message : "Invalid previewUrl target";
      return c.json(
        {
          error: {
            code: "INVALID_PREVIEW_URL",
            message,
          },
        },
        400,
      );
    }

    try {
      const pngBytes = await semaphore.run(() =>
        runner.thumbnail(parsed.data, { timeoutMs: config.timeoutMs }),
      );

      return c.body(new Uint8Array(pngBytes), 200, {
        "Content-Type": "image/png",
      });
    } catch (error: unknown) {
      if (error instanceof InspectorTimeoutError) {
        return c.json(
          {
            error: {
              code: "INSPECTOR_TIMEOUT",
              message: error.message,
            },
          },
          504,
        );
      }

      const message = error instanceof Error ? error.message : "Thumbnail generation failed";
      return c.json(
        {
          error: {
            code: "INSPECTOR_ERROR",
            message,
          },
        },
        500,
      );
    }
  });

  return app;
}
