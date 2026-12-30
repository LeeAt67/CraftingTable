import { expect, test, type Page } from "@playwright/test";

function localDate(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function concreteTitle(date: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(`${date}T00:00:00`));
}

function itemFor(date: string) {
  return {
    id: `item-${date}`,
    kind: "task",
    title: `安排-${date}`,
    status: "planned",
    categoryId: "work",
    startAt: `${date}T10:00:00+08:00`,
    createdAt: `${date}T00:00:00.000Z`,
    updatedAt: `${date}T00:00:00.000Z`,
  };
}

async function expectHashDate(page: Page, date: string) {
  await expect(page).toHaveURL(new RegExp(`#/\\?date=${date}$`));
  expect(new URL(page.url()).hash).toBe(`#/?date=${date}`);
}

async function expectLoaded(page: Page) {
  await expect(
    page.getByRole("status", { name: "正在加载日程" }),
  ).toHaveCount(0);
}

function topbar(page: Page) {
  return page
    .getByRole("banner")
    .filter({ has: page.getByRole("link", { name: "设置" }) });
}

async function expectDateTitle(page: Page, title: string) {
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(topbar(page)).toContainText(title);
}

test("Today date navigation persists through URL and browser history", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const requests: URLSearchParams[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/today") requests.push(url.searchParams);
  });

  const today = localDate();
  const yesterday = localDate(-1);
  const tomorrow = localDate(1);
  const dayAfterTomorrow = localDate(2);

  await page.goto(`/#/?date=${today}`);
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectDateTitle(page, "今日");
  await expectHashDate(page, today);
  await expectLoaded(page);

  const previous = page.getByRole("button", { name: "上一天" });
  await previous.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "昨天" })).toBeVisible();
  await expectDateTitle(page, "昨天");
  await expectHashDate(page, yesterday);
  await expectLoaded(page);

  const todayButton = page.getByRole("button", { name: "今天" });
  await todayButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectDateTitle(page, "今日");
  await expectHashDate(page, today);
  await expectLoaded(page);

  await page.getByRole("button", { name: "下一天" }).click();
  await expect(page.getByRole("heading", { name: "明天" })).toBeVisible();
  await expectDateTitle(page, "明天");
  await expectHashDate(page, tomorrow);
  await expectLoaded(page);
  await expect(page.getByText("这一天还没有安排")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("heading", { name: "明天" })).toBeVisible();
  await expectDateTitle(page, "明天");
  await expectHashDate(page, tomorrow);
  await expectLoaded(page);

  await page.goBack();
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectDateTitle(page, "今日");
  await expectHashDate(page, today);
  await expectLoaded(page);

  await page.goForward();
  await expect(page.getByRole("heading", { name: "明天" })).toBeVisible();
  await expectDateTitle(page, "明天");
  await expectHashDate(page, tomorrow);
  await expectLoaded(page);

  const next = page.getByRole("button", { name: "下一天" });
  await next.focus();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("heading", { name: concreteTitle(dayAfterTomorrow) }),
  ).toBeVisible();
  await expectDateTitle(page, concreteTitle(dayAfterTomorrow));
  await expectHashDate(page, dayAfterTomorrow);
  await expectLoaded(page);

  await todayButton.click();
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectDateTitle(page, "今日");
  await expectHashDate(page, today);
  await expectLoaded(page);

  expect(requests.length).toBeGreaterThanOrEqual(6);
  for (const params of requests) {
    expect(params.get("date")).toBeTruthy();
    expect(params.get("tz")).toBeTruthy();
  }
  const requestedDates = requests.map((params) => params.get("date"));
  for (const date of [today, yesterday, tomorrow, dayAfterTomorrow]) {
    expect(requestedDates).toContain(date);
  }
});

test("Today empty date shows the dedicated empty state without error", async ({
  page,
}) => {
  const emptyDate = "2099-01-01";
  await page.goto(`/#/?date=${emptyDate}`);
  await expect(
    page.getByRole("heading", { name: concreteTitle(emptyDate) }),
  ).toBeVisible();
  await expectDateTitle(page, concreteTitle(emptyDate));
  await expect(page.getByText("这一天还没有安排")).toBeVisible();
  await expect(page.getByText("今天还没有安排")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expectHashDate(page, emptyDate);
  await expectLoaded(page);
});

test("Today 今天 button returns to today with today's data", async ({
  page,
}) => {
  const today = localDate();
  const yesterday = localDate(-1);
  const todayItem = itemFor(today);
  const yesterdayItem = itemFor(yesterday);
  const requests: URLSearchParams[] = [];
  await page.route("**/api/v1/today*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.searchParams);
    const date = url.searchParams.get("date");
    const data =
      date === today
        ? [todayItem]
        : date === yesterday
          ? [yesterdayItem]
          : [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data }),
    });
  });

  await page.goto(`/#/?date=${yesterday}`);
  await expect(page.getByRole("heading", { name: "昨天" })).toBeVisible();
  await expect(page.getByText(yesterdayItem.title)).toBeVisible();
  await expect(page.getByText(todayItem.title)).toHaveCount(0);
  await expectHashDate(page, yesterday);

  const before = requests.length;
  await page.getByRole("button", { name: "今天" }).click();
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectHashDate(page, today);
  await expect(page.getByText(todayItem.title)).toBeVisible();
  await expect(page.getByText(yesterdayItem.title)).toHaveCount(0);
  await expectLoaded(page);

  const afterClick = requests.slice(before);
  expect(afterClick.length).toBeGreaterThanOrEqual(1);
  for (const params of afterClick) {
    expect(params.get("date")).toBe(today);
    expect(params.get("tz")).toBeTruthy();
  }
});

test("Today retry keeps the viewed date and timezone and shows that date's data", async ({
  page,
}) => {
  const today = localDate();
  const yesterday = localDate(-1);
  const todayItem = itemFor(today);
  const yesterdayItem = itemFor(yesterday);
  const requests: URLSearchParams[] = [];
  let failYesterday = true;

  await page.route("**/api/v1/today*", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.searchParams);
    const date = url.searchParams.get("date");
    if (date === yesterday && failYesterday) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "请求失败" },
        }),
      });
      return;
    }
    const data =
      date === yesterday
        ? [yesterdayItem]
        : date === today
          ? [todayItem]
          : [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data }),
    });
  });

  await page.goto(`/#/?date=${today}`);
  await expect(page.getByText(todayItem.title)).toBeVisible();
  await expectHashDate(page, today);

  await page.getByRole("button", { name: "上一天" }).click();
  await expect(page.getByRole("alert")).toContainText("请求失败");
  await expect(page.getByRole("heading", { name: "昨天" })).toBeVisible();
  await expectHashDate(page, yesterday);
  await expect(page.getByRole("button", { name: "重试" })).toBeVisible();

  failYesterday = false;
  const beforeRetry = requests.length;
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(yesterdayItem.title)).toBeVisible();
  await expect(page.getByText(todayItem.title)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "昨天" })).toBeVisible();
  await expectHashDate(page, yesterday);
  await expectLoaded(page);

  const retried = requests.slice(beforeRetry);
  expect(retried.length).toBeGreaterThanOrEqual(1);
  for (const params of retried) {
    expect(params.get("date")).toBe(yesterday);
    expect(params.get("tz")).toBeTruthy();
  }
});

test("Today ignores stale responses when dates change quickly", async ({
  page,
}) => {
  const today = localDate();
  const yesterday = localDate(-1);
  const tomorrow = localDate(1);
  const todayItem = itemFor(today);
  const yesterdayItem = itemFor(yesterday);
  const tomorrowItem = itemFor(tomorrow);

  await page.route("**/api/v1/today*", async (route) => {
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date");
    if (date === yesterday) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: [yesterdayItem] }),
      });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const data =
      date === today ? [todayItem] : date === tomorrow ? [tomorrowItem] : [];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data }),
    });
  });

  await page.goto(`/#/?date=${today}`);
  await expect(page.getByText(todayItem.title)).toBeVisible();
  await expectHashDate(page, today);

  await page.getByRole("button", { name: "上一天" }).click();
  await expectHashDate(page, yesterday);
  await expect(
    page.getByRole("status", { name: "正在加载日程" }),
  ).toBeVisible();

  const next = page.getByRole("button", { name: "下一天" });
  await next.click();
  await expect(page.getByRole("heading", { name: "今日" })).toBeVisible();
  await expectHashDate(page, today);
  await expect(page.getByText(todayItem.title)).toBeVisible();

  await next.click();
  await expect(page.getByRole("heading", { name: "明天" })).toBeVisible();
  await expectHashDate(page, tomorrow);
  await expect(page.getByText(tomorrowItem.title)).toBeVisible();
  await expect(page.getByText(yesterdayItem.title)).toHaveCount(0);

  await page.waitForTimeout(1800);
  await expect(page.getByRole("heading", { name: "明天" })).toBeVisible();
  await expectHashDate(page, tomorrow);
  await expect(page.getByText(tomorrowItem.title)).toBeVisible();
  await expect(page.getByText(yesterdayItem.title)).toHaveCount(0);
  await expect(page.getByText(todayItem.title)).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expectLoaded(page);
});
