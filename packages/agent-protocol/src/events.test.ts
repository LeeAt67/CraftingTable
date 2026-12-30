import { describe, expect, it } from "vitest";
import {
  AgentEventSchema,
  AgentRunSchema,
  AgentStepSchema,
  MessagePartSchema,
  agentEventTypes,
  isKnownAgentEvent,
  parseAgentEvent,
} from "./index";

describe("agent protocol events", () => {
  it("round-trips a text delta event", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-1",
      seq: 1,
      type: "text-delta",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: { text: "hello" },
    });

    expect(parseAgentEvent(event)).toEqual(event);
    expect(isKnownAgentEvent(event)).toBe(true);
  });

  it("rejects a negative sequence", () => {
    const result = AgentEventSchema.safeParse({
      version: 1,
      id: "event-1",
      seq: -1,
      type: "run-start",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {},
    });

    expect(result.success).toBe(false);
  });

  it("rejects malformed data for a known event type", () => {
    const result = AgentEventSchema.safeParse({
      version: 1,
      id: "event-1",
      seq: 1,
      type: "text-delta",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {},
    });

    expect(result.success).toBe(false);
  });

  it("keeps unknown event types parseable without treating them as known", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-2",
      seq: 2,
      type: "future-event",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: { future: true },
    });

    expect(event.type).toBe("future-event");
    expect(event.data).toEqual({ future: true });
    expect(isKnownAgentEvent(event)).toBe(false);
  });

  it("parses a complete plan snapshot event", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-plan",
      seq: 2,
      type: "plan-update",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {
        planId: "plan-1",
        revision: 2,
        explanation: "先确认信息，再整理结果。",
        steps: [
          { id: "step-1", title: "确认信息", status: "completed" },
          { id: "step-2", title: "整理结果", status: "in_progress" },
        ],
      },
    });

    expect(isKnownAgentEvent(event)).toBe(true);
    expect(event.data).toEqual({
      planId: "plan-1",
      revision: 2,
      explanation: "先确认信息，再整理结果。",
      steps: [
        { id: "step-1", title: "确认信息", status: "completed" },
        { id: "step-2", title: "整理结果", status: "in_progress" },
      ],
    });
  });

  it("rejects malformed plan snapshots", () => {
    const base = {
      version: 1,
      id: "event-plan",
      seq: 2,
      type: "plan-update",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
    };

    expect(
      AgentEventSchema.safeParse({
        ...base,
        data: {
          planId: "plan-1",
          revision: 1,
          explanation: "",
          steps: [{ id: "step-1", title: "确认", status: "unknown" }],
        },
      }).success,
    ).toBe(false);
    expect(
      AgentEventSchema.safeParse({
        ...base,
        data: {
          planId: "plan-1",
          revision: 1,
          explanation: "",
          steps: Array.from({ length: 9 }, (_, index) => ({
            id: `step-${index}`,
            title: `步骤 ${index}`,
            status: "pending",
          })),
        },
      }).success,
    ).toBe(false);
  });

  it("parses a durable plan message part", () => {
    const plan = {
      planId: "plan-1",
      revision: 2,
      explanation: "按顺序执行",
      steps: [
        { id: "step-1", title: "确认信息", status: "completed" as const },
        { id: "step-2", title: "整理结果", status: "in_progress" as const },
      ],
    };
    const part = {
      id: "part-plan",
      messageId: "message-assistant",
      runId: "run-1",
      index: 0,
      type: "plan" as const,
      status: "streaming" as const,
      content: { type: "plan" as const, plan },
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:01.000Z",
    };

    expect(MessagePartSchema.parse(part)).toEqual(part);
  });

  it("parses every declared event type", () => {
    const error = {
      code: "RUNTIME_FAILED",
      kind: "runtime",
      message: "failed",
      retryable: false,
    };
    const eventData = {
      "run-start": {},
      "run-finish": { status: "completed" },
      "step-start": { kind: "model", index: 0 },
      "step-finish": { kind: "model" },
      "step-error": { error },
      "text-start": {},
      "text-delta": { text: "hello" },
      "text-end": {},
      "reasoning-start": {},
      "reasoning-delta": { text: "thinking" },
      "reasoning-end": {},
      "skill-load-start": { skillName: "today" },
      "skill-loaded": {
        activationId: "activation-1",
        skillName: "today",
        skillVersion: "1.0.0",
        allowedTools: ["today_search"],
      },
      "skill-load-error": { skillName: "today", error },
      "plan-update": {
        planId: "plan-1",
        revision: 1,
        explanation: "",
        steps: [{ id: "step-1", title: "确认", status: "pending" }],
      },
      "task-update": {
        id: "task-1",
        title: "准备评审",
        goal: "整理评审材料",
        status: "in_progress",
        source: { type: "manual" },
        planRevision: 1,
        progressSummary: "已确认范围",
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:01.000Z",
      },
      "action-update": {
        id: "action-1",
        sessionId: "session-1",
        kind: "today.update_item",
        targetType: "today_item",
        targetId: "item-1",
        input: {
          actionKind: "today.update_item",
          targetId: "item-1",
          reason: "更新标题",
          title: "新标题",
        },
        preview: {
          title: "更新事项：旧标题",
          targetLabel: "旧标题",
          changes: [
            {
              field: "title",
              label: "标题",
              before: "旧标题",
              after: "新标题",
            },
          ],
          impact: "批准后会更新标题。",
        },
        riskLevel: "medium",
        status: "pending",
        idempotencyKey: "run-1:call-1",
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:01.000Z",
      },
      "tool-start": {
        invocationId: "invocation-1",
        providerCallId: "call-1",
        toolName: "today_search",
        toolVersion: "1.0.0",
        arguments: { query: "评审" },
      },
      "tool-result": {
        invocationId: "invocation-1",
        result: { events: [] },
        truncated: false,
        encodedBytes: 13,
      },
      "tool-error": {
        invocationId: "invocation-1",
        error,
        truncated: false,
        encodedBytes: 7,
      },
      usage: { inputTokens: 10, outputTokens: 5 },
      error: { error },
    } as const;

    expect(Object.keys(eventData).sort()).toEqual([...agentEventTypes].sort());

    for (const type of agentEventTypes) {
      const event = AgentEventSchema.parse({
        version: 1,
        id: `event-${type}`,
        seq: 1,
        type,
        sessionId: "session-1",
        runId: "run-1",
        timestamp: "2026-12-04T00:00:00.000Z",
        data: eventData[type],
      });

      expect(isKnownAgentEvent(event)).toBe(true);
    }
  });

  it("parses action-update snapshots and keeps unknown fields compatible", () => {
    const event = AgentEventSchema.parse({
      version: 1,
      id: "event-action",
      seq: 3,
      type: "action-update",
      sessionId: "session-1",
      runId: "run-1",
      timestamp: "2026-12-04T00:00:00.000Z",
      data: {
        id: "action-1",
        sessionId: "session-1",
        kind: "docs.append_content",
        targetType: "doc_node",
        targetId: "doc-1",
        input: {
          actionKind: "docs.append_content",
          targetId: "doc-1",
          reason: "补充结论",
          content: "结论",
        },
        preview: {
          title: "追加到文档：周报",
          targetLabel: "周报",
          diff: [{ kind: "added", text: "结论" }],
          futurePreviewField: "kept",
        },
        riskLevel: "medium",
        status: "executed",
        idempotencyKey: "run-1:call-2",
        result: {
          targetType: "doc_node",
          targetId: "doc-1",
          version: "2026-12-04T00:00:02.000Z",
          summary: "已追加到文档：周报",
        },
        undo: {
          undoable: true,
          targetType: "doc_node",
          targetId: "doc-1",
          version: "2026-12-04T00:00:02.000Z",
        },
        futureField: "kept",
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:02.000Z",
      },
    });

    expect(isKnownAgentEvent(event)).toBe(true);
    expect((event.data as Record<string, unknown>).futureField).toBe("kept");
    expect(
      (
        (event.data as Record<string, unknown>).preview as Record<
          string,
          unknown
        >
      ).futurePreviewField,
    ).toBe("kept");
  });

  it("validates durable run and step records", () => {
    const run = {
      id: "run-1",
      sessionId: "session-1",
      userMessageId: "message-user-1",
      assistantMessageId: "message-assistant-1",
      status: "running",
      lastSequence: 3,
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:01.000Z",
    };
    const step = {
      id: "step-1",
      runId: "run-1",
      kind: "model",
      index: 0,
      status: "completed",
      createdAt: "2026-12-04T00:00:00.000Z",
      finishedAt: "2026-12-04T00:00:01.000Z",
    };

    expect(AgentRunSchema.parse(run)).toEqual(run);
    expect(AgentStepSchema.parse(step)).toEqual(step);
  });
});
