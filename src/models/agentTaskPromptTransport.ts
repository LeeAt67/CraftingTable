import {
  createAgentEventTransport,
  type AgentEventTransportOptions,
} from "@craftingtable/agent-react";

export type AgentTaskInitialPromptInput = {
  sessionId: string;
  prompt: string;
  clientRequestId: string;
  apiBase?: string;
  fetch?: AgentEventTransportOptions["fetch"];
};

export type AgentTaskInitialPromptSender = (
  input: AgentTaskInitialPromptInput,
) => Promise<void>;

function isAlreadyStartedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { status?: unknown; code?: unknown };
  return (
    candidate.status === 409 &&
    (candidate.code === "AGENT_SESSION_BUSY" ||
      candidate.code === "AGENT_REQUEST_ALREADY_PROCESSED")
  );
}

export const sendAgentTaskInitialPrompt: AgentTaskInitialPromptSender = async (
  input,
) => {
  const transport = createAgentEventTransport({
    apiBase:
      input.apiBase ?? import.meta.env.VITE_AGENT_GATEWAY_BASE ?? "/api/agent",
    createRequestId: () => input.clientRequestId,
    ...(input.fetch ? { fetch: input.fetch } : {}),
  });
  try {
    await transport.send({
      sessionId: input.sessionId,
      messages: [
        {
          id: `task-initial-${input.clientRequestId}`,
          role: "user",
          parts: [{ type: "text", text: input.prompt, state: "done" }],
        },
      ],
      onEvent: () => undefined,
    });
  } catch (error) {
    // 同 clientRequestId 的重试若命中已开始/已完成的 Run，不再显示失败或重复创建。
    if (isAlreadyStartedError(error)) {
      return;
    }
    throw error;
  }
};
