import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import AgentPage from "@/pages/agent";

const effect = vi.hoisted(() => ({
  loadSessions: vi.fn(async () => [[], null] as const),
  loadSession: vi.fn(async () => [null, null] as const),
  createSession: vi.fn(),
  sendMessage: vi.fn(),
  retryLastMessage: vi.fn(),
  cancelRun: vi.fn(),
}));

vi.mock("@/controllers/effects/useAgentEffect", () => ({
  useAgentEffect: () => effect,
}));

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

describe("AgentPage", () => {
  beforeEach(() => {
    resetAgentStore();
    resetAgentTaskStore();
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("does not repeat an inline agent failure in the page banner", () => {
    const failure = {
      code: "AGENT_PROVIDER_FAILED",
      kind: "server",
      message: "模型服务请求失败",
      retryable: true,
    } as const;
    useAgentStore.getState().setActiveSession("session-1");
    useAgentStore.getState().setError(failure);
    useAgentStore.getState().setSessionMessages(
      "session-1",
      [
        {
          id: "assistant-1",
          sessionId: "session-1",
          seq: 1,
          role: "assistant",
          status: "failed",
          activeRunId: "run-1",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
      [
        {
          id: "error-1",
          messageId: "assistant-1",
          runId: "run-1",
          index: 0,
          type: "error",
          status: "failed",
          content: { type: "error", error: failure },
          createdAt: "2026-11-05T00:00:01.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
    );

    render(
      <MemoryRouter initialEntries={["/agent/session-1"]}>
        <Routes>
          <Route path="/agent/:sessionId" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const log = screen.getByRole("log", { name: "会话消息" });
    expect(within(log).getByText("模型服务请求失败")).toBeVisible();
    expect(screen.getAllByText("模型服务请求失败")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "重试" })).toHaveLength(1);
  });

  it("disables the composer while another session is streaming", () => {
    useAgentStore.getState().upsertSession({
      id: "session-b",
      title: "新会话",
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:01.000Z",
    });
    useAgentStore.getState().setActiveSession("session-b");
    useAgentStore.getState().setLiveRun({
      sessionId: "session-a",
      runId: "run-a",
    });
    useAgentStore.getState().setSendPhase("streaming");

    render(
      <MemoryRouter initialEntries={["/agent/session-b"]}>
        <Routes>
          <Route path="/agent/:sessionId" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("textbox", { name: "发送给 Agent" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
  });

  it("shows the task center at /agent with task and conversation entries", () => {
    useAgentTaskStore.getState().setTasks([
      {
        id: "task-1",
        title: "准备评审",
        goal: "整理材料",
        status: "open",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
    ]);
    render(
      <MemoryRouter initialEntries={["/agent"]}>
        <Routes>
          <Route path="/agent" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "我的 Agent" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "准备评审" })).toBeVisible();
    expect(
      screen.getAllByRole("button", { name: "新建任务" }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByRole("button", { name: "新建对话" }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it("opens the manual task form for ?new=task and navigates to the created task", async () => {
    taskEffect.createTask.mockResolvedValueOnce([
      {
        id: "task-new",
        title: "新任务",
        goal: "完成目标",
        status: "open",
        source: { type: "manual" },
        planRevision: 0,
        progressSummary: "",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
      null,
    ]);
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/agent?new=task"]}>
        <Routes>
          <Route path="/agent" element={<AgentPage />} />
          <Route path="/agent/tasks/:taskId" element={<p>任务详情占位</p>} />
        </Routes>
        <LocationDisplay />
      </MemoryRouter>,
    );

    const form = screen.getByRole("form", { name: "新建任务" });
    await user.type(within(form).getByLabelText("标题"), "新任务");
    await user.type(within(form).getByLabelText("目标"), "完成目标");
    await user.click(within(form).getByRole("button", { name: "创建任务" }));

    await waitFor(() => {
      expect(taskEffect.createTask).toHaveBeenCalledWith({
        title: "新任务",
        goal: "完成目标",
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/agent/tasks/task-new",
      );
    });
  });

  it("shows task navigation only for a task-bound conversation", () => {
    useAgentStore.getState().setSessions([
      {
        id: "session-task",
        title: "任务对话",
        taskId: "task-1",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
      {
        id: "session-plain",
        title: "普通对话",
        createdAt: "2026-12-30T00:00:00.000Z",
        updatedAt: "2026-12-30T00:00:01.000Z",
      },
    ]);
    const { unmount } = render(
      <MemoryRouter initialEntries={["/agent/session-task"]}>
        <Routes>
          <Route path="/agent/:sessionId" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const nav = screen.getByRole("navigation", { name: "任务导航" });
    expect(
      within(nav).getByRole("link", { name: "查看任务详情" }),
    ).toHaveAttribute("href", "/agent/tasks/task-1");
    unmount();

    render(
      <MemoryRouter initialEntries={["/agent/session-plain"]}>
        <Routes>
          <Route path="/agent/:sessionId" element={<AgentPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      screen.queryByRole("navigation", { name: "任务导航" }),
    ).toBeNull();
  });
});
