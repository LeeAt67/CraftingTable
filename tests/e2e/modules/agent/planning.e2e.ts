import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow } from "../../support/assertions";
import { startAgentConversation } from "../../support/navigation";

test("shows live plan progress and restores the final plan after reload", async ({
  page,
}) => {
  await page.goto("/#/agent");
  await startAgentConversation(page);
  await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .fill("显式规划测试");
  await page.getByRole("button", { name: "发送" }).click();

  const messages = page.getByRole("log", { name: "会话消息" });
  const plan = messages.getByRole("region", { name: "执行计划" });
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await expect(plan.getByText("拆成三个可追踪步骤完成请求。")).toBeVisible();
  await expect(plan.getByText("检查当前请求")).toBeVisible();
  await expect(plan.getByText("处理关键内容")).toBeVisible();
  await expect(plan.getByText("整理并返回结果")).toBeVisible();
  await expect(plan.getByLabel("步骤状态：进行中")).toBeVisible();
  await expect(plan.getByLabel("步骤状态：等待中")).toHaveCount(2);
  await expectNoHorizontalOverflow(page);

  await expect(plan.getByLabel("步骤状态：已完成")).toHaveCount(3, {
    timeout: 20_000,
  });
  await expect(messages.getByText("规划步骤 1 已完成。")).toBeVisible();
  await expect(messages.getByText("规划步骤 2 已完成。")).toBeVisible();
  await expect(messages.getByText("规划步骤 3 已完成。")).toBeVisible();
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();

  await page.reload();
  const restored = page
    .getByRole("log", { name: "会话消息" })
    .getByRole("region", { name: "执行计划" });
  await expect(restored).toBeVisible({ timeout: 20_000 });
  await expect(restored.getByLabel("步骤状态：已完成")).toHaveCount(3);
  await expect(restored.getByText("检查当前请求")).toBeVisible();
  await expect(restored.getByText("整理并返回结果")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("marks unfinished plan steps skipped when the user stops the run", async ({
  page,
}) => {
  await page.goto("/#/agent");
  await startAgentConversation(page);
  await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .fill("显式规划测试");
  await page.getByRole("button", { name: "发送" }).click();

  const plan = page
    .getByRole("log", { name: "会话消息" })
    .getByRole("region", { name: "执行计划" });
  await expect(plan).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "停止" }).click();

  await expect(plan.getByLabel("步骤状态：已跳过")).toHaveCount(3, {
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "重试" })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
