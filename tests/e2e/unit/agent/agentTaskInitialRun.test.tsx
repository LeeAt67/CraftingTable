import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentTaskInitialRunPanel } from "@/components/agent/agentTaskInitialRun";
import {
  readAgentTaskLaunchHandoff,
  saveAgentTaskLaunchHandoff,
  type AgentTaskLaunchHandoff,
} from "@/controllers/agentTaskLaunchHandoff";

const handoff: AgentTaskLaunchHandoff = {
  taskId: "task-1",
  sessionId: "session-1",
  prompt: "帮我拆解并安排到明天",
  clientRequestId: "initial-request-1",
  status: "pending",
  createdAt: "2026-12-30T00:00:00.000Z",
};

function renderPanel(
  value: AgentTaskLaunchHandoff = handoff,
  overrides: {
    send?: ReturnType<typeof vi.fn>;
    onSettled?: () => void | Promise<void>;
  } = {},
) {
  const send = overrides.send ?? vi.fn(async () => undefined);
  const onSettled = overrides.onSettled ?? vi.fn(async () => undefined);
  render(
    <MemoryRouter>
      <AgentTaskInitialRunPanel
        handoff={value}
        send={send}
        onSettled={onSettled}
      />
    </MemoryRouter>,
  );
  return { send, onSettled };
}

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("AgentTaskInitialRunPanel", () => {
  it("sends the pending first prompt with its stable request id and clears the handoff", async () => {
    saveAgentTaskLaunchHandoff(handoff);
    const { send, onSettled } = renderPanel();

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith({
        sessionId: "session-1",
        prompt: "帮我拆解并安排到明天",
        clientRequestId: "initial-request-1",
      });
    });
    expect(await screen.findByText(/首轮指令已发送/)).toBeVisible();
    await waitFor(() => {
      expect(onSettled).toHaveBeenCalledTimes(1);
    });
    expect(readAgentTaskLaunchHandoff("task-1")).toBeNull();
  });

  it("keeps the task and retries the same first prompt after a failure", async () => {
    const user = userEvent.setup();
    saveAgentTaskLaunchHandoff(handoff);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error("模型服务建设失败"))
      .mockResolvedValueOnce(undefined);
    const onSettled = vi.fn(async () => undefined);
    renderPanel(handoff, { send, onSettled });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("任务和来源已保存，可以重新发送");
    expect(onSettled).not.toHaveBeenCalled();
    expect(readAgentTaskLaunchHandoff("task-1")?.status).toBe("failed");

    await user.click(screen.getByRole("button", { name: "重新发送" }));

    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    expect(send.mock.calls[0][0]).toEqual({
      sessionId: "session-1",
      prompt: "帮我拆解并安排到明天",
      clientRequestId: "initial-request-1",
    });
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
    await waitFor(() => {
      expect(onSettled).toHaveBeenCalledTimes(1);
    });
    expect(readAgentTaskLaunchHandoff("task-1")).toBeNull();
  });

  it("does not auto-send a handoff that was previously marked failed", async () => {
    const user = userEvent.setup();
    const failed = { ...handoff, status: "failed" as const };
    saveAgentTaskLaunchHandoff(failed);
    const { send } = renderPanel(failed);

    expect(screen.getByRole("alert")).toHaveTextContent("首轮指令发送失败");
    expect(send).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "重新发送" }));
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
});
