export const REDACTED_VALUE = "[REDACTED]";

export const REDACTED_KEYS = [
  "authorization",
  "cookie",
  "set-cookie",
  "apikey",
  "api_key",
  "token",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "id_token",
  "idtoken",
  "password",
  "passwordhash",
  "password_hash",
  "secret",
  "jwtsecret",
  "jwt_secret",
  "client_secret",
  "clientsecret",
  "x-inspector-token",
  "x-preview-token",
] as const;

export const PINO_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "*.apiKey",
  "*.token",
  "*.password",
] as const;

export const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

const REDACTED_KEY_SET: ReadonlySet<string> = new Set(REDACTED_KEYS);

const DEFAULT_DURATION_BUCKETS_MS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000,
] as const;

function isSensitiveKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (REDACTED_KEY_SET.has(normalized)) {
    return true;
  }
  return (
    normalized.endsWith("apikey") ||
    normalized.endsWith("api_key") ||
    normalized.endsWith("token") ||
    normalized.endsWith("password") ||
    normalized.endsWith("secret")
  );
}

function redactInternal(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value !== "object") {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }

  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactInternal(item, seen));
  }

  const result: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      result[key] = REDACTED_VALUE;
    } else {
      result[key] = redactInternal(entryValue, seen);
    }
  }
  return result;
}

export function redactSecrets<T>(value: T): T {
  return redactInternal(value, new WeakSet<object>()) as T;
}

export type MetricLabels = Readonly<Record<string, string | number | boolean>>;

interface CounterEntry {
  help: string;
  samples: Map<string, { labels: Record<string, string>; value: number }>;
}

interface GaugeEntry {
  help: string;
  samples: Map<string, { labels: Record<string, string>; value: number }>;
}

interface HistogramSample {
  labels: Record<string, string>;
  buckets: number[];
  sum: number;
  count: number;
}

interface HistogramEntry {
  help: string;
  buckets: readonly number[];
  samples: Map<string, HistogramSample>;
}

function sanitizeMetricName(name: string): string {
  const sanitized = name.replace(/[^a-zA-Z0-9_:]/g, "_");
  if (/^[0-9]/.test(sanitized)) {
    return `_${sanitized}`;
  }
  return sanitized;
}

function escapeLabelValue(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function normalizeLabels(labels: MetricLabels | undefined): {
  key: string;
  normalized: Record<string, string>;
} {
  if (labels === undefined) {
    return { key: "", normalized: {} };
  }
  const sortedKeys = Object.keys(labels).sort();
  const normalized: Record<string, string> = {};
  const parts: string[] = [];
  for (const k of sortedKeys) {
    const v = labels[k];
    if (v === undefined) {
      continue;
    }
    const strVal = String(v);
    normalized[k] = strVal;
    parts.push(`${k}=${strVal}`);
  }
  return { key: parts.join("\u0000"), normalized };
}

function formatLabels(labels: Record<string, string>, extra?: Readonly<[string, string]>): string {
  const entries = Object.entries(labels);
  if (extra !== undefined) {
    entries.push([extra[0], extra[1]]);
  }
  if (entries.length === 0) {
    return "";
  }
  const formatted = entries
    .map(([k, v]) => `${sanitizeMetricName(k)}="${escapeLabelValue(v)}"`)
    .join(",");
  return `{${formatted}}`;
}

export class MetricsRegistry {
  private readonly counters = new Map<string, CounterEntry>();
  private readonly gauges = new Map<string, GaugeEntry>();
  private readonly histograms = new Map<string, HistogramEntry>();
  private readonly durationBuckets: readonly number[];

  constructor(durationBucketsMs: readonly number[] = DEFAULT_DURATION_BUCKETS_MS) {
    this.durationBuckets = [...durationBucketsMs].sort((a, b) => a - b);
  }

  incCounter(name: string, labels?: MetricLabels, delta = 1, help?: string): void {
    const metricName = sanitizeMetricName(name);
    let entry = this.counters.get(metricName);
    if (entry === undefined) {
      entry = { help: help ?? `Counter ${metricName}`, samples: new Map() };
      this.counters.set(metricName, entry);
    } else if (help !== undefined) {
      entry.help = help;
    }

    const { key, normalized } = normalizeLabels(labels);
    const existing = entry.samples.get(key);
    if (existing === undefined) {
      entry.samples.set(key, { labels: normalized, value: delta });
    } else {
      existing.value += delta;
    }
  }

  setGauge(name: string, value: number, labels?: MetricLabels, help?: string): void {
    const metricName = sanitizeMetricName(name);
    let entry = this.gauges.get(metricName);
    if (entry === undefined) {
      entry = { help: help ?? `Gauge ${metricName}`, samples: new Map() };
      this.gauges.set(metricName, entry);
    } else if (help !== undefined) {
      entry.help = help;
    }

    const { key, normalized } = normalizeLabels(labels);
    entry.samples.set(key, { labels: normalized, value });
  }

  observeDurationMs(name: string, durationMs: number, labels?: MetricLabels, help?: string): void {
    const metricName = sanitizeMetricName(name);
    let entry = this.histograms.get(metricName);
    if (entry === undefined) {
      entry = {
        help: help ?? `Duration histogram ${metricName} in milliseconds`,
        buckets: this.durationBuckets,
        samples: new Map(),
      };
      this.histograms.set(metricName, entry);
    } else if (help !== undefined) {
      entry.help = help;
    }

    const clamped = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    const { key, normalized } = normalizeLabels(labels);
    let sample = entry.samples.get(key);
    if (sample === undefined) {
      sample = {
        labels: normalized,
        buckets: entry.buckets.map(() => 0),
        sum: 0,
        count: 0,
      };
      entry.samples.set(key, sample);
    }

    for (let i = 0; i < entry.buckets.length; i += 1) {
      const bound = entry.buckets[i];
      if (bound !== undefined && clamped <= bound) {
        const current = sample.buckets[i] ?? 0;
        sample.buckets[i] = current + 1;
      }
    }
    sample.sum += clamped;
    sample.count += 1;
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    for (const [name, entry] of this.counters.entries()) {
      lines.push(`# HELP ${name} ${entry.help}`);
      lines.push(`# TYPE ${name} counter`);
      for (const sample of entry.samples.values()) {
        lines.push(`${name}${formatLabels(sample.labels)} ${sample.value}`);
      }
    }

    for (const [name, entry] of this.gauges.entries()) {
      lines.push(`# HELP ${name} ${entry.help}`);
      lines.push(`# TYPE ${name} gauge`);
      for (const sample of entry.samples.values()) {
        lines.push(`${name}${formatLabels(sample.labels)} ${sample.value}`);
      }
    }

    for (const [name, entry] of this.histograms.entries()) {
      lines.push(`# HELP ${name} ${entry.help}`);
      lines.push(`# TYPE ${name} histogram`);
      for (const sample of entry.samples.values()) {
        for (let i = 0; i < entry.buckets.length; i += 1) {
          const bound = entry.buckets[i];
          const count = sample.buckets[i] ?? 0;
          if (bound !== undefined) {
            lines.push(
              `${name}_bucket${formatLabels(sample.labels, ["le", String(bound)])} ${count}`,
            );
          }
        }
        lines.push(`${name}_bucket${formatLabels(sample.labels, ["le", "+Inf"])} ${sample.count}`);
        lines.push(`${name}_sum${formatLabels(sample.labels)} ${sample.sum}`);
        lines.push(`${name}_count${formatLabels(sample.labels)} ${sample.count}`);
      }
    }

    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
  }
}

export interface HealthzPayloadInput {
  readonly service: string;
  readonly version: string;
  readonly startedAtMs: number;
  readonly nowMs?: number | undefined;
}

export interface HealthzPayload {
  readonly status: "ok";
  readonly service: string;
  readonly version: string;
  readonly uptimeSeconds: number;
}

export function formatHealthzPayload(input: HealthzPayloadInput): HealthzPayload {
  const now = input.nowMs ?? Date.now();
  const uptimeSeconds = Math.max(0, Math.floor((now - input.startedAtMs) / 1000));
  return {
    status: "ok",
    service: input.service,
    version: input.version,
    uptimeSeconds,
  };
}
