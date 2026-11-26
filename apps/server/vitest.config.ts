import { fileURLToPath } from "node:url";
import { defineProject } from "vitest/config";

/**
 * Tests under test/. The ones that need a database run only with TEST_DATABASE_URL set to a
 * Postgres database with the migrations applied (CI: a Postgres service, `prisma migrate deploy`);
 * the app reads it as DATABASE_URL. The other values only have to be present: nothing in the
 * tests signs in with Google or GitHub, sends email or stores files.
 */
const database = process.env["TEST_DATABASE_URL"];

export default defineProject({
  // @prism/shared from its TypeScript source, as in the dev server (tsx --conditions=source). An
  // alias, not ssr.resolve.conditions: Vitest hands those to Node for packages too, and with
  // `import` among them, pg's require("pg-pool") gets the ESM build.
  resolve: {
    alias: {
      "@prism/shared": fileURLToPath(
        new URL("../../packages/shared/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    name: "server",
    environment: "node",
    include: ["test/**/*.test.ts"],
    // The database tests share one database: one file at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      // Not a test environment to Better Auth (NODE_ENV=test or TEST=true, both set by Vitest): it
      // would turn off its origin check, which the access tests check like the real server does.
      NODE_ENV: "development",
      TEST: "false",
      // Unused without TEST_DATABASE_URL: those tests are skipped before anything connects.
      DATABASE_URL: database ?? "postgresql://prism:prism@localhost:5432/prism_test",
      BETTER_AUTH_URL: "http://localhost:4000",
      SERVER_URL: "http://localhost:4000",
      CLIENT_URL: "http://localhost:5173",
      // The browser test's too (playwright.config.ts): it shares the database, where Better Auth
      // keeps its JWT signing key encrypted with this.
      BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdefghijklmnopqrstuvwxyz",
      GOOGLE_CLIENT_ID: "test",
      GOOGLE_CLIENT_SECRET: "test",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      DEMO_EMAIL: "",
      DEMO_BOARD_IDS: "",
      ...(database && { TEST_DATABASE_URL: database }),
    },
  },
});
