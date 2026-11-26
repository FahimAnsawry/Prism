import { execSync } from "node:child_process";
import { serverEnv } from "../playwright.config";

/**
 * Creates (or resets) the demo account the browser test signs in with, through the same script
 * that seeds the real demo account (apps/server/src/scripts/seed-demo.ts).
 */
export default function globalSetup() {
  execSync("pnpm --filter @prism/server exec tsx --conditions=source src/scripts/seed-demo.ts", {
    env: { ...process.env, ...serverEnv },
    stdio: "inherit",
  });
}
