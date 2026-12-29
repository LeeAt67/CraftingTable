import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentSidebar } from "@/components/agent/agentSidebar";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";

const taskEffect = vi.hoisted(() => ({
  loadTasks: vi.fn(async () => [[], null] as const),
  loadTask: vi.fn(async () => [null, null] as const),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  createTaskSession: vi.fn(),
}));

vi.mock("@/controllers/effects/useAgentTaskEffect", () => ({
  useAgentTaskEffect: () => taskEffect,
}));

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

describe("AgentSidebar", () => {
  beforeEach(() => {
    resetAgentStore();
    resetAgentTaskStore();
    vi.clearAllMocks();
    useAgentStore.getState().setSessions([
      {
        id: "session-1",
        title: "知识库里面有什么",
        createdAt: "2026-12-21T09:42:41.000Z",
        updatedAt: "2026-12-21T09:42:41.000Z",
      },
    ]);
  });

  it("always shows session details when embedded in the workspace sidebar", () => {
    render(
      <MemoryRouter>
        <AgentSidebar embedded />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "知识库里面有什么" });
    const details = within(link).getByText("知识库里面有什么");
    const detailsRow = details.parentElement;
    const time = detailsRow?.lastElementChild;

    expect(link).toHaveClass("justify-start");
    expect(link).not.toHaveClass("justify-center");
    expect(details).not.toHaveClass("hidden");
    expect(time).not.toBeNull();
    expect(time).not.toHaveClass("hidden");
  });

  it("keeps the standalone narrow rail as icon-only", () => {
    render(
      <MemoryRouter>
        <AgentSidebar />
      </MemoryRouter>,
    );

    const link = screen.getByRole("link", { name: "知识库里面有什么" });
    const details = within(link).getByText("知识库里面有什么");

    expect(link).toHaveClass("justify-center");
    expect(link).not.toHaveClass("justify-start");
    expect(details).toHaveClass("hidden");
  });

  it("shows task and conversation creation entries", () => {
    render(
      <MemoryRouter>
        <AgentSidebar embedded />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("button", { name: "新建任务" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "新建对话" }),
    ).toBeVisible();
  });

  it("separates active tasks from ordinary conversations", () => {
    useAgentStore.getState().upsertSession({
      id: "session-task",
      title: "任务对话",
      taskId: "task-1",
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:01.000Z",
    });
    useAgentTaskStore.getState().setTasks([
      {
        id: "task-1",
        title: "准备评审",
        goal: "整理材料",
        status: "in_progress",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:01.000Z",
      },
      {
        id: "task-2",
        title: "已归档任务",
        goal: "归档",
        status: "archived",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:01.000Z",
      },
    ]);
    render(
      <MemoryRouter>
        <AgentSidebar embedded />
      </MemoryRouter>,
    );

    const tasksNav = screen.getByRole("navigation", { name: "任务列表" });
    expect(within(tasksNav).getByRole("link", { name: "准备评审" })).toHaveAttribute(
      "href",
      "/agent/tasks/task-1",
    );
    expect(within(tasksNav).queryByRole("link", { name: "已归档任务" })).toBeNull();
    expect(
      within(tasksNav).queryByRole("link", { name: "任务对话" }),
    ).toBeNull();
    expect(
      within(tasksNav).getByRole("link", { name: "知识库里面有什么" }),
    ).toBeVisible();
  });

  it("navigates to the task creation view from the new task button", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/agent"]}>
        <AgentSidebar embedded />
        <LocationDisplay />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: "新建任务" }));

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/agent?new=task",
    );
  });
});
