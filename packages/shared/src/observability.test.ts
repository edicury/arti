import { describe, expect, it } from "vitest";
import {
  DEV_DEFAULT_INSPECTOR_TOKEN,
  DEV_DEFAULT_JWT_SECRET,
  EnvValidationError,
  validateProductionEnv,
} from "./env.js";
import {
  formatHealthzPayload,
  MetricsRegistry,
  REDACTED_KEYS,
  REDACTED_VALUE,
  redactSecrets,
} from "./observability.js";

const STRONG_SECRET = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0";

describe("validateProductionEnv", () => {
  it("allows local development with zero required env vars", () => {
    expect(() => validateProductionEnv({})).not.toThrow();
    expect(() =>
      validateProductionEnv({
        nodeEnv: "development",
        authMode: "local",
      }),
    ).not.toThrow();
  });

  it("passes with a valid production configuration", () => {
    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "multi-user",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
        webOrigin: "https://arti.example.com",
        apiOrigin: "https://api.arti.example.com",
        previewOrigin: "https://preview.arti.example.com",
        inspectorUrl: "http://inspector:4002",
        inspectorInternalToken: "super-secret-inspector-token-prod",
      }),
    ).not.toThrow();
  });

  it("rejects PREVIEW_ORIGIN sharing the same origin as WEB_ORIGIN or API_ORIGIN", () => {
    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "multi-user",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
        webOrigin: "https://arti.example.com",
        apiOrigin: "https://api.arti.example.com",
        previewOrigin: "https://arti.example.com:443",
      }),
    ).toThrow(EnvValidationError);

    try {
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "multi-user",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
        webOrigin: "https://web.example.com",
        apiOrigin: "https://arti.example.com",
        previewOrigin: "https://arti.example.com",
      });
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError);
      const validationErr = err as EnvValidationError;
      expect(validationErr.message).toContain("PREVIEW_ORIGIN");
      expect(validationErr.message).toContain("API_ORIGIN");
    }
  });

  it("rejects short JWT_SECRET or development default in production and multi-user modes", () => {
    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "local",
        jwtSecret: "too-short",
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
      }),
    ).toThrow(EnvValidationError);

    expect(() =>
      validateProductionEnv({
        nodeEnv: "development",
        authMode: "multi-user",
        jwtSecret: DEV_DEFAULT_JWT_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
      }),
    ).toThrow(EnvValidationError);
  });

  it("rejects missing or in-memory DATABASE_URL in production", () => {
    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "local",
        jwtSecret: STRONG_SECRET,
        databaseUrl: undefined,
      }),
    ).toThrow(EnvValidationError);

    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "local",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "pglite://memory",
      }),
    ).toThrow(EnvValidationError);
  });

  it("rejects missing or default INSPECTOR_INTERNAL_TOKEN when INSPECTOR_URL is configured in production", () => {
    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "local",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
        inspectorUrl: "http://inspector:4002",
        inspectorInternalToken: undefined,
      }),
    ).toThrow(EnvValidationError);

    expect(() =>
      validateProductionEnv({
        nodeEnv: "production",
        authMode: "local",
        jwtSecret: STRONG_SECRET,
        databaseUrl: "postgres://arti:secret@postgres:5432/arti",
        inspectorUrl: "http://inspector:4002",
        inspectorInternalToken: DEV_DEFAULT_INSPECTOR_TOKEN,
      }),
    ).toThrow(EnvValidationError);
  });
});

describe("redactSecrets", () => {
  it("strips Authorization, Cookie, apiKey, token, password, and nested secret keys without mutating input", () => {
    expect(REDACTED_KEYS.length).toBeGreaterThan(0);

    const input = {
      requestId: "req_123",
      headers: {
        Authorization: "Bearer super-secret-jwt",
        Cookie: "session=abc123",
        "content-type": "application/json",
      },
      credentials: {
        apiKey: "arti_live_secret",
        token: "tok_999",
        password: "hunter2",
        nested: [{ refreshToken: "rt_123", safeField: "ok" }],
      },
    };

    const redacted = redactSecrets(input);

    expect(redacted.requestId).toBe("req_123");
    expect(redacted.headers.Authorization).toBe(REDACTED_VALUE);
    expect(redacted.headers.Cookie).toBe(REDACTED_VALUE);
    expect(redacted.headers["content-type"]).toBe("application/json");
    expect(redacted.credentials.apiKey).toBe(REDACTED_VALUE);
    expect(redacted.credentials.token).toBe(REDACTED_VALUE);
    expect(redacted.credentials.password).toBe(REDACTED_VALUE);
    expect(redacted.credentials.nested[0]?.refreshToken).toBe(REDACTED_VALUE);
    expect(redacted.credentials.nested[0]?.safeField).toBe("ok");

    // Original object remains unmutated
    expect(input.headers.Authorization).toBe("Bearer super-secret-jwt");
  });
});

describe("MetricsRegistry", () => {
  it("renders Prometheus text exposition for counters, gauges, and duration histograms", () => {
    const registry = new MetricsRegistry([10, 50, 200]);

    registry.incCounter(
      "arti_http_requests_total",
      { method: "GET", status: 200 },
      1,
      "Total reqs",
    );
    registry.incCounter("arti_http_requests_total", { method: "GET", status: 200 }, 2);
    registry.setGauge("arti_active_streams", 4, { service: "api" }, "Active SSE streams");
    registry.observeDurationMs("arti_compile_duration_ms", 12, { renderer: "react" });
    registry.observeDurationMs("arti_compile_duration_ms", 180, { renderer: "react" });

    const text = registry.renderPrometheus();

    expect(text).toContain("# HELP arti_http_requests_total Total reqs");
    expect(text).toContain("# TYPE arti_http_requests_total counter");
    expect(text).toContain('arti_http_requests_total{method="GET",status="200"} 3');

    expect(text).toContain("# HELP arti_active_streams Active SSE streams");
    expect(text).toContain("# TYPE arti_active_streams gauge");
    expect(text).toContain('arti_active_streams{service="api"} 4');

    expect(text).toContain("# TYPE arti_compile_duration_ms histogram");
    expect(text).toContain('arti_compile_duration_ms_bucket{renderer="react",le="10"} 0');
    expect(text).toContain('arti_compile_duration_ms_bucket{renderer="react",le="50"} 1');
    expect(text).toContain('arti_compile_duration_ms_bucket{renderer="react",le="200"} 2');
    expect(text).toContain('arti_compile_duration_ms_bucket{renderer="react",le="+Inf"} 2');
    expect(text).toContain('arti_compile_duration_ms_sum{renderer="react"} 192');
    expect(text).toContain('arti_compile_duration_ms_count{renderer="react"} 2');
  });
});

describe("formatHealthzPayload", () => {
  it("formats standardized liveness payload with non-negative uptimeSeconds", () => {
    const payload = formatHealthzPayload({
      service: "preview",
      version: "0.1.0",
      startedAtMs: 1_000,
      nowMs: 16_500,
    });

    expect(payload).toEqual({
      status: "ok",
      service: "preview",
      version: "0.1.0",
      uptimeSeconds: 15,
    });
  });
});
