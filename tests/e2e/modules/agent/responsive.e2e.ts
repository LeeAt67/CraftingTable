import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow } from "../../support/assertions";
import { startAgentConversation } from "../../support/navigation";

test("Agent keeps its session sidebar at every target width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/agent");
  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page).toHaveURL(/#\/agent\/.+/);

  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/agent");
    if (width < 768) {
      await page.getByRole("button", { name: "打开主导航" }).click();
    }
    await expect(
      page.getByRole("region", { name: "Agent 会话" }),
    ).toBeVisible();
    const recentSession = page
      .getByRole("region", { name: "Agent 会话" })
      .getByRole("link", { name: "新会话" })
      .first();
    await expect(recentSession).toBeVisible();
    await expect(recentSession.getByText("新会话", { exact: true })).toBeVisible();
    await expect(recentSession.locator("span").last()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  }
});

test("Agent mobile drawer keeps session titles and timestamps visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/#/agent");
  await startAgentConversation(page);

  const sessionList = page.locator('nav[aria-label="会话列表"]');
  const activeSessionLink = sessionList.locator('a[aria-current="page"]');
  await expect(activeSessionLink).toBeVisible();
  const sessionHref = await activeSessionLink.getAttribute("href");
  expect(sessionHref).toBeTruthy();

  await page.setViewportSize({ width: 519, height: 721 });
  await page.getByRole("button", { name: "打开主导航" }).click();

  const sessionLink = sessionList.locator(`a[href="${sessionHref}"]`);
  const sessionTitle = sessionLink.locator("span").first();
  await expect(sessionTitle).toBeVisible();
  await expect(sessionTitle).not.toHaveText("");
  await expect(sessionLink.locator("span.tabular-nums")).toBeVisible();
  await expect(sessionLink).toHaveCSS("justify-content", "flex-start");
});

test("Agent stays within the mobile viewport while a reply is active", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/agent");
  await startAgentConversation(page);
  const composer = page.getByRole("textbox", { name: "发送给 Agent" });
  await composer.fill("这是一条用于检查移动端横向溢出的消息");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByRole("button", { name: "停止" })).toBeVisible();

  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled({
    timeout: 10_000,
  });
  await expectNoHorizontalOverflow(page);
});
