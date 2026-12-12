import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API_PROXY_TARGET = "http://localhost:4000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/v1": {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
      "/oauth": {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
      "/.well-known": {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
      "/openapi.json": {
        target: API_PROXY_TARGET,
        changeOrigin: true,
      },
    },
  },
});
