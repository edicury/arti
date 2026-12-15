import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const rootEnv = loadEnv(mode, path.resolve(__dirname, "../.."), "");
  const env = { ...rootEnv, ...process.env };
  const apiPort = env.API_PORT?.trim() || "4000";
  const apiProxyTarget = env.API_ORIGIN?.trim() || `http://localhost:${apiPort}`;
  const webPort = Number(env.WEB_PORT?.trim() || 5173);

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: webPort,
      proxy: {
        "/v1": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        "/oauth": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        "/.well-known": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        "/openapi.json": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
