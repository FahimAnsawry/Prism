import { defineConfig, devices } from "@playwright/test";

// The browser test (e2e/): starts the API server and the web app itself, against the database in
// TEST_DATABASE_URL (migrated; see CLAUDE.md → Tests). Run with `pnpm test:e2e`. The first run on
// a machine needs the browser: `pnpm exec playwright install chromium`.

const database = process.env["TEST_DATABASE_URL"];
if (!database) throw new Error("Set TEST_DATABASE_URL to a migrated Postgres database first.");

const SERVER = "http://localhost:4100";
const APP = "http://localhost:5174";

/** The guest (demo) account the tests sign in to (made by e2e/global-setup.ts). */
export const E2E_DEMO = { email: "e2e-demo@test.prism.invalid", password: "e2e-demo-password" };

/** The server's environment: only what it needs to start, with no outside services. */
export const serverEnv: Record<string, string> = {
  DATABASE_URL: database,
  PORT: "4100",
  SERVER_URL: SERVER,
  BETTER_AUTH_URL: SERVER,
  CLIENT_URL: APP,
  // The server tests' secret (apps/server/vitest.config.ts): Better Auth encrypts its JWT signing
  // key in the database with it, and both runs share TEST_DATABASE_URL.
  BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdefghijklmnopqrstuvwxyz",
  GOOGLE_CLIENT_ID: "e2e",
  GOOGLE_CLIENT_SECRET: "e2e",
  GITHUB_CLIENT_ID: "e2e",
  GITHUB_CLIENT_SECRET: "e2e",
  DEMO_EMAIL: E2E_DEMO.email,
  DEMO_PASSWORD: E2E_DEMO.password,
  DEMO_NAME: "E2E Demo",
};

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 60_000,
  // The tests share one demo account and a Vite dev server, whose first load of a page compiles
  // its modules: one test at a time, with time for those first loads.
  workers: 1,
  expect: { timeout: 15_000 },
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["github"], ["list"]] : "list",
  use: {
    baseURL: APP,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @prism/server exec tsx --conditions=source src/index.ts",
      url: `${SERVER}/healthz`,
      env: serverEnv,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      command: "pnpm --filter @prism/client exec vite --port 5174 --strictPort",
      url: APP,
      env: {
        VITE_SERVER_URL: SERVER,
        VITE_CLIENT_URL: APP,
        VITE_DEMO_EMAIL: E2E_DEMO.email,
        VITE_DEMO_PASSWORD: E2E_DEMO.password,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
