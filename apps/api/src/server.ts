import { createDbClient, migrateDb, seedLocalWorkspace } from "@arti/db";
import { PINO_REDACT_PATHS, validateProductionEnv } from "@arti/shared";
import { createStorageAdapter } from "@arti/storage";
import { serve } from "@hono/node-server";
import { pino } from "pino";
import { createApp } from "./app.js";
import { parseApiConfig } from "./config.js";

async function main(): Promise<void> {
  const config = parseApiConfig(process.env);
  validateProductionEnv({
    nodeEnv: config.nodeEnv,
    authMode: config.authMode,
    jwtSecret: process.env.JWT_SECRET,
    databaseUrl: process.env.DATABASE_URL,
    webOrigin: config.webOrigin,
    apiOrigin: config.apiOrigin,
    previewOrigin: config.previewOrigin,
    inspectorUrl: config.inspectorUrl,
    inspectorInternalToken: process.env.INSPECTOR_INTERNAL_TOKEN,
  });
  const logger = pino({
    level: config.logLevel,
    redact: [...PINO_REDACT_PATHS],
  });

  const dbClient = createDbClient({ databaseUrl: config.databaseUrl });
  await migrateDb(dbClient);
  await seedLocalWorkspace(dbClient.db);

  const storage = createStorageAdapter(process.env);

  const app = createApp({
    db: dbClient.db,
    storage,
    config,
    logger,
  });

  const server = serve(
    {
      fetch: app.fetch,
      port: config.apiPort,
    },
    (info) => {
      logger.info(
        {
          port: info.port,
          dbDriver: dbClient.driver,
          storageDriver: config.storageDriver,
          authMode: config.authMode,
        },
        "Arti API server listening",
      );
    },
  );

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Shutting down Arti API server");

    server.close(async (closeErr) => {
      if (closeErr !== undefined) {
        logger.error({ err: closeErr }, "Error while closing HTTP server");
      }
      try {
        await dbClient.close();
      } catch (dbErr) {
        logger.error({ err: dbErr }, "Error while closing database client");
      }
      process.exit(closeErr !== undefined ? 1 : 0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err: unknown) => {
  console.error("Fatal error starting Arti API server:", err);
  process.exit(1);
});
