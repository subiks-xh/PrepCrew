import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * The dev server proxies /api to the backend so the browser only ever talks to
 * one origin. That matters for tunnelled previews, where "localhost:4000" from
 * the user's browser is not the backend at all.
 */
const backendTarget = process.env.BACKEND_PROXY_TARGET ?? "http://localhost:4000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    // Tunnelled preview hosts are not localhost; accept them.
    allowedHosts: [".e2b.app", ".localhost", "localhost"],
    proxy: {
      "/api": { target: backendTarget, changeOrigin: true },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: [".e2b.app", ".localhost", "localhost"],
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
