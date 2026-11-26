import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defaultClientConditions } from "vite";
import { defineProject } from "vitest/config";

// The board's sync and model in jsdom. Not vite.config.ts: the router plugin would regenerate
// the route tree on every run, and tests import modules, not routes.
export default defineProject({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    // @prism/shared from its TypeScript source, as in vite.config.ts
    conditions: ["source", ...defaultClientConditions],
  },
  test: {
    name: "client",
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test-setup.ts"],
    env: {
      VITE_SERVER_URL: "http://localhost:4000",
    },
  },
});
