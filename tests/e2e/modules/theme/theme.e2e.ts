import { expect, test } from "@playwright/test";

test("light and dark themes persist across reload", async ({ page }) => {
  await page.goto("/#/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("button", { name: "外观" }).click();
  await page
    .getByRole("group", { name: "明暗模式" })
    .getByRole("button", { name: "深色" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "外观" }).click();
  await page
    .getByRole("group", { name: "明暗模式" })
    .getByRole("button", { name: "浅色" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
