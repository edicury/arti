import { serve } from "@hono/node-server";
import { createInspectorApp } from "./app.js";
import { parseInspectorConfig } from "./config.js";
import { PlaywrightInspectionRunner } from "./runner.js";

function main(): void {
  const config = parseInspectorConfig(process.env);
  const runner = new PlaywrightInspectionRunner({
    previewOrigin: config.previewOrigin,
    allowedCdnOrigins: config.allowedCdnOrigins,
    maxConsoleEntries: config.maxConsoleEntries,
    maxScreenshotBytes: config.maxScreenshotBytes,
    idleCloseMs: config.idleCloseMs,
  });
  const app = createInspectorApp({ config, runner });

  const server = serve(
    {
      fetch: app.fetch,
      port: config.inspectorPort,
    },
    (info) => {
      console.info(
        JSON.stringify({
          level: "info",
          service: "inspector",
          port: info.port,
          previewOrigin: config.previewOrigin,
          concurrency: config.concurrency,
          timeoutMs: config.timeoutMs,
          idleCloseMs: config.idleCloseMs,
          msg: "Arti inspector server listening",
        }),
      );
    },
  );

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.info(
      JSON.stringify({
        level: "info",
        service: "inspector",
        signal,
        msg: "Shutting down Arti inspector server",
      }),
    );

    void runner
      .close()
      .catch((runnerErr: unknown) => {
        console.error("Error while closing Playwright browser:", runnerErr);
      })
      .finally(() => {
        server.close((closeErr) => {
          if (closeErr !== undefined) {
            console.error("Error while closing Arti inspector server:", closeErr);
            process.exit(1);
          }
          process.exit(0);
        });
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
