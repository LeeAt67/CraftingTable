import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "../../support/assertions";
import { startAgentConversation } from "../../support/navigation";

async function startGenerativeUiRun(page: Page, prompt: string) {
  await page.goto("/#/agent");
  await startAgentConversation(page);
  await expect(page).toHaveURL(/#\/agent\/.+/);

  const composer = page.getByRole("textbox", { name: "发送给 Agent" });
  await composer.fill(prompt);
  await page.getByRole("button", { name: "发送" }).click();
}

function messages(page: Page) {
  return page.getByRole("log", { name: "会话消息" });
}

async function fillRequiredForm(page: Page) {
  const form = page.getByRole("region", { name: "创建周报" });
  await form.getByLabel("主题", { exact: true }).fill("本周进展");
  await form.getByLabel("天数", { exact: true }).fill("3");
  await form.getByLabel("渠道", { exact: true }).selectOption("email");
  await form.getByRole("checkbox", { name: "工作" }).check();
  await form.getByRole("checkbox", { name: "发送总结" }).check();
  return form;
}

test("renders a generative ui card and sends its prompt action", async ({
  page,
}) => {
  await startGenerativeUiRun(page, "生成式UI卡片测试");

  const list = messages(page);
  const card = page.getByRole("region", { name: "收入与计划概览" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("本月收入")).toBeVisible();
  await expect(card.getByText("本月支出")).toBeVisible();
  const chart = card.getByRole("img", { name: "月收入柱状图" });
  await expect(chart).toBeVisible();
  const bars = chart.locator('span[aria-hidden="true"]');
  expect(await bars.count()).toBeGreaterThan(0);
  for (const bar of await bars.all()) {
    const barBox = await bar.boundingBox();
    expect(barBox).not.toBeNull();
    expect(barBox!.height).toBeGreaterThan(0);
  }
  await expect(card.getByText("收入大于支出。")).toHaveCount(0);
  await expect(list.getByText("已生成收入概览卡片。")).toBeVisible({
    timeout: 20_000,
  });

  await card.getByRole("button", { name: "进一步规划" }).click();

  await expect(page.getByLabel("你的消息")).toHaveCount(2);
  await expect(list.getByText("已收到卡片动作：进一步规划。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("收入与计划概览")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("switches generative ui tabs locally without creating a message", async ({
  page,
}) => {
  await startGenerativeUiRun(page, "生成式UI本地交互测试");

  const card = page.getByRole("region", { name: "按月收入概览" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(messages(page).getByText("已生成收入概览卡片。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("tab", { name: "5 月" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(card.getByText("5 月收入保持稳定。")).toBeVisible();
  await expect(card.getByText("¥12.8 万")).toBeVisible();
  await expect(
    card.getByRole("img", { name: "5 月收入柱状图" }),
  ).toBeVisible();

  const userMessages = page.getByLabel("你的消息");
  const agentMessages = page.getByRole("article", { name: "Agent 消息" });
  await expect(userMessages).toHaveCount(1);
  await expect(agentMessages).toHaveCount(1);

  await card.getByRole("tab", { name: "6 月" }).click();

  await expect(card.getByRole("tab", { name: "6 月" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(card.getByText("6 月副业收入提升。")).toBeVisible();
  await expect(card.getByText("¥14.2 万")).toBeVisible();
  await expect(
    card.getByRole("img", { name: "6 月收入柱状图" }),
  ).toBeVisible();

  await page.waitForTimeout(500);
  await expect(userMessages).toHaveCount(1);
  await expect(agentMessages).toHaveCount(1);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("submits a generative ui form and continues the same run", async ({
  page,
}) => {
  await startGenerativeUiRun(page, "生成式UI表单测试");

  const form = await fillRequiredForm(page);
  await form.getByRole("button", { name: "提交周报" }).click();

  const list = messages(page);
  const submittedMessage = list.getByRole("article", { name: "你的消息" }).last();
  await expect(submittedMessage).toContainText("主题：本周进展", {
    timeout: 20_000,
  });
  await expect(
    list.getByRole("region", { name: "表单提交摘要" }),
  ).toHaveCount(0);
  await expect(list.getByText("表单已提交")).toHaveCount(0);
  await expect(list.getByText("已收到表单：本周进展")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByLabel("你的消息")).toHaveCount(2);
  await expect(
    list.getByRole("article", { name: "Agent 消息" }),
  ).toHaveCount(2);
  expect(
    await submittedMessage.evaluate(
      (element) =>
        element.parentElement?.closest('article[aria-label="Agent 消息"]') !==
        null,
    ),
  ).toBe(false);
  const continuationBox = await list
    .getByText("已收到表单：本周进展")
    .boundingBox();
  const submittedMessageBox = await submittedMessage.boundingBox();
  expect(continuationBox).not.toBeNull();
  expect(submittedMessageBox).not.toBeNull();
  expect(submittedMessageBox!.y).toBeLessThan(continuationBox!.y);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("skips a generative ui form", async ({ page }) => {
  await startGenerativeUiRun(page, "生成式UI表单测试");

  const form = page.getByRole("region", { name: "创建周报" });
  await expect(form).toBeVisible({ timeout: 20_000 });
  await form.getByRole("button", { name: "稍后填写" }).click();

  const list = messages(page);
  await expect(
    list.getByRole("article", { name: "你的消息" }).last(),
  ).toContainText("我暂时跳过“创建周报”表单。", { timeout: 20_000 });
  await expect(list.getByText("已跳过表单", { exact: true })).toHaveCount(0);
  await expect(list.getByText("已跳过表单。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("restores a waiting generative ui form after reload and submits it", async ({
  page,
}) => {
  await startGenerativeUiRun(page, "生成式UI表单测试");

  await expect(
    page.getByRole("region", { name: "创建周报" }),
  ).toBeVisible({ timeout: 20_000 });
  await page.reload();

  const form = await fillRequiredForm(page);
  await form.getByRole("button", { name: "提交周报" }).click();

  const list = messages(page);
  await expect(
    list.getByRole("article", { name: "你的消息" }).last(),
  ).toContainText("主题：本周进展", { timeout: 20_000 });
  await expect(list.getByText("已收到表单：本周进展")).toBeVisible({
    timeout: 20_000,
  });
  await page.reload();
  const restoredList = messages(page);
  await expect(
    restoredList.getByRole("article", { name: "你的消息" }).last(),
  ).toContainText("主题：本周进展", { timeout: 20_000 });
  await expect(restoredList.getByText("已收到表单：本周进展")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("stops a waiting generative ui form", async ({ page }) => {
  await startGenerativeUiRun(page, "生成式UI表单测试");

  await expect(
    page.getByRole("region", { name: "创建周报" }),
  ).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "停止" }).click();

  await expect(page.getByText("表单已取消，无法继续提交。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole("button", { name: "提交周报" }),
  ).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("表单已取消，无法继续提交。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("keeps generative ui inside the message viewport on mobile", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startGenerativeUiRun(page, "生成式UI卡片测试");

  const card = page.getByRole("region", { name: "收入与计划概览" });
  await expect(card).toBeVisible({ timeout: 20_000 });

  const cardBox = await card.boundingBox();
  const composerBox = await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .boundingBox();
  const screenshot = await page.screenshot({
    path: testInfo.outputPath(`agent-generative-ui-${testInfo.project.name}.png`),
    fullPage: true,
  });
  await testInfo.attach(`agent-generative-ui-${testInfo.project.name}`, {
    body: screenshot,
    contentType: "image/png",
  });

  expect(cardBox).not.toBeNull();
  expect(composerBox).not.toBeNull();
  expect(cardBox!.height).toBeGreaterThan(0);
  expect(composerBox!.height).toBeGreaterThan(0);
  expect(cardBox!.x).toBeGreaterThanOrEqual(0);
  expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(390);
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(composerBox!.y);
  await expectNoHorizontalOverflow(page);
});

test("keeps quiz sr-only content inside the message scroller", async ({
  page,
}) => {
  await page.setViewportSize({ width: 583, height: 600 });
  await startGenerativeUiRun(page, "生成式UI卡片测试");

  const card = page.getByRole("region", { name: "收入与计划概览" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("选择答案", { exact: true })).toHaveCount(1);

  const metrics = await messages(page).evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    return {
      documentClientHeight: document.documentElement.clientHeight,
      documentScrollHeight: document.documentElement.scrollHeight,
    };
  });

  expect(metrics.documentScrollHeight).toBeLessThanOrEqual(
    metrics.documentClientHeight,
  );
});
