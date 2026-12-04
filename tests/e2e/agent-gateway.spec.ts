import { expect, test } from "@playwright/test";

test("agent uses the gateway by default", async ({ page }) => {
  await page.goto("/#/agent");
  await page.getByRole("button", { name: "新建会话" }).click();
  await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .fill("只回复：连接成功");
  await page.getByRole("button", { name: "发送" }).click();

  await expect(
    page.getByRole("log", { name: "会话消息" }).getByText("连接成功"),
  ).toBeVisible();
  await expect(
    page.getByRole("log", { name: "会话消息" }).getByText("处理完成。"),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "Agent 模型服务尚未配置",
  );
  await expect(page.locator("body")).not.toContainText(
    "Agent 服务暂时不可用",
  );
});
