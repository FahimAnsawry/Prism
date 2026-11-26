import { expect, test } from "@playwright/test";

// The guest buttons: one click, no typing, straight to the guest account's dashboard.

test("Try as guest on the landing page signs in in one click", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as guest" }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeVisible();
});

test("Continue as guest on the login page signs in in one click", async ({ page }) => {
  await page.goto("/login");
  // The form itself stays empty for people logging in to their own account.
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeVisible();
});
