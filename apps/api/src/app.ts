import type { ArtiDb } from "@arti/db";
import { MetricsRegistry, PINO_REDACT_PATHS, PROMETHEUS_CONTENT_TYPE } from "@arti/shared";
import type { StorageAdapter } from "@arti/storage";
import { OpenAPIHono } from "@hono/zod-openapi";
import { cors } from "hono/cors";
import { pino } from "pino";
import { createApiKeyService } from "./auth/api-key-service.js";
import { createOAuthService, type OAuthFetchFn } from "./auth/oauth-service.js";
import { timingSafeEqualStr } from "./auth/password.js";
import { createSessionService } from "./auth/session-service.js";
import type { ApiConfig } from "./config.js";
import { notFound, toErrorEnvelope, unauthorized } from "./errors.js";
import { type ApiEnv, createAuthMiddleware } from "./middleware/auth.js";
import { createIdempotencyMiddleware } from "./middleware/idempotency.js";
import { REQUEST_ID_HEADER, requestIdMiddleware } from "./middleware/request-id.js";
import { type InspectorFetchFn, registerInspectorRoutes } from "./modules/inspector/routes.js";
import { registerSharingRoutes } from "./modules/sharing/routes.js";
import { SharingService } from "./modules/sharing/service.js";
import { InMemoryStreamBroker, type StreamBroker } from "./modules/streaming/broker.js";
import { registerStreamingRoutes } from "./modules/streaming/routes.js";
import { StreamSessionService } from "./modules/streaming/service.js";
import { registerApiKeyRoutes } from "./routes/api-keys.js";
import { registerArtifactAssetRoutes } from "./routes/artifact-assets.js";
import { registerArtifactRoutes } from "./routes/artifacts.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerBackupRoutes } from "./routes/backup.js";
import { registerBoardRoutes } from "./routes/boards.js";
import { registerFolderRoutes } from "./routes/folders.js";
import { API_VERSION, registerHealthRoutes } from "./routes/health.js";
import { registerOAuthRoutes } from "./routes/oauth.js";
import { registerPreviewTokenRoutes } from "./routes/preview-token.js";
import { registerRuntimeRoutes } from "./routes/runtime.js";
import { registerShareRoutes } from "./routes/shares.js";
import { registerVersionRoutes } from "./routes/versions.js";
import { ArtifactAssetService } from "./services/artifact-asset-service.js";
import { ArtifactService } from "./services/artifact-service.js";
import { BackupService } from "./services/backup-service.js";
import { BoardAttachmentService } from "./services/board-attachment-service.js";
import { BoardService } from "./services/board-service.js";
import { DiffService } from "./services/diff-service.js";
import { FolderService } from "./services/folder-service.js";
import { ShareService } from "./services/share-service.js";
import { VersionService } from "./services/version-service.js";

export interface ApiLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
  debug(obj: Record<string, unknown>, msg?: string): void;
}

export interface CreateAppDeps {
  readonly db: ArtiDb;
  readonly storage: StorageAdapter;
  readonly config: ApiConfig;
  readonly logger?: ApiLogger | undefined;
  readonly fetchFn?: OAuthFetchFn | undefined;
  readonly inspectorFetchFn?: InspectorFetchFn | undefined;
  readonly streamBroker?: StreamBroker | undefined;
  readonly streamDebounceMs?: number | undefined;
  readonly streamIdleTimeoutMs?: number | undefined;
  readonly streamHeartbeatIntervalMs?: number | undefined;
  readonly metrics?: MetricsRegistry | undefined;
  readonly metricsToken?: string | undefined;
}

const DOCS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Arti API Documentation</title>
  </head>
  <body>
    <script
      id="api-reference"
      data-url="/openapi.json"
      src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"
    ></script>
  </body>
</html>`;

function parseCorsOrigin(raw: string): string | string[] {
  const trimmed = raw.trim();
  if (trimmed === "*") {
    return "*";
  }
  const origins = trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return origins.length === 1 && origins[0] !== undefined ? origins[0] : origins;
}

export function createApp(deps: CreateAppDeps): OpenAPIHono<ApiEnv> {
  const { db, storage, config } = deps;
  const logger: ApiLogger =
    deps.logger ??
    pino({
      level: config.logLevel,
      redact: [...PINO_REDACT_PATHS],
    });
  const metrics = deps.metrics ?? new MetricsRegistry();

  const app = new OpenAPIHono<ApiEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const requestId = c.get("requestId");
        if (requestId !== undefined && requestId.length > 0) {
          c.header(REQUEST_ID_HEADER, requestId);
        }
        const envelope = toErrorEnvelope(result.error, requestId);
        return c.json(envelope.body, envelope.status);
      }
      return;
    },
  });

  app.use("*", requestIdMiddleware);
  app.use(
    "*",
    cors({
      origin: parseCorsOrigin(config.corsOrigin),
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "Idempotency-Key",
        "If-Match",
        "Last-Event-ID",
        "X-Request-Id",
        "X-Upload-Ticket",
      ],
      exposeHeaders: [
        "X-Request-Id",
        "ETag",
        "Idempotency-Replayed",
        "WWW-Authenticate",
        "Content-Disposition",
        "X-Arti-Backup-Format-Version",
      ],
    }),
  );

  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const durationMs = Date.now() - start;
    metrics.incCounter(
      "arti_http_requests_total",
      { service: "api", method: c.req.method, status: String(c.res.status) },
      1,
      "Total HTTP requests handled",
    );
    metrics.observeDurationMs(
      "arti_http_request_duration_ms",
      durationMs,
      { service: "api", method: c.req.method },
      "HTTP request duration in milliseconds",
    );
    logger.info(
      {
        requestId: c.get("requestId"),
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs,
      },
      "HTTP request completed",
    );
  });

  app.get("/metrics", (c) => {
    const expectedToken = deps.metricsToken ?? process.env.METRICS_TOKEN;
    if (expectedToken !== undefined && expectedToken.trim().length > 0) {
      const authHeader = c.req.header("Authorization");
      const match = authHeader !== undefined ? /^Bearer\s+(\S+)$/i.exec(authHeader.trim()) : null;
      const provided = match?.[1];
      if (provided === undefined || !timingSafeEqualStr(provided, expectedToken.trim())) {
        const envelope = toErrorEnvelope(
          unauthorized("Invalid or missing metrics bearer token"),
          c.get("requestId"),
        );
        return c.json(envelope.body, 401);
      }
    }
    return c.body(metrics.renderPrometheus(), 200, {
      "Content-Type": PROMETHEUS_CONTENT_TYPE,
    });
  });

  const sessionService = createSessionService({ db, config });
  const apiKeyService = createApiKeyService({ db });
  const oauthService = createOAuthService({ db, config, fetchFn: deps.fetchFn });

  app.use("*", createAuthMiddleware({ db, config, apiKeyService, oauthService }));
  app.use("*", createIdempotencyMiddleware(db));

  app.onError((err, c) => {
    const requestId = c.get("requestId");
    const envelope = toErrorEnvelope(err, requestId);

    if (envelope.status >= 500) {
      logger.error(
        {
          err,
          requestId,
          method: c.req.method,
          path: c.req.path,
        },
        "Unhandled API error",
      );
    }

    if (requestId !== undefined && requestId.length > 0) {
      c.header(REQUEST_ID_HEADER, requestId);
    }

    return c.json(envelope.body, envelope.status);
  });

  app.notFound((c) => {
    const requestId = c.get("requestId");
    if (requestId !== undefined && requestId.length > 0) {
      c.header(REQUEST_ID_HEADER, requestId);
    }
    const envelope = toErrorEnvelope(
      notFound(`Route ${c.req.method} ${c.req.path} not found`),
      requestId,
    );
    return c.json(envelope.body, 404);
  });

  const artifactService = new ArtifactService({ db, storage, config });
  const backupService = new BackupService({ db, storage });
  const folderService = new FolderService({ db });
  const versionService = new VersionService({ db, storage, config });
  const artifactAssetService = new ArtifactAssetService({
    artifactService,
    versionService,
    config,
  });
  const boardService = new BoardService({ db, versionService });
  const boardAttachmentService = new BoardAttachmentService({ db, storage, config });
  const diffService = new DiffService({ db, storage, versionService });
  const shareService = new ShareService({ db, storage, versionService });
  const sharingService = new SharingService({ db, config, versionService });
  const streamBroker: StreamBroker = deps.streamBroker ?? new InMemoryStreamBroker();
  const streamService = new StreamSessionService({
    db,
    versionService,
    artifactService,
    broker: streamBroker,
    config,
    debounceMs: deps.streamDebounceMs,
    idleTimeoutMs: deps.streamIdleTimeoutMs,
  });

  registerHealthRoutes(app, { db, storage, config });
  registerRuntimeRoutes(app, { config });
  registerAuthRoutes(app, { config, sessionService });
  registerApiKeyRoutes(app, { apiKeyService });
  registerOAuthRoutes(app, { oauthService, config });
  registerArtifactRoutes(app, { artifactService });
  registerArtifactAssetRoutes(app, { artifactAssetService, config });
  registerFolderRoutes(app, { folderService, artifactService, versionService, config });
  registerBoardRoutes(app, { boardService, boardAttachmentService, config });
  registerBackupRoutes(app, { backupService });
  registerVersionRoutes(app, { versionService, diffService });
  registerPreviewTokenRoutes(app, { artifactService, versionService, config });
  registerInspectorRoutes(app, {
    db,
    storage,
    artifactService,
    versionService,
    config,
    inspectorFetchFn: deps.inspectorFetchFn,
  });
  registerShareRoutes(app, { shareService });
  registerSharingRoutes(app, { sharingService });
  registerStreamingRoutes(app, {
    streamService,
    artifactService,
    broker: streamBroker,
    heartbeatIntervalMs: deps.streamHeartbeatIntervalMs,
  });

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Arti API",
      version: API_VERSION,
      description: "Self-hostable Artifact Platform REST API",
    },
  });

  app.get("/docs", (c) => {
    if (!config.enableApiDocs) {
      const requestId = c.get("requestId");
      const envelope = toErrorEnvelope(notFound("API documentation is disabled"), requestId);
      return c.json(envelope.body, 404);
    }
    return c.html(DOCS_HTML, 200);
  });

  return app;
}
