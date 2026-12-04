import type {
  AgentMessage,
  AgentSession,
  MessagePart,
  SessionDetail,
} from "@craftingtable/agent-protocol";
import type {
  AgentStore,
  AgentToolResult,
  CompleteModelStepInput,
  CompleteRunInput,
  CompleteToolInvocationInput,
  CreateRunInput,
  CreateRunResult,
  ModelStepRecord,
  StartModelStepInput,
  StartToolInvocationInput,
  UpdateAssistantPartsInput,
} from "@craftingtable/agent";

type StoredRun = {
  result: CreateRunResult;
  assistantText: string;
  reasoningText: string;
  status: AgentMessage["status"];
  sequence: number;
};

export class MemoryAgentStore implements AgentStore {
  private sequence = 0;
  private readonly sessions = new Map<string, AgentSession>();
  private readonly runs = new Map<string, StoredRun>();

  async createSession(input: { clientRequestId: string }) {
    const existing = [...this.sessions.values()].find(
      (session) => session.id === `session-${input.clientRequestId}`,
    );
    if (existing) {
      return { session: existing };
    }
    const now = new Date().toISOString();
    const session: AgentSession = {
      id: `session-${++this.sequence}`,
      title: "新会话",
      createdAt: now,
      updatedAt: now,
    };
    this.sessions.set(session.id, session);
    return { session };
  }

  async listSessions(): Promise<AgentSession[]> {
    return [...this.sessions.values()].sort((left, right) =>
      right.updatedAt.localeCompare(left.updatedAt),
    );
  }

  async getSession(input: { sessionId: string }): Promise<SessionDetail> {
    const session = this.sessions.get(input.sessionId);
    if (!session) {
      throw new Error("session not found");
    }
    const runs = [...this.runs.values()].filter(
      (run) => run.result.sessionId === input.sessionId,
    );
    const messages: AgentMessage[] = [];
    const messageParts: MessagePart[] = [];
    for (const run of runs) {
      messages.push(
        {
          id: run.result.userMessageId,
          sessionId: input.sessionId,
          seq: run.sequence,
          role: "user",
          status: "complete",
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        },
        {
          id: run.result.assistantMessageId,
          sessionId: input.sessionId,
          seq: run.sequence + 1,
          role: "assistant",
          status: run.status,
          activeRunId:
            run.status === "streaming" ? run.result.runId : undefined,
          userMessageId: run.result.userMessageId,
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        },
      );
      if (run.reasoningText) {
        messageParts.push({
          id: run.result.reasoningPartId ?? `${run.result.runId}-reasoning`,
          messageId: run.result.assistantMessageId,
          runId: run.result.runId,
          index: 0,
          type: "reasoning",
          status: run.status,
          content: { type: "reasoning", text: run.reasoningText },
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
        });
      }
      messageParts.push({
        id: run.result.assistantPartId,
        messageId: run.result.assistantMessageId,
        runId: run.result.runId,
        index: 1,
        type: "text",
        status: run.status,
        content: { type: "text", text: run.assistantText },
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      });
    }
    return {
      session,
      messages,
      messageParts,
      toolInvocations: [],
      activeRun: null,
      nextMessageCursor: null,
    };
  }

  async createRun(input: CreateRunInput): Promise<CreateRunResult> {
    if (!this.sessions.has(input.sessionId)) {
      throw new Error("session not found");
    }
    const index = ++this.sequence;
    const result: CreateRunResult = {
      runId: `run-${index}`,
      sessionId: input.sessionId,
      userMessageId: input.userMessage.id,
      assistantMessageId: `assistant-${index}`,
      assistantPartId: `part-${index}`,
      reasoningPartId: `reasoning-${index}`,
      initialModelStepId: `step-${index}`,
    };
    this.runs.set(result.runId, {
      result,
      assistantText: "",
      reasoningText: "",
      status: "streaming",
      sequence: index * 2,
    });
    return result;
  }

  async startModelStep(input: StartModelStepInput): Promise<ModelStepRecord> {
    return {
      id: `step-${++this.sequence}`,
      runId: input.runId,
      stepNumber: input.stepNumber,
    };
  }

  async completeModelStep(_input: CompleteModelStepInput): Promise<void> {}

  async startToolInvocation(
    _input: StartToolInvocationInput,
  ): Promise<void> {}

  async completeToolInvocation(
    _input: CompleteToolInvocationInput,
  ): Promise<void> {}

  async updateAssistantParts(input: UpdateAssistantPartsInput): Promise<void> {
    const run = this.runs.get(input.runId);
    if (!run) {
      throw new Error("run not found");
    }
    run.assistantText = input.assistantText;
    run.reasoningText = input.reasoningText;
  }

  async completeRun(input: CompleteRunInput): Promise<void> {
    const run = this.runs.get(input.runId);
    if (!run) {
      throw new Error("run not found");
    }
    run.assistantText = input.assistantText;
    run.reasoningText = input.reasoningText;
    run.status =
      input.status === "completed"
        ? "complete"
        : input.status;
  }
}
