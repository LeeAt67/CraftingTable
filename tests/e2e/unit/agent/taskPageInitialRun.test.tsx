import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import { saveAgentTaskLaunchHandoff } from "@/controllers/agentTaskLaunchHandoff";
import type { AgentTaskDetail } from "@/models/agentTaskContracts";

const taskEffect = vi.hoisted(() => ({
  loadTasks: vi.fn(async () => [[], null] as const),
  loadTask: vi.fn(async () => [null, null] as const),
  createTask: vi.fn(),
  createTaskFromSource: vi.fn(),
  updateTask: vi.fn(),
  createTaskSession: vi.fn(),
}));
vi.mock("@/controllers/effects/useAgentTaskEffect", () => ({
  useAgentTaskEffect: () => taskEffect,
}));

const sendInitialPrompt = vi.hoisted(() => vi.fn());
vi.mock("@/models/agentTaskPromptTransport", () => ({
  sendAgentTaskInitialPrompt: sendInitialPrompt,
}));

const { default: AgentTaskPage } = await import("@/pages/agent/taskPage");

const detail: AgentTaskDetail = {
  task: {
    id: "task-1",
    title: "准备评审",
    goal: "整理材料",
    status: "open",
    source: {
      type: "today_item",
      id: "item-1",
      label: "准备评审",
      snapshot: { date: "2026-12-29" },
    },
    primarySessionId: "session-1",
    planRevision: 0,
    progressSummary: "",
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:01.000Z",
  },
  sessions: [
    {
      id: "session-1",
      title: "新会话",
      taskId: "task-1",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    },
  ],
  events: [],
  actions: [],
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/agent/tasks/task-1"]}>
      <Routes>
        <Route path="/agent/tasks/:taskId" element={<AgentTaskPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  resetAgentTaskStore();
  vi.clearAllMocks();
  useAgentTaskStore.setState({
    tasks: [detail.task],
    detailsById: { "task-1": detail },
    detailPhasesById: { "task-1": "ready" },
  });
  saveAgentTaskLaunchHandoff({
    taskId: "task-1",
    sessionId: "session-1",
    prompt: "整理材料",
    clientRequestId: "initial-request-1",
    status: "pending",
    createdAt: "2026-12-30T00:00:00.000Z",
  });
});

describe("AgentTaskPage initial run", () => {
  it("keeps the task and retries its first prompt from the task detail page", async () => {
    const user = userEvent.setup();
    sendInitialPrompt
      .mockRejectedValueOnce(new Error("模型服务请求失败"))
      .mockResolvedValueOnce(undefined);
    renderPage();

    expect(screen.getByLabelText("任务标题")).toHaveValue("准备评审");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "任务和来源已保存，可以重新发送",
    );
    await user.click(screen.getByRole("button", { name: "重新发送" }));

    await waitFor(() => {
      expect(sendInitialPrompt).toHaveBeenCalledTimes(2);
    });
    expect(sendInitialPrompt.mock.calls[0][0]).toEqual(
      sendInitialPrompt.mock.calls[1][0],
    );
    expect(sendInitialPrompt).toHaveBeenCalledWith({
      sessionId: "session-1",
      prompt: "整理材料",
      clientRequestId: "initial-request-1",
    });
    expect(taskEffect.createTaskFromSource).not.toHaveBeenCalled();
    expect(screen.getByLabelText("任务标题")).toHaveValue("准备评审");
  });
});
