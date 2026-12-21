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
import { AgentMessageList } from "@/components/agent/agentMessageList";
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
  let snapshot = { messages, status };
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((listener) => listener());
  const publish = (
    nextMessages: CraftingTableUIMessage[],
    nextStatus: string,
  ) => {
    messages = nextMessages;
    status = nextStatus;
    snapshot = { messages, status };
    emit();
  };
  return {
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
    reset: () => {
      publish([], "ready");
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
    useAgent: vi.fn(() => {
      const snapshot = React.useSyncExternalStore(
        sdk.subscribe,
        sdk.getSnapshot,
        sdk.getSnapshot,
      );
      return {
        messages: snapshot.messages,
        status: snapshot.status,
        error: undefined,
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
