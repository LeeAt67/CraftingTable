import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { useAgent } from "./useAgent";

const runEvents: AgentEvent[] = [
  {
    version: 1,
    id: "event-1",
    seq: 1,
    type: "run-start",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: { assistantMessageId: "assistant-1" },
  },
  {
    version: 1,
    id: "event-2",
    seq: 2,
    type: "text-start",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: {},
  },
  {
    version: 1,
    id: "event-3",
    seq: 3,
    type: "text-delta",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: { text: "hello" },
  },
  {
    version: 1,
    id: "event-4",
    seq: 4,
    type: "text-end",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: {},
  },
  {
    version: 1,
    id: "event-5",
    seq: 5,
    type: "run-finish",
    sessionId: "session-1",
    runId: "run-1",
    timestamp: "2026-12-04T00:00:00.000Z",
    data: { status: "completed", finishReason: "stop" },
  },
];

describe("useAgent", () => {
  it("renders streamed events after a StrictMode effect replay", async () => {
    const transport = {
      send: vi.fn(async ({ onEvent }: { onEvent: (event: AgentEvent) => void }) => {
        for (const event of runEvents) {
          onEvent(event);
        }
        return {};
      }),
      reconnect: vi.fn(),
      cancel: vi.fn(),
    };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    );
    const { result } = renderHook(
      () =>
        useAgent({
          apiBase: "/api/agent",
          sessionId: "session-1",
          transport,
        }),
      { wrapper },
    );

    await act(async () => {
      await result.current.sendMessage({ text: "hello" });
    });

    await waitFor(() => {
      expect(result.current.messages).toContainEqual(
        expect.objectContaining({
          id: "assistant-1",
          parts: [
            expect.objectContaining({
              type: "text",
              text: "hello",
              state: "done",
            }),
          ],
        }),
      );
    });
  });

  it("forwards streamed events, including task-update, to onEvent", async () => {
    const taskUpdate: AgentEvent = {
      version: 1,
      id: "event-task-update",
      seq: 6,
      type: "task-update",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {
        id: "task-1",
        title: "准备评审",
        goal: "整理材料",
        status: "in_progress",
        source: { type: "manual" },
        planRevision: 1,
        progressSummary: "进行中",
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:01.000Z",
      },
    };
    const transport = {
      send: vi.fn(async ({ onEvent }: { onEvent: (event: AgentEvent) => void }) => {
        for (const event of [...runEvents, taskUpdate]) {
          onEvent(event);
        }
        return {};
      }),
      reconnect: vi.fn(),
      cancel: vi.fn(),
    };
    const onEvent = vi.fn();
    const { result } = renderHook(() =>
      useAgent({
        apiBase: "/api/agent",
        sessionId: "session-1",
        transport,
        onEvent,
      }),
    );

    await act(async () => {
      await result.current.sendMessage({ text: "hello" });
    });

    expect(onEvent).toHaveBeenCalledTimes(6);
    expect(onEvent).toHaveBeenCalledWith(runEvents[0]);
    expect(onEvent).toHaveBeenCalledWith(taskUpdate);
  });
});
