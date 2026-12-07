import { act, render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { AgentMessageList } from "@/components/agent/agentMessageList";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type { AgentMessagePart } from "@/models/agentContracts";

const renderCounts = vi.hoisted(() => new Map<string, number>());

vi.mock("@/components/agent/agentMarkdown", () => ({
  AgentMarkdown: ({ text }: { text: string }) => {
    renderCounts.set(text, (renderCounts.get(text) ?? 0) + 1);
    return <span>{text}</span>;
  },
}));

beforeEach(() => {
  resetAgentStore();
  renderCounts.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

it("does not rerender completed markdown when a live part changes", () => {
  const completedPart: AgentMessagePart = {
    id: "completed-part",
    messageId: "completed-message",
    runId: "completed-run",
    index: 0,
    type: "text",
    status: "complete",
    content: { type: "text", text: "## 历史完成" },
    createdAt: "2026-11-05T00:00:00Z",
    updatedAt: "2026-11-05T00:00:00Z",
  };
  const livePart: AgentMessagePart = {
    id: "live-part",
    messageId: "live-message",
    runId: "live-run",
    index: 0,
    type: "text",
    status: "streaming",
    content: { type: "text", text: "当前第一段" },
    createdAt: "2026-11-05T00:00:01Z",
    updatedAt: "2026-11-05T00:00:01Z",
  };

  useAgentStore.getState().setSessionMessages(
    "session-1",
    [
      {
        id: "completed-message",
        sessionId: "session-1",
        seq: 1,
        role: "assistant",
        status: "complete",
        activeRunId: "completed-run",
        createdAt: "2026-11-05T00:00:00Z",
        updatedAt: "2026-11-05T00:00:00Z",
      },
      {
        id: "live-message",
        sessionId: "session-1",
        seq: 2,
        role: "assistant",
        status: "streaming",
        activeRunId: "live-run",
        createdAt: "2026-11-05T00:00:01Z",
        updatedAt: "2026-11-05T00:00:01Z",
      },
    ],
    [completedPart, livePart],
  );

  render(<AgentMessageList sessionId="session-1" />);

  act(() => {
    useAgentStore.getState().upsertMessagePart("live-message", {
      ...livePart,
      updatedAt: "2026-11-05T00:00:02Z",
    });
  });

  expect(renderCounts.get("## 历史完成")).toBe(1);
  expect(renderCounts.get("当前第一段")).toBe(2);
});
