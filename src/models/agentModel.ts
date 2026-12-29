import {
  embeddedAgentError,
  type AgentError,
  type AgentRunStatus,
  type AgentSession,
  type AgentSessionDetail,
  type Result,
} from "@/models/agentContracts";
import {
  answerAgentQuestion,
  cancelAgentRun,
  createAgentSession,
  getAgentSession,
  listAgentSessions,
  submitAgentGenerativeUi,
  type AgentFetch,
} from "@/models/agentTransport";
import type { AnswerAgentQuestionRequest } from "@/models/agentQuestion";
import { createFakeAgentModel } from "@/models/fakeAgentModel";
import type { GenerativeUiSubmissionRequest } from "@craftingtable/agent-protocol";

export type AgentSessionClient = {
  listSessions: () => Promise<Result<AgentSession[]>>;
  getSession: (sessionId: string) => Promise<Result<AgentSessionDetail>>;
  createSession: (input: {
    clientRequestId: string;
    taskId?: string;
  }) => Promise<Result<{ session: AgentSession }>>;
  cancelRun: (input: {
    sessionId: string;
    runId?: string;
  }) => Promise<Result<{ runId: string; status: AgentRunStatus }>>;
  answerQuestion: (
    input: AnswerAgentQuestionRequest,
  ) => Promise<Result<{ invocationId: string; status: "accepted" }>>;
  submitGenerativeUi: (
    input: GenerativeUiSubmissionRequest,
  ) => Promise<Result<{ invocationId: string; status: "accepted" }>>;
};

type ApiAgentSessionClientOptions = {
  gatewayBaseUrl?: string;
  fetchImpl?: AgentFetch;
};

function modelError(
  cause: unknown,
  code: AgentError["code"],
  message: string,
): AgentError {
  return (
    embeddedAgentError(cause) ?? {
      code,
      kind: "network",
      message,
      retryable: true,
      cause,
    }
  );
}

export function createApiAgentSessionClient(
  options: ApiAgentSessionClientOptions = {},
): AgentSessionClient {
  const gatewayBaseUrl = options.gatewayBaseUrl ?? "/api/agent";
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async listSessions() {
      try {
        return [await listAgentSessions(gatewayBaseUrl, fetchImpl), null];
      } catch (cause) {
        return [null, modelError(cause, "NETWORK_ERROR", "加载会话失败")];
      }
    },

    async getSession(sessionId) {
      try {
        return [
          await getAgentSession(gatewayBaseUrl, sessionId, fetchImpl),
          null,
        ];
      } catch (cause) {
        return [
          null,
          modelError(cause, "NETWORK_ERROR", "加载会话详情失败"),
        ];
      }
    },

    async createSession(input) {
      try {
        return [
          await createAgentSession(
            gatewayBaseUrl,
            input.clientRequestId,
            fetchImpl,
            input.taskId,
          ),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "NETWORK_ERROR", "创建会话失败")];
      }
    },

    async cancelRun(input) {
      try {
        return [
          await cancelAgentRun({
            gatewayBaseUrl,
            sessionId: input.sessionId,
            runId: input.runId,
            fetchImpl,
          }),
          null,
        ];
      } catch (cause) {
        return [null, modelError(cause, "NETWORK_ERROR", "停止 Agent 运行失败")];
      }
    },

    async answerQuestion(input) {
      try {
        return [
          await answerAgentQuestion({
            gatewayBaseUrl,
            request: input,
            fetchImpl,
          }),
          null,
        ];
      } catch (cause) {
        return [
          null,
          modelError(cause, "NETWORK_ERROR", "提交问题答案失败"),
        ];
      }
    },

    async submitGenerativeUi(input) {
      try {
        return [
          await submitAgentGenerativeUi({
            gatewayBaseUrl,
            request: input,
            fetchImpl,
          }),
          null,
        ];
      } catch (cause) {
        return [
          null,
          modelError(cause, "NETWORK_ERROR", "提交表单失败"),
        ];
      }
    },
  };
}

function fakeModelOptions() {
  if (
    import.meta.env.MODE === "test" ||
    import.meta.env.VITE_AGENT_SOURCE === "fake"
  ) {
    return createFakeAgentModel();
  }
  return null;
}

export const agentModel: AgentSessionClient =
  fakeModelOptions() ??
  createApiAgentSessionClient({
    gatewayBaseUrl: import.meta.env.VITE_AGENT_GATEWAY_BASE ?? "/api/agent",
  });
