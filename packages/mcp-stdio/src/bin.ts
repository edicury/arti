#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseCliArgs } from "./args.js";
import { createStdioMcpServer } from "./server.js";

function logStderr(message: string): void {
  process.stderr.write(`[arti-mcp] ${message}\n`);
}

async function main(): Promise<void> {
  const config = parseCliArgs(process.argv.slice(2), process.env);
  const inspectorUrl = process.env.INSPECTOR_URL;

  const server = createStdioMcpServer({
    apiUrl: config.apiUrl,
    webUrl: config.webUrl,
    ...(config.apiKey !== undefined ? { apiKey: config.apiKey } : {}),
    ...(inspectorUrl !== undefined && inspectorUrl.trim().length > 0
      ? { inspectorUrl: inspectorUrl.trim() }
      : {}),
  });

  const transport = new StdioServerTransport();

  const shutdown = async (signal: string): Promise<void> => {
    logStderr(`Received ${signal}, shutting down stdio MCP bridge.`);
    try {
      await server.close();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logStderr(`Error during shutdown: ${detail}`);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  logStderr(`Starting stdio MCP bridge (apiUrl=${config.apiUrl}, webUrl=${config.webUrl})`);
  await server.connect(transport);
}

main().catch((err: unknown) => {
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  logStderr(`Fatal error: ${detail}`);
  process.exitCode = 1;
});
