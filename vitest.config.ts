import { defineConfig } from "vitest/config";

// One Vitest project per package, each configured by its own vitest.config.ts. The browser test
// in e2e/ runs on Playwright instead (pnpm test:e2e).
export default defineConfig({
  test: {
    projects: ["packages/shared", "apps/client", "apps/server"],
  },
});
