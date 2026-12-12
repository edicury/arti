import { serve } from "@hono/node-server";
import { createMcpApp } from "./app.js";
import { parseMcpConfig } from "./config.js";

function main(): void {
  const config = parseMcpConfig(process.env);
  const app = createMcpApp({ config });

  const server = serve(
    {
      fetch: app.fetch,
      port: config.mcpPort,
    },
    (info) => {
      console.info(
        JSON.stringify({
          msg: "Arti MCP server listening",
          port: info.port,
          apiOrigin: config.apiOrigin,
          authMode: config.authMode,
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
    console.info(JSON.stringify({ msg: "Shutting down Arti MCP server", signal }));
    server.close((closeErr) => {
      if (closeErr !== undefined) {
        console.error("Error while closing MCP HTTP server:", closeErr);
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
