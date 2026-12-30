import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ItemTimeline } from "@/components/today/itemTimeline";
import { resetSettingsStore } from "@/controllers/stores/settingsStore";
import { useTodayStore } from "@/controllers/stores/todayStore";
import type { Item } from "@/models/contracts";

const todayEffect = vi.hoisted(() => ({
  createItem: vi.fn(),
  completeItem: vi.fn(),
  uncompleteItem: vi.fn(),
  retryToday: vi.fn(),
}));
vi.mock("@/controllers/effects/useTodayEffect", () => ({
  useTodayEffect: () => todayEffect,
}));

const taskEffect = vi.hoisted(() => ({
  createTaskFromSource: vi.fn(),
}));
vi.mock("@/controllers/effects/useAgentTaskEffect", () => ({
  useAgentTaskEffect: () => taskEffect,
}));

const { default: TodayPage } = await import("@/pages/today");

const item: Item = {
  id: "item-1",
  kind: "task",
  title: "准备评审",
  description: "整理材料",
  status: "planned",
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z",
};

beforeEach(() => {
  window.sessionStorage.clear();
  resetSettingsStore();
  vi.clearAllMocks();
  useTodayStore.setState({
    items: [item],
    categories: [],
    phase: "ready",
    errorMessage: null,
  });
  taskEffect.createTaskFromSource.mockResolvedValue([
    {
      task: {
        id: "task-1",
        title: "准备评审",
        goal: "处理：准备评审",
        status: "open",
        source: { type: "today_item", id: "item-1" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
      session: {
        id: "session-1",
        title: "新会话",
        taskId: "task-1",
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    },
    null,
  ]);
});

describe("Today Agent delegation", () => {
  it("shows a per-item 交给 Agent action and passes the item to the callback", async () => {
    const onDelegate = vi.fn();
    const user = userEvent.setup();
    render(
      <ItemTimeline
        items={[item]}
        onToggle={() => undefined}
        onDelegate={onDelegate}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "交给 Agent：准备评审" }),
    );
    expect(onDelegate).toHaveBeenCalledWith(item);
  });

  it("delegates from the requested date view with that date and the item snapshot", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/?date=1999-01-02"]}>
        <TodayPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: /1999年1月2日/ }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "交给 Agent：准备评审" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Today · 1999-01-02 · 已计划")).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: {
          type: "today_item",
          id: "item-1",
          date: "1999-01-02",
          timezone: expect.any(String),
        },
        clientRequestId: expect.any(String),
      });
    });
  });
});
