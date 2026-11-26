import { expect, test } from "@playwright/test";
import { E2E_DEMO } from "../playwright.config";

// The whole path once, in a real browser against the real server: log in, make a board, draw a
// shape, reload, and the shape is still there.

test("a shape drawn on a new board is still there after a reload", async ({ page }) => {
  // With email and password: the account e2e/global-setup.ts seeds.
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(E2E_DEMO.email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_DEMO.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("**/dashboard");

  // New → Whiteboard opens a dialog; a new board opens as soon as it's made.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /Whiteboard/ }).click();
  await page.getByLabel("Name", { exact: true }).fill("Browser test board");
  await page.getByRole("button", { name: "Create board" }).click();
  await page.waitForURL("**/board/**");

  const canvas = page.getByRole("application", { name: "Board canvas" });
  await expect(canvas).toBeVisible();

  // R picks the rectangle tool; a drag draws one.
  await page.keyboard.press("r");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("The canvas has no box");
  const start = { x: box.x + box.width / 2 - 120, y: box.y + box.height / 2 - 80 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 160, start.y + 100, { steps: 8 });
  await page.mouse.up();
  await expect(canvas.locator("g[data-id]")).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  await page.reload();
  const reloaded = page.getByRole("application", { name: "Board canvas" });
  await expect(reloaded.locator("g[data-id]")).toHaveCount(1);
});
