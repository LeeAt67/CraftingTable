import { expect, test } from "@playwright/test";

async function resetSettings(page: import("@playwright/test").Page) {
  await page.goto("/#/settings");
  await page.request.post(
    new URL("/api/v1/settings/update", page.url()).toString(),
    {
      data: {
        weekStart: "monday",
        timeFormat: "24h",
        defaultCategoryId: null,
      },
    },
  );
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await resetSettings(page);
});

test("settings is reachable from the primary navigation", async ({ page }) => {
  await page.goto("/#/");
  await page
    .getByRole("banner")
    .getByRole("link", { name: "设置" })
    .click();

  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByRole("heading", { name: "设置" })).toBeVisible();
  await page.getByRole("link", { name: "返回今日" }).click();
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
});

test("domain preferences persist and converge across windows", async ({
  page,
}) => {
  const second = await page.context().newPage();
  await second.goto("/#/settings");

  await page.getByRole("button", { name: "周日" }).click();
  await page.getByRole("button", { name: "12 小时制" }).click();
  await page.getByLabel("默认分类").selectOption("work");
  await expect(page.getByRole("status")).toHaveText("已保存");

  await page.reload();
  await expect(page.getByRole("button", { name: "周日" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("button", { name: "12 小时制" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("默认分类")).toHaveValue("work");

  await page.getByRole("button", { name: "24 小时制" }).click();
  await expect(
    second.getByRole("button", { name: "24 小时制" }),
  ).toHaveAttribute("aria-pressed", "true");
  await second.close();
});

test("quick capture uses the default category and timeline uses time format", async ({
  page,
}) => {
  await page.goto("/#/");
  const startAt = new Date().toISOString();
  await page.request.post(
    new URL("/api/v1/settings/update", page.url()).toString(),
    {
      data: { defaultCategoryId: "work", timeFormat: "12h" },
    },
  );
  const title = `偏好任务-${Date.now()}`;
  const timelineTitle = `时间格式任务-${Date.now()}`;
  await page.request.post(
    new URL("/api/v1/item/create", page.url()).toString(),
    {
      data: { title: timelineTitle, startAt },
    },
  );
  await page.reload();

  const expectedTime = await page.evaluate((value) => {
    return new Intl.DateTimeFormat("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(value));
  }, startAt);
  await expect(
    page
      .getByRole("article")
      .filter({ hasText: timelineTitle })
      .getByText(expectedTime),
  ).toBeVisible();

  await page.getByRole("button", { name: "新建待办" }).click();
  await page.getByRole("textbox", { name: "待办标题" }).fill(title);
  await page.getByRole("button", { name: "保存" }).click();
  await expect(page.getByText(title)).toBeVisible();

  const response = await page.request.get(
    new URL("/api/v1/today", page.url()).toString(),
  );
  const body = (await response.json()) as {
    data: Array<{ title: string; categoryId?: string }>;
  };
  expect(body.data.find((item) => item.title === title)?.categoryId).toBe(
    "work",
  );
});
