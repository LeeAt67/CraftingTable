import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
} from "react-router-dom";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import {
  resetAgentTaskStore,
  useAgentTaskStore,
} from "@/controllers/stores/agentTaskStore";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  AgentRunProvider,
  useAgentRunActions,
} from "@/controllers/AgentRunProvider";
import AgentPage from "@/pages/agent";
import { routes } from "@/router";
import type { CraftingTableUIMessage } from "@craftingtable/agent-react";

const effect = vi.hoisted(() => ({
  loadSessions: vi.fn(async () => [[], null] as const),
  loadSession: vi.fn(),
  createSession: vi.fn(),
  sendMessage: vi.fn(),
  retryLastMessage: vi.fn(),
  answerQuestion: vi.fn(),
  submitGenerativeUi: vi.fn(),
  cancelRun: vi.fn(async () => [{ runId: "run-1", status: "cancelled" }, null] as const),
}));

vi.mock("@/components/agent/agentMessageList", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/agent/agentMessageList")
    >();
  return {
    ...actual,
    AgentMessageList: vi.fn(actual.AgentMessageList),
  };
});

const sdk = vi.hoisted(() => {
  let messages: CraftingTableUIMessage[] = [];
  let status = "ready";
  let error: Error | null = null;
  let snapshot: {
    messages: CraftingTableUIMessage[];
    status: string;
    error: Error | null;
  } = { messages, status, error };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const publish = (
    nextMessages: CraftingTableUIMessage[],
    nextStatus: string,
    nextError: Error | null = error,
  ) => {
    messages = nextMessages;
    status = nextStatus;
    error = nextError;
    snapshot = { messages, status, error };
    emit();
  };
  return {
    onEvent: null as ((event: unknown) => void) | null,
    getMessages: () => messages,
    getStatus: () => status,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setMessages: (next: CraftingTableUIMessage[]) => {
      publish(next, status);
    },
    setStatus: (next: string) => {
      publish(messages, next);
    },
    setError: (next: Error | null) => {
      publish(messages, status, next);
    },
    reset: () => {
      publish([], "ready", null);
    },
    sendMessage: vi.fn(async ({ text }: { text: string }) => {
      const nextMessages: CraftingTableUIMessage[] = [
        ...messages,
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text }],
        },
        {
          id: "assistant-1",
          role: "assistant",
          metadata: { runId: "run-1" },
          parts: [{ type: "text", text: "收到", state: "streaming" }],
        },
      ];
      publish(nextMessages, "streaming");
    }),
    stop: vi.fn(),
    regenerate: vi.fn(),
    resumeStream: vi.fn(async () => undefined),
  };
});

vi.mock("@craftingtable/agent-react", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@craftingtable/agent-react")>();
  const React = await import("react");
  return {
    ...actual,
    useAgent: vi.fn((options?: { onEvent?: (event: unknown) => void }) => {
      sdk.onEvent = options?.onEvent ?? null;
      const snapshot = React.useSyncExternalStore(
        sdk.subscribe,
        sdk.getSnapshot,
        sdk.getSnapshot,
      );
      return {
        messages: snapshot.messages,
        status: snapshot.status,
        error: snapshot.error,
        sendMessage: sdk.sendMessage,
        stop: sdk.stop,
        regenerate: sdk.regenerate,
        resumeStream: sdk.resumeStream,
      };
    }),
  };
});

vi.mock("@/controllers/effects/useAgentEffect", () => ({
  useAgentEffect: () => effect,
}));

vi.mock("@/pages/today", () => ({
  default: () => <div>今日页面</div>,
}));

vi.mock("@/pages/docs", () => ({
  default: () => <div>文档页面</div>,
}));

function emptySessionDetail() {
  return {
    session: {
      id: "session-1",
      title: "新会话",
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    },
    messages: [],
    messageParts: [],
    activeRun: null,
    nextMessageCursor: null,
  } as const;
}

async function renderAgentPage() {
  render(
    <MemoryRouter initialEntries={["/agent/session-1"]}>
      <Routes>
        <Route path="/agent/:sessionId" element={<AgentPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("textbox", { name: "发送给 Agent" });
}

describe("Agent SDK page", () => {
  beforeEach(() => {
    resetAgentStore();
    resetAgentTaskStore();
    sdk.reset();
    vi.clearAllMocks();
    useAgentStore.getState().setActiveSession("session-1");
    effect.loadSession.mockResolvedValue([emptySessionDetail(), null]);
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("projects one streamed user message and one tool card", async () => {
    await renderAgentPage();

    fireEvent.change(screen.getByRole("textbox", { name: "发送给 Agent" }), {
      target: { value: "整理今天的重点" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => {
      expect(sdk.sendMessage).toHaveBeenCalledTimes(1);
      expect(screen.getAllByText("整理今天的重点")).toHaveLength(1);
    });

    act(() => {
      sdk.setMessages([
        ...sdk.getMessages(),
        {
          id: "assistant-tools",
          role: "assistant",
          metadata: { runId: "run-tools" },
          parts: [
            {
              type: "tool-today_search",
              toolCallId: "call-1",
              state: "input-available",
              input: { query: "今天" },
            },
            {
              type: "tool-today_search",
              toolCallId: "call-1",
              state: "output-available",
              input: { query: "今天" },
              output: {
                content: [{ type: "text", text: "找到 2 项任务" }],
                isError: false,
                truncated: false,
                encodedBytes: 20,
              },
            },
          ],
        },
      ]);
    });

    const summary = await screen.findByRole("button", {
      name: /查找任务与日程.*1 个工具调用/,
    });
    expect(summary).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /today_search/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(summary);

    expect(
      screen.getAllByRole("button", { name: /today_search/ }),
    ).toHaveLength(1);
  });

  it("stops the SDK stream and explicitly cancels the gateway run", async () => {
    await renderAgentPage();
    act(() => {
      sdk.setMessages([
        {
          id: "assistant-1",
          role: "assistant",
          metadata: { runId: "run-1" },
          parts: [{ type: "text", text: "正在生成", state: "streaming" }],
        },
      ]);
      sdk.setStatus("streaming");
    });

    fireEvent.click(await screen.findByRole("button", { name: "停止" }));

    expect(sdk.stop).toHaveBeenCalledTimes(1);
    expect(effect.cancelRun).toHaveBeenCalledTimes(1);
  });

  it("treats a submitted request as streaming before run metadata arrives", async () => {
    useAgentStore.getState().setSendPhase("submitting");

    await renderAgentPage();

    expect(screen.getByRole("button", { name: "停止" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "发送" }),
    ).not.toBeInTheDocument();
  });

  it("wires question answers through the run provider to the message list", async () => {
    useAgentStore.getState().setSessionMessages("session-1", [
      {
        id: "user-1",
        sessionId: "session-1",
        seq: 1,
        role: "user",
        status: "complete",
        createdAt: "2026-11-05T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:00.000Z",
      },
    ]);

    await renderAgentPage();

    const onAnswerQuestion = await waitFor(() => {
      const handler =
        vi.mocked(AgentMessageList).mock.calls.at(-1)?.[0].onAnswerQuestion;
      expect(handler).toEqual(expect.any(Function));
      return handler;
    });
    const input = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      action: "answer" as const,
      answer: { selectedOptionIds: ["now"] },
    };

    act(() => onAnswerQuestion?.(input));

    expect(effect.answerQuestion).toHaveBeenCalledWith(input);
  });

  it("wires generative ui submissions and card actions through the run provider", async () => {
    useAgentStore.getState().setSendPhase("idle");
    useAgentStore.getState().setLiveRun(null);
    useAgentStore.getState().setSessionMessages("session-1", [
      {
        id: "user-1",
        sessionId: "session-1",
        seq: 1,
        role: "user",
        status: "complete",
        createdAt: "2026-11-05T00:00:00.000Z",
        updatedAt: "2026-11-05T00:00:00.000Z",
      },
    ]);

    await renderAgentPage();

    const lastProps = await waitFor(() => {
      const props = vi.mocked(AgentMessageList).mock.calls.at(-1)?.[0];
      expect(props?.onSubmitGenerativeUi).toEqual(expect.any(Function));
      expect(props?.onSendPrompt).toEqual(expect.any(Function));
      return props;
    });
    const input = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      action: "submit" as const,
      values: { topic: "周报" },
    };

    act(() => lastProps?.onSubmitGenerativeUi?.(input));
    expect(effect.submitGenerativeUi).toHaveBeenCalledWith(input);

    act(() => lastProps?.onSendPrompt?.("进一步规划"));
    expect(sdk.sendMessage).toHaveBeenCalledWith({ text: "进一步规划" });
  });

  it("applies action-update events into the loaded task detail", async () => {
    const task = {
      id: "task-1",
      title: "准备评审",
      goal: "整理材料",
      status: "waiting_for_approval" as const,
      source: { type: "manual" as const },
      planRevision: 0,
      progressSummary: "",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    };
    const pendingAction = {
      id: "action-1",
      taskId: "task-1",
      sessionId: "session-1",
      kind: "today.complete_item" as const,
      input: { actionKind: "today.complete_item", reason: "完成它" },
      preview: { title: "完成事项：准备评审" },
      riskLevel: "medium" as const,
      status: "pending" as const,
      idempotencyKey: "run-1:call-1",
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:01.000Z",
    };
    useAgentTaskStore.setState({
      tasks: [task],
      detailsById: {
        "task-1": {
          task,
          sessions: [],
          events: [],
          actions: [pendingAction],
        },
      },
    });
    await renderAgentPage();

    act(() => {
      sdk.onEvent?.({
        version: 1,
        id: "event-action",
        sessionId: "session-1",
        runId: "run-1",
        timestamp: "2026-12-30T00:00:02.000Z",
        type: "action-update",
        data: {
          ...pendingAction,
          status: "executed",
          updatedAt: "2026-12-30T00:00:02.000Z",
        },
      });
    });

    expect(
      useAgentTaskStore.getState().detailsById["task-1"].actions[0].status,
    ).toBe("executed");
  });

  it("does not send a prompt action while a run is active", async () => {
    useAgentStore.getState().setSendPhase("streaming");
    useAgentStore.getState().setLiveRun({
      sessionId: "session-1",
      runId: "run-1",
    });

    function PromptActionProbe() {
      const actions = useAgentRunActions();
      return (
        <button
          type="button"
          onClick={() => actions.sendPromptAction("进一步规划")}
        >
          发送卡片动作
        </button>
      );
    }

    render(
      <AgentRunProvider sessionId="session-1">
        <PromptActionProbe />
      </AgentRunProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送卡片动作" }));

    expect(sdk.sendMessage).not.toHaveBeenCalled();
    expect(useAgentStore.getState().sendPhase).toBe("streaming");
  });

  it("sends a prompt action only when idle without a live run", async () => {
    useAgentStore.getState().setSendPhase("idle");
    useAgentStore.getState().setLiveRun(null);

    function PromptActionProbe() {
      const actions = useAgentRunActions();
      return (
        <button
          type="button"
          onClick={() => actions.sendPromptAction("进一步规划")}
        >
          发送卡片动作
        </button>
      );
    }

    render(
      <AgentRunProvider sessionId="session-1">
        <PromptActionProbe />
      </AgentRunProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "发送卡片动作" }));

    expect(sdk.sendMessage).toHaveBeenCalledWith({ text: "进一步规划" });
  });

  it("clears the blocking run when the SDK stream fails", async () => {
    await renderAgentPage();
    act(() => {
      sdk.setMessages([
        {
          id: "assistant-1",
          role: "assistant",
          metadata: { runId: "run-1" },
          parts: [{ type: "text", text: "正在生成", state: "streaming" }],
        },
      ]);
      sdk.setStatus("streaming");
    });
    await waitFor(() => {
      expect(useAgentStore.getState().liveRun).toEqual({
        sessionId: "session-1",
        runId: "run-1",
      });
    });

    act(() => {
      sdk.setStatus("error");
    });

    await waitFor(() => {
      expect(useAgentStore.getState().liveRun).toBeNull();
    });
  });

  it("does not duplicate a persisted run error in the global banner", async () => {
    await renderAgentPage();

    act(() => {
      sdk.setMessages([
        {
          id: "assistant-1",
          role: "assistant",
          metadata: {
            runId: "run-1",
            agentStatus: "failed",
            error: {
              code: "RUNTIME_MAX_STEPS",
              kind: "server",
              message: "Run exceeded maxSteps=4",
              retryable: false,
            },
          },
          parts: [{ type: "text", text: "处理中", state: "done" }],
        },
      ]);
      sdk.setStatus("error");
      sdk.setError(new Error("Run exceeded maxSteps=4"));
    });

    await waitFor(() => {
      expect(useAgentStore.getState().sendPhase).toBe("error");
      expect(useAgentStore.getState().error).toBeNull();
    });
  });

  it("does not render the previous session while the routed session loads", async () => {
    useAgentStore.getState().setActiveSession("session-2");
    useAgentStore.getState().setSessionMessages(
      "session-2",
      [
        {
          id: "assistant-2",
          sessionId: "session-2",
          seq: 1,
          role: "assistant",
          status: "complete",
          activeRunId: "run-2",
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:01.000Z",
        },
      ],
      [
        {
          id: "text-2",
          messageId: "assistant-2",
          runId: "run-2",
          index: 0,
          type: "text",
          status: "complete",
          content: { type: "text", text: "上一个会话消息" },
          createdAt: "2026-12-17T00:00:00.000Z",
          updatedAt: "2026-12-17T00:00:01.000Z",
        },
      ],
    );
    effect.loadSession.mockImplementation(
      () => new Promise(() => undefined),
    );

    await renderAgentPage();

    expect(screen.queryByText("上一个会话消息")).not.toBeInTheDocument();
  });

  it("does not mount the agent run outside the agent route", async () => {
    const router = createMemoryRouter(routes, {
      initialEntries: ["/"],
    });

    render(<RouterProvider router={router} />);

    expect(await screen.findByText("今日页面")).toBeVisible();
    expect(
      vi.mocked(
        (await import("@craftingtable/agent-react")).useAgent,
      ),
    ).not.toHaveBeenCalled();
  });
});
