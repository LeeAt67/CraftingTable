import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "../../support/assertions";
import { startAgentConversation } from "../../support/navigation";

async function startQuestionRun(page: Page, prompt: string) {
  await page.goto("/#/agent");
  await startAgentConversation(page);
  await expect(page).toHaveURL(/#\/agent\/.+/);

  const composer = page.getByRole("textbox", { name: "发送给 Agent" });
  await composer.fill(prompt);
  await page.getByRole("button", { name: "发送" }).click();

  const card = page.getByRole("region", { name: "需要你的回答" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  return card;
}

function messages(page: Page) {
  return page.getByRole("log", { name: "会话消息" });
}

test("answers a single-select question and continues the same run", async ({
  page,
}) => {
  const card = await startQuestionRun(page, "问答单选测试");
  await expect(card.getByText("请选择这次的发布方式")).toBeVisible();

  await card.getByRole("radio", { name: "立即发布" }).check();
  await card.getByRole("textbox", { name: "其他补充" }).fill("今天 18:00");
  await card.getByRole("button", { name: "提交回答" }).click();

  const list = messages(page);
  const summary = list.getByLabel("问题回答摘要");
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(summary.getByText("你的选择")).toBeVisible();
  await expect(summary.getByText("立即发布")).toBeVisible();
  await expect(summary.getByText("今天 18:00")).toBeVisible();

  await expect(list.getByText("已收到选择：立即发布")).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("补充：今天 18:00")).toBeVisible();
  await expect(list.getByText("· 生成中")).toHaveCount(0);
  await expect(page.getByLabel("你的消息")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("answers a multi-select question with custom text", async ({ page }) => {
  const card = await startQuestionRun(page, "问答多选测试");
  await expect(card.getByText("请选择需要通知的渠道")).toBeVisible();

  await card.getByRole("checkbox", { name: "邮件" }).check();
  await card.getByRole("checkbox", { name: "推送" }).check();
  await expect(card.getByText("已选择 2 个，需选择 1–3 个")).toBeVisible();
  await card
    .getByRole("textbox", { name: "其他补充" })
    .fill("另需短信提醒");
  await card.getByRole("button", { name: "提交回答" }).click();

  const list = messages(page);
  const summary = list.getByLabel("问题回答摘要");
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(summary.getByText("邮件")).toBeVisible();
  await expect(summary.getByText("推送")).toBeVisible();
  await expect(summary.getByText("另需短信提醒")).toBeVisible();

  await expect(list.getByText("已收到选择：邮件、推送")).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("补充：另需短信提醒")).toBeVisible();
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("answers a text question", async ({ page }) => {
  const card = await startQuestionRun(page, "问答文本测试");
  await expect(card.getByText("请补充本次发布的说明")).toBeVisible();

  await card
    .getByRole("textbox", { name: "回答" })
    .fill("今天 18:00 发布，提前十分钟通知。");
  await card.getByRole("button", { name: "提交回答" }).click();

  const list = messages(page);
  const summary = list.getByLabel("问题回答摘要");
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(summary.getByText("你的回答")).toBeVisible();
  await expect(
    summary.getByText("今天 18:00 发布，提前十分钟通知。"),
  ).toBeVisible();

  await expect(
    list.getByText("已收到回答：今天 18:00 发布，提前十分钟通知。"),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("skips a question and completes the run", async ({ page }) => {
  const card = await startQuestionRun(page, "问答跳过测试");
  await card.getByRole("button", { name: "跳过" }).click();

  const list = messages(page);
  await expect(list.getByText("已跳过", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("已跳过问题。")).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("· 生成中")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "需要你的回答" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("restores a pending question after reload and accepts an answer", async ({
  page,
}) => {
  let card = await startQuestionRun(page, "问答刷新测试");
  await expect(card.getByText("刷新后请选择恢复方式")).toBeVisible();

  await page.reload();

  card = page.getByRole("region", { name: "需要你的回答" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("刷新后请选择恢复方式")).toBeVisible();
  await card.getByRole("radio", { name: "继续执行" }).check();
  await card.getByRole("button", { name: "提交回答" }).click();

  const list = messages(page);
  const summary = list.getByLabel("问题回答摘要");
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(summary.getByText("继续执行")).toBeVisible();
  await expect(list.getByText("已收到选择：继续执行")).toBeVisible({
    timeout: 20_000,
  });
  await expect(list.getByText("· 生成中")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("stops the run while a question is waiting", async ({ page }) => {
  const card = await startQuestionRun(page, "问答停止测试");
  await expect(card.getByRole("button", { name: "提交回答" })).toBeVisible();

  await page.getByRole("button", { name: "停止" }).click();

  const list = messages(page);
  await expect(
    page.getByRole("region", { name: "问题不可用" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(list.getByRole("button", { name: "提交回答" })).toHaveCount(0);
  await expect(list.getByRole("button", { name: "跳过" })).toHaveCount(0);

  await page.reload();

  await expect(
    page.getByRole("region", { name: "问题不可用" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page
      .getByRole("region", { name: "问题不可用" })
      .getByText("问题已取消，无法继续回答。", { exact: true }),
  ).toBeVisible();
  await expect(list.getByText("· 生成中")).toHaveCount(0);
  await expect(list.getByRole("button", { name: "提交回答" })).toHaveCount(0);
  await expect(list.getByRole("button", { name: "跳过" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "重试" })).toBeVisible();
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
});

test("question card and composer stay separated at a 390px viewport", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const card = await startQuestionRun(page, "问答单选测试");
  await expect(card.getByText("请选择这次的发布方式")).toBeVisible();

  const cardBox = await card.boundingBox();
  const composerBox = await page
    .getByRole("textbox", { name: "发送给 Agent" })
    .boundingBox();
  const screenshot = await page.screenshot({
    path: testInfo.outputPath(
      `agent-question-${testInfo.project.name}.png`,
    ),
    fullPage: true,
  });
  await testInfo.attach(`agent-question-${testInfo.project.name}`, {
    body: screenshot,
    contentType: "image/png",
  });

  expect(cardBox).not.toBeNull();
  expect(composerBox).not.toBeNull();
  expect(cardBox!.height).toBeGreaterThan(0);
  expect(composerBox!.height).toBeGreaterThan(0);
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(composerBox!.y);
  expect(cardBox!.x).toBeGreaterThanOrEqual(0);
  expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(390);
  await expectNoHorizontalOverflow(page);
});
