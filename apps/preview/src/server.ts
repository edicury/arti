import { serve } from "@hono/node-server";
import { createPreviewApp } from "./app.js";
import { parsePreviewConfig } from "./config.js";
import { HttpPreviewFetcher } from "./fetcher.js";

function main(): void {
  const config = parsePreviewConfig(process.env);
  const fetcher = new HttpPreviewFetcher({ apiOrigin: config.apiOrigin });
  const app = createPreviewApp({ config, fetcher });

  const server = serve(
    {
      fetch: app.fetch,
      port: config.previewPort,
    },
    (info) => {
      console.info(
        JSON.stringify({
          level: "info",
          service: "preview",
          port: info.port,
          apiOrigin: config.apiOrigin,
          webOrigin: config.webOrigin,
          msg: "Arti preview server listening",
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
        service: "preview",
        signal,
        msg: "Shutting down Arti preview server",
      }),
    );

    server.close((closeErr) => {
      if (closeErr !== undefined) {
        console.error("Error while closing Arti preview server:", closeErr);
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
