import type {
  AgentMessagePartStatus,
  AgentToolInvocation,
  AgentToolInvocationStatus,
  AgentToolPart,
  AgentToolResult,
} from "@/models/agentContracts";

export type ToolPartStartInput = {
  id: string;
  toolCallId: string;
  toolName: string;
  toolVersion: string;
  arguments: unknown;
  cursor: number;
};

export type ToolPartResultInput = ToolPartStartInput & {
  status: "completed" | "failed";
  result: AgentToolResult;
};

export function toolInvocationPartStatus(
  status: AgentToolInvocationStatus,
): AgentMessagePartStatus {
  return status === "running" ? "streaming" : status === "completed" ? "complete" : status;
}

export function toolInvocationToPart(
  invocation: AgentToolInvocation,
  index = 0,
): AgentToolPart {
  const sourceIndex =
    typeof invocation.stepIndex === "number"
      ? invocation.stepIndex + 1
      : index;
  return {
    id: invocation.id,
    messageId: invocation.assistantMessageId,
    runId: invocation.runId,
    index: sourceIndex,
    type: "tool",
    status: toolInvocationPartStatus(invocation.status),
    content: {
      type: "tool",
      invocationId: invocation.id,
      providerCallId: invocation.providerCallId,
      toolName: invocation.toolName,
      toolVersion: invocation.toolVersion,
      arguments: invocation.arguments,
      result: invocation.result ?? null,
      truncated: invocation.truncated,
    },
    createdAt: invocation.createdAt,
    updatedAt: invocation.updatedAt,
  };
}

export function startToolPart(
  messageId: string,
  runId: string,
  update: ToolPartStartInput,
  timestamp: string,
  existing?: AgentToolPart,
): AgentToolPart {
  return {
    id: update.id,
    messageId,
    runId,
    index: existing?.index ?? 0,
    type: "tool",
    status: "streaming",
    content: {
      type: "tool",
      invocationId: existing?.content.invocationId ?? update.id,
      providerCallId: update.toolCallId,
      toolName: update.toolName,
      toolVersion: update.toolVersion,
      arguments: update.arguments,
      result: existing?.content.result ?? null,
      truncated: existing?.content.truncated ?? false,
    },
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };
}

export function completeToolPart(
  messageId: string,
  runId: string,
  update: ToolPartResultInput,
  timestamp: string,
  existing?: AgentToolPart,
): AgentToolPart {
  const started = existing ?? startToolPart(
    messageId,
    runId,
    update,
    timestamp,
  );
  return {
    ...started,
    status: update.status === "failed" ? "failed" : "complete",
    content: {
      ...started.content,
      providerCallId: update.toolCallId,
      toolName: update.toolName,
      toolVersion: update.toolVersion,
      arguments: update.arguments,
      result: update.result,
      truncated: update.result.truncated,
    },
    updatedAt: timestamp,
  };
}
