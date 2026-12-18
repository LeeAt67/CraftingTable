import { renderHook, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAgentEffect,
  useAgentEffect,
} from "@/controllers/effects/useAgentEffect";
import {
  resetAgentStore,
  useAgentStore,
} from "@/controllers/stores/agentStore";
import type {
  AgentError,
  AgentSessionDetail,
} from "@/models/agentContracts";
import type { AgentSessionClient } from "@/models/agentModel";
import { createFakeAgentModel } from "@/models/fakeAgentModel";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

function sessionDetail(
  sessionId = "session-1",
  overrides: Partial<AgentSessionDetail> = {},
): AgentSessionDetail {
  return {
    session: {
      id: sessionId,
      title: "会话",
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    },
    messages: [],
    messageParts: [],
    toolInvocations: [],
    activeRun: null,
    nextMessageCursor: null,
    ...overrides,
  };
}

describe("AgentEffect", () => {
  beforeEach(() => {
    resetAgentStore();
    vi.clearAllMocks();
  });

  it("only exposes session management and cancellation", () => {
    const effect = createAgentEffect(createFakeAgentModel());

    expect(effect).not.toHaveProperty("sendMessage");
    expect(effect).not.toHaveProperty("retryLastMessage");
    expect(effect).toHaveProperty("loadSessions");
    expect(effect).toHaveProperty("loadSession");
    expect(effect).toHaveProperty("createSession");
    expect(effect).toHaveProperty("cancelRun");
  });

  it("keeps session errors inline without emitting a duplicate toast", async () => {
    const failure = {
      code: "NETWORK_ERROR",
      kind: "network",
      message: "加载会话失败",
      retryable: true,
    } satisfies AgentError;
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      listSessions: async () => [null, failure],
    };
    const effect = createAgentEffect(model);

    const [sessions, error] = await effect.loadSessions();

    expect(sessions).toBeNull();
    expect(error).toEqual(failure);
    expect(useAgentStore.getState().error).toEqual(failure);
    expect(useAgentStore.getState().sendPhase).toBe("error");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("creates a session and updates the list projection", async () => {
    const effect = createAgentEffect(createFakeAgentModel(), {
      success: () => undefined,
    });

    const [created, error] = await effect.createSession();

    expect(error).toBeNull();
    expect(useAgentStore.getState().activeSessionId).toBe(created!.session.id);
    expect(useAgentStore.getState().sessions).toEqual([created!.session]);
  });

  it("projects session history and a running activity Run", async () => {
    const detail = sessionDetail("session-running", {
      messages: [
        {
          id: "assistant-1",
          sessionId: "session-running",
          seq: 2,
          role: "assistant",
          status: "streaming",
          activeRunId: "run-1",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
      activeRun: {
        runId: "run-1",
        assistantMessageId: "assistant-1",
        status: "running",
        lastSequence: 4,
      },
    });
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      getSession: async () => [detail, null],
    };
    const effect = createAgentEffect(model);

    await effect.loadSession("session-running");

    expect(
      useAgentStore.getState().messagesBySessionId["session-running"],
    ).toEqual(detail.messages);
    expect(useAgentStore.getState().liveRun).toEqual({
      sessionId: "session-running",
      runId: "run-1",
    });
    expect(useAgentStore.getState().sendPhase).toBe("streaming");
  });

  it("force-refreshes a final session after a local run is stopping", async () => {
    const detail = sessionDetail("session-stopped", {
      messages: [
        {
          id: "assistant-stopped",
          sessionId: "session-stopped",
          seq: 2,
          role: "assistant",
          status: "cancelled",
          createdAt: "2026-11-05T00:00:00.000Z",
          updatedAt: "2026-11-05T00:00:01.000Z",
        },
      ],
    });
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      getSession: async () => [detail, null],
    };
    const effect = createAgentEffect(model);
    useAgentStore.getState().setActiveSession("session-stopped");
    useAgentStore.getState().setSendPhase("submitting");

    await effect.loadSession("session-stopped", { force: true });

    expect(
      useAgentStore.getState().messagesBySessionId["session-stopped"],
    ).toEqual(detail.messages);
    expect(useAgentStore.getState().sendPhase).toBe("idle");
  });

  it("does not let a stale response replace the latest session", async () => {
    const base = createFakeAgentModel();
    const [sessionA] = await base.createSession({ clientRequestId: "a" });
    const [sessionB] = await base.createSession({ clientRequestId: "b" });
    const pending = new Map<
      string,
      (result: Awaited<ReturnType<AgentSessionClient["getSession"]>>) => void
    >();
    const model: AgentSessionClient = {
      ...base,
      getSession: (sessionId) =>
        new Promise((resolve) => {
          pending.set(sessionId, resolve);
        }),
    };
    const effect = createAgentEffect(model);

    const loadingA = effect.loadSession(sessionA!.session.id);
    const loadingB = effect.loadSession(sessionB!.session.id);
    pending.get(sessionB!.session.id)?.([
      sessionDetail(sessionB!.session.id, { session: sessionB!.session }),
      null,
    ]);
    await loadingB;
    pending.get(sessionA!.session.id)?.([
      sessionDetail(sessionA!.session.id, { session: sessionA!.session }),
      null,
    ]);
    await loadingA;

    expect(useAgentStore.getState().activeSessionId).toBe(
      sessionB!.session.id,
    );
  });

  it("keeps the live Run when cancellation fails", async () => {
    useAgentStore.getState().setLiveRun({
      sessionId: "session-1",
      runId: "run-1",
    });
    const failure = {
      code: "NETWORK_ERROR",
      kind: "network",
      message: "停止请求失败",
      retryable: true,
    } satisfies AgentError;
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      cancelRun: async () => [null, failure],
    };
    const effect = createAgentEffect(model);

    const [, error] = await effect.cancelRun("session-1");

    expect(error).toEqual(failure);
    expect(useAgentStore.getState().liveRun).toEqual({
      sessionId: "session-1",
      runId: "run-1",
    });
    expect(useAgentStore.getState().error).toEqual(failure);
  });

  it("submits and records an accepted answer", async () => {
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      answerQuestion: vi.fn(),
    };
    vi.mocked(model.answerQuestion).mockResolvedValue([
      { invocationId: "tool-1", status: "accepted" },
      null,
    ]);
    const effect = createAgentEffect(model);

    await effect.answerQuestion({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      action: "answer",
      answer: { selectedOptionIds: ["now"] },
    });

    expect(model.answerQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        invocationId: "tool-1",
        clientRequestId: expect.any(String),
      }),
    );
    expect(
      useAgentStore.getState().questionSubmissionsByInvocationId["tool-1"],
    ).toMatchObject({ phase: "accepted" });
  });

  it("keeps the same request id when retrying after a network error", async () => {
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      answerQuestion: vi.fn(),
    };
    vi.mocked(model.answerQuestion)
      .mockResolvedValueOnce([
        null,
        {
          code: "NETWORK_ERROR",
          kind: "network",
          message: "offline",
          retryable: true,
        },
      ])
      .mockResolvedValueOnce([
        { invocationId: "tool-1", status: "accepted" },
        null,
      ]);
    const effect = createAgentEffect(model);
    const input = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-1",
      action: "answer" as const,
      answer: { selectedOptionIds: ["now"] },
    };

    await effect.answerQuestion(input);
    await effect.answerQuestion(input);

    const calls = vi.mocked(model.answerQuestion).mock.calls;
    expect(calls[0]?.[0].clientRequestId).toBe(
      calls[1]?.[0].clientRequestId,
    );
  });

  it("records submitting, accepted, and error phases for generative ui", async () => {
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      submitGenerativeUi: vi.fn(),
    };
    vi.mocked(model.submitGenerativeUi).mockResolvedValue([
      { invocationId: "tool-ui-1", status: "accepted" },
      null,
    ]);
    const effect = createAgentEffect(model);

    await effect.submitGenerativeUi({
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      action: "submit",
      values: { topic: "周报" },
    });

    expect(model.submitGenerativeUi).toHaveBeenCalledWith(
      expect.objectContaining({
        invocationId: "tool-ui-1",
        clientRequestId: expect.any(String),
      }),
    );
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toMatchObject({ phase: "accepted" });
  });

  it("treats AGENT_UI_ALREADY_SUBMITTED as accepted and keeps one request id", async () => {
    const conflict = {
      code: "AGENT_UI_ALREADY_SUBMITTED",
      kind: "conflict",
      message: "表单已经提交",
      retryable: false,
    } satisfies AgentError;
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      submitGenerativeUi: vi.fn(async () => [null, conflict] as const),
    };
    const effect = createAgentEffect(model);
    const input = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      action: "submit" as const,
      values: { topic: "周报" },
    };

    await effect.submitGenerativeUi(input);
    await effect.submitGenerativeUi(input);

    const calls = vi.mocked(model.submitGenerativeUi).mock.calls;
    expect(calls[0]?.[0].clientRequestId).toBe(
      calls[1]?.[0].clientRequestId,
    );
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toMatchObject({
      phase: "accepted",
      error: { code: "AGENT_UI_ALREADY_SUBMITTED" },
    });
  });

  it("reuses one client request id after a generative ui network failure", async () => {
    const model: AgentSessionClient = {
      ...createFakeAgentModel(),
      submitGenerativeUi: vi.fn(),
    };
    vi.mocked(model.submitGenerativeUi)
      .mockResolvedValueOnce([
        null,
        {
          code: "NETWORK_ERROR",
          kind: "network",
          message: "offline",
          retryable: true,
        },
      ])
      .mockResolvedValueOnce([
        { invocationId: "tool-ui-1", status: "accepted" },
        null,
      ]);
    const effect = createAgentEffect(model);
    const input = {
      sessionId: "session-1",
      runId: "run-1",
      invocationId: "tool-ui-1",
      action: "submit" as const,
      values: { topic: "周报" },
    };

    await effect.submitGenerativeUi(input);
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toMatchObject({ phase: "error" });

    await effect.submitGenerativeUi(input);
    const calls = vi.mocked(model.submitGenerativeUi).mock.calls;
    expect(calls[0]?.[0].clientRequestId).toBe(
      calls[1]?.[0].clientRequestId,
    );
    expect(
      useAgentStore.getState().uiSubmissionsByInvocationId["tool-ui-1"],
    ).toMatchObject({ phase: "accepted" });
  });

  it("reuses one session effect for components using the same model", async () => {
    const model = createFakeAgentModel();
    const listSessions = vi.spyOn(model, "listSessions");

    renderHook(() => useAgentEffect(model));
    renderHook(() => useAgentEffect(model));

    await waitFor(() => {
      expect(listSessions).toHaveBeenCalledTimes(1);
    });
  });
});
