import { expect, test, type Page } from "@playwright/test";
import { startAgentConversation } from "../../support/navigation";

async function sendMarkdownPrompt(page: Page, prompt: string) {
  await page.goto("/#/agent");
  await startAgentConversation(page);
  await page.getByRole("textbox", { name: "发送给 Agent" }).fill(prompt);
  await page.getByRole("button", { name: "发送" }).click();
  return page.getByRole("log", { name: "会话消息" });
}

test("renders markdown, code and formulas without unsafe content", async ({
  page,
}) => {
  const messages = await sendMarkdownPrompt(page, "Markdown 渲染验收");

  await expect(
    messages.locator("strong", { hasText: "重点内容" }),
  ).toBeVisible();
  await expect(messages.getByRole("table")).toBeVisible();
  await expect(messages.locator("pre code")).toContainText("const answer = 42");
  await expect(messages.locator(".katex-display")).toBeVisible();
  await expect(messages.getByText(/图片已隐藏：追踪像素/)).toBeVisible();
  await expect(messages.locator("img")).toHaveCount(0);
  await expect(messages.getByRole("link", { name: "危险链接" })).toHaveCount(0);
  await expect(messages.locator("script")).toHaveCount(0);
  await expect(messages.getByText("超长内容尾部标记")).toBeVisible();
  const rootLayout = await page.evaluate(() => ({
    fitsWidth:
      document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    fitsHeight:
      document.documentElement.scrollHeight <=
      document.documentElement.clientHeight,
  }));
  expect(rootLayout.fitsWidth).toBe(true);
  expect(rootLayout.fitsHeight).toBe(true);
});

test("restores streamed markdown and formulas after a reload", async ({
  page,
}) => {
  const messages = await sendMarkdownPrompt(page, "Markdown 恢复测试");

  await expect(
    messages.getByRole("heading", { name: "Markdown 恢复" }),
  ).toBeVisible();
  await page.reload();

  await expect(
    page
      .getByRole("log", { name: "会话消息" })
      .getByRole("heading", { name: "Markdown 恢复" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("log", { name: "会话消息" })
      .getByText("恢复完成标记"),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    page.getByRole("log", { name: "会话消息" }).locator(".katex-display"),
  ).toBeVisible();
});

test("keeps long streamed markdown pinned to the bottom", async ({ page }) => {
  const messages = await sendMarkdownPrompt(page, "流式跟随测试");

  await expect(messages.getByText("流式跟随尾部标记")).toBeVisible();

  const distanceFromBottom = await messages.evaluate(
    (node) => node.scrollHeight - node.scrollTop - node.clientHeight,
  );
  expect(distanceFromBottom).toBeLessThanOrEqual(8);
});

test("keeps long markdown inside its own scrollers at 390px", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile layout only");
  const messages = await sendMarkdownPrompt(page, "Markdown 渲染验收");

  await expect(messages.locator("pre code")).toBeVisible();
  await expect(messages.getByRole("table")).toBeVisible();
  await expect(messages.locator(".katex-display")).toBeVisible();

  const layout = await page.evaluate(() => {
    const read = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      return node
        ? {
            overflowX: getComputedStyle(node).overflowX,
            scrollable: node.scrollWidth > node.clientWidth,
          }
        : null;
    };
    return {
      rootFits: document.documentElement.scrollWidth <= window.innerWidth,
      rootHeightFits:
        document.documentElement.scrollHeight <=
        document.documentElement.clientHeight,
      code: read(".agent-markdown pre"),
      table: read(".agent-markdown-table-scroll"),
      formula: read(".agent-markdown .katex-display"),
    };
  });

  expect(layout.rootFits).toBe(true);
  expect(layout.rootHeightFits).toBe(true);
  expect(layout.code?.overflowX).toBe("auto");
  expect(layout.table?.overflowX).toBe("auto");
  expect(layout.formula?.overflowX).toBe("auto");
});

test("keeps markdown readable across light and dark accent themes", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "theme matrix on desktop");
  await page.goto("/#/");
  await page.evaluate(() => {
    localStorage.setItem(
      "leeat-theme",
      JSON.stringify({ state: { mode: "light", accent: "yolk" }, version: 2 }),
    );
  });
  await page.reload();

  const messages = await sendMarkdownPrompt(page, "Markdown 渲染验收");
  await expect(messages.locator("strong", { hasText: "重点内容" })).toBeVisible();
  await expect(messages.locator(".katex-display")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "yolk");

  await page.evaluate(() => {
    localStorage.setItem(
      "leeat-theme",
      JSON.stringify({ state: { mode: "dark", accent: "sky" }, version: 2 }),
    );
  });
  await page.reload();

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "sky");
  await expect(
    page
      .getByRole("log", { name: "会话消息" })
      .locator("strong", { hasText: "重点内容" }),
  ).toBeVisible();
  await expect(
    page.getByRole("log", { name: "会话消息" }).locator(".katex-display"),
  ).toBeVisible();
});
