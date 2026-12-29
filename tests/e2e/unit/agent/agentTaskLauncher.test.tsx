import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  AgentTaskLauncher,
  type AgentTaskLauncherSource,
} from "@/components/agent/agentTaskLauncher";
import { readAgentTaskLaunchHandoff } from "@/controllers/agentTaskLaunchHandoff";
import type { AgentSession } from "@/models/agentContracts";
import type { AgentTask } from "@/models/agentTaskContracts";

const taskEffect = vi.hoisted(() => ({
  createTaskFromSource: vi.fn(),
}));

vi.mock("@/controllers/effects/useAgentTaskEffect", () => ({
  useAgentTaskEffect: () => taskEffect,
}));

const session: AgentSession = {
  id: "session-1",
  title: "新会话",
  taskId: "task-1",
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:01.000Z",
};

function createdTask(
  source: AgentTask["source"] = {
    type: "today_item",
    id: "item-1",
    label: "准备评审",
  },
  goal = "处理：准备评审",
): AgentTask {
  return {
    id: "task-1",
    title: "准备评审",
    goal,
    status: "open",
    source,
    primarySessionId: session.id,
    planRevision: 0,
    progressSummary: "",
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

function LocationDisplay() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderLauncher(
  source: AgentTaskLauncherSource,
  overrides: {
    onClose?: () => void;
    prepare?: () => void | boolean | Promise<void | boolean>;
  } = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  const result = render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route
          path="/"
          element={
            <>
              <AgentTaskLauncher
                open
                source={source}
                onClose={onClose}
                {...(overrides.prepare ? { prepare: overrides.prepare } : {})}
              />
              <LocationDisplay />
            </>
          }
        />
        <Route path="/agent/tasks/:taskId" element={<LocationDisplay />} />
      </Routes>
    </MemoryRouter>,
  );
  return { ...result, onClose };
}

const todaySource: AgentTaskLauncherSource = {
  type: "today_item",
  id: "item-1",
  title: "准备评审",
  date: "2026-12-29",
  timezone: "Asia/Shanghai",
  status: "planned",
};

beforeEach(() => {
  window.sessionStorage.clear();
  vi.clearAllMocks();
  taskEffect.createTaskFromSource.mockResolvedValue([
    { task: createdTask(), session },
    null,
  ]);
});

describe("AgentTaskLauncher", () => {
  it("shows the Today source summary, accepts an optional instruction and navigates after creation", async () => {
    const user = userEvent.setup();
    const { onClose } = renderLauncher(todaySource);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("准备评审")).toBeVisible();
    expect(within(dialog).getByText("Today · 2026-12-29 · 已计划")).toBeVisible();
    await user.type(
      within(dialog).getByLabelText("指令（可选）"),
      "帮我拆解并安排到明天",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: {
          type: "today_item",
          id: "item-1",
          date: "2026-12-29",
          timezone: "Asia/Shanghai",
        },
        instruction: "帮我拆解并安排到明天",
        clientRequestId: expect.any(String),
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/agent/tasks/task-1",
      );
    });
    expect(onClose).toHaveBeenCalled();

    const handoff = readAgentTaskLaunchHandoff("task-1");
    expect(handoff).toMatchObject({
      taskId: "task-1",
      sessionId: session.id,
      prompt: "处理：准备评审",
      status: "pending",
    });
    expect(handoff?.clientRequestId).toEqual(expect.any(String));
  });

  it("blocks duplicate submission while the first request is still pending", async () => {
    let resolveRequest!: (value: unknown) => void;
    taskEffect.createTaskFromSource.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );
    renderLauncher(todaySource);

    const dialog = screen.getByRole("dialog");
    const form = dialog.querySelector("form")!;
    fireEvent.submit(form);
    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledTimes(1);
    });
    fireEvent.submit(form);
    await act(async () => {
      await Promise.resolve();
    });
    expect(taskEffect.createTaskFromSource).toHaveBeenCalledTimes(1);
    expect(
      within(dialog).getByRole("button", { name: "正在创建…" }),
    ).toBeDisabled();

    await act(async () => {
      resolveRequest([{ task: createdTask(), session }, null]);
    });
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/agent/tasks/task-1",
      );
    });
  });

  it("keeps the instruction and shows an inline error when creation fails", async () => {
    const user = userEvent.setup();
    taskEffect.createTaskFromSource.mockResolvedValueOnce([
      null,
      {
        code: "AGENT_TASK_SOURCE_NOT_FOUND",
        kind: "not_found",
        message: "来源不存在或已被删除",
        retryable: false,
      },
    ]);
    const { onClose } = renderLauncher(todaySource);

    const dialog = screen.getByRole("dialog");
    const instruction = within(dialog).getByLabelText("指令（可选）");
    await user.type(instruction, "重新安排");
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "来源不存在或已被删除",
    );
    expect(instruction).toHaveValue("重新安排");
    expect(screen.getByTestId("location")).toHaveTextContent("/");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("includes the document selection by default and allows cancelling it", async () => {
    const user = userEvent.setup();
    const { onClose } = renderLauncher({
      type: "doc",
      id: "doc-1",
      title: "接口设计",
      selectionText: "**重点**内容",
    });

    const dialog = screen.getByRole("dialog");
    const checkbox = within(dialog).getByLabelText("携带选中内容");
    expect(checkbox).toBeChecked();
    expect(within(dialog).getByLabelText("选中内容预览")).toHaveTextContent(
      "**重点**内容",
    );
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(within(dialog).getByText(/已取消携带选区/)).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: { type: "doc", id: "doc-1" },
        clientRequestId: expect.any(String),
      });
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("sends the selected Markdown text when the selection is kept", async () => {
    const user = userEvent.setup();
    renderLauncher({
      type: "doc",
      id: "doc-1",
      title: "接口设计",
      selectionText: "**重点**内容",
    });

    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "交给 Agent",
      }),
    );
    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: {
          type: "doc",
          id: "doc-1",
          selection: { text: "**重点**内容" },
        },
        clientRequestId: expect.any(String),
      });
    });
  });

  it("sends only the document reference when there is no selection", async () => {
    const user = userEvent.setup();
    renderLauncher({
      type: "doc",
      id: "doc-1",
      title: "接口设计",
    });

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByLabelText("携带选中内容"),
    ).not.toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );
    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledWith({
        source: { type: "doc", id: "doc-1" },
        clientRequestId: expect.any(String),
      });
    });
  });

  it("blocks creation with an inline error when document saving is not ready", async () => {
    const user = userEvent.setup();
    renderLauncher(
      {
        type: "doc",
        id: "doc-1",
        title: "接口设计",
      },
      { prepare: async () => false },
    );

    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "交给 Agent" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "文档尚未保存成功",
    );
    expect(taskEffect.createTaskFromSource).not.toHaveBeenCalled();
  });

  it("supports keyboard submission and keeps the dialog within narrow viewports", async () => {
    const user = userEvent.setup();
    renderLauncher(todaySource);

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("w-[calc(100%-2rem)]");
    expect(dialog.className).toContain("max-h-[calc(100vh-2rem)]");
    expect(dialog.className).toContain("overflow-y-auto");
    const instruction = within(dialog).getByLabelText("指令（可选）");
    expect(instruction.className).toContain("min-w-0");
    await user.type(instruction, "快速提交{Control>}{Enter}{/Control}");

    await waitFor(() => {
      expect(taskEffect.createTaskFromSource).toHaveBeenCalledTimes(1);
    });
  });
});
