import type { Page } from "@playwright/test";

export async function startAgentConversation(page: Page) {
  const openNavigation = page.getByRole("button", { name: "打开主导航" });
  if (await openNavigation.isVisible()) {
    await openNavigation.click();
  }
  await page.getByRole("button", { name: "新对话" }).click();
}
