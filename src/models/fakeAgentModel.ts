import type {
  AgentError,
  AgentSession,
  Result,
} from "@/models/agentContracts";
import type { AgentSessionClient } from "@/models/agentModel";

type FakeStore = {
  sessions: Map<string, AgentSession>;
  sessionsByRequestId: Map<string, string>;
};

function createId() {
  return globalThis.crypto.randomUUID();
}

function now() {
  return new Date().toISOString();
}

function failure(
  code: AgentError["code"],
  message: string,
): Result<never> {
  return [
    null,
    {
      code,
      kind: "not_found",
      message,
      retryable: false,
    },
  ];
}

export function createFakeAgentModel(): AgentSessionClient {
  const store: FakeStore = {
    sessions: new Map(),
    sessionsByRequestId: new Map(),
  };

  return {
    async listSessions() {
      const sessions = [...store.sessions.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      );
      return [sessions.map((session) => ({ ...session })), null];
    },

    async getSession(sessionId) {
      const session = store.sessions.get(sessionId);
      if (!session) {
        return failure("AGENT_SESSION_NOT_FOUND", "会话不存在或已被删除");
      }
      return [
        {
          session: { ...session },
          messages: [],
          messageParts: [],
          toolInvocations: [],
          activeRun: null,
          nextMessageCursor: null,
        },
        null,
      ];
    },

    async createSession(input) {
      const existingId = store.sessionsByRequestId.get(input.clientRequestId);
      if (existingId) {
        return [{ session: { ...store.sessions.get(existingId)! } }, null];
      }

      const timestamp = now();
      const session: AgentSession = {
        id: createId(),
        title: "新会话",
        ...(input.taskId ? { taskId: input.taskId } : {}),
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      store.sessions.set(session.id, session);
      store.sessionsByRequestId.set(input.clientRequestId, session.id);
      return [{ session: { ...session } }, null];
    },

    async cancelRun() {
      return failure("AGENT_RUN_NOT_FOUND", "运行不存在或已结束");
    },

    async answerQuestion(input) {
      return [
        { invocationId: input.invocationId, status: "accepted" as const },
        null,
      ];
    },

    async submitGenerativeUi(input) {
      return [
        { invocationId: input.invocationId, status: "accepted" as const },
        null,
      ];
    },
  };
}
