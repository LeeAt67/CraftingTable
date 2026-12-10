import {
  mergeToolParts,
  type CraftingTableToolPart,
  type CraftingTableUIMessage,
} from "@craftingtable/agent-react";
import {
  agentErrorSchema,
  type AgentError,
  type AgentMessage,
  type AgentMessagePart,
  type AgentMessagePartStatus,
  type AgentMessageStatus,
  type AgentSessionDetail,
  type AgentToolInvocation,
  type AgentToolPart,
  type AgentToolResult,
} from "@/models/agentContracts";

export type ProjectedAgentUiMessages = {
  messages: AgentMessage[];
  parts: AgentMessagePart[];
};

const terminalToolStates = new Set([
  "output-available",
  "output-error",
  "output-denied",
  "unknown",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object";
}

function toolPartStatusFromState(
  state: CraftingTableToolPart["state"],
): AgentMessagePartStatus {
  switch (state) {
    case "output-available":
      return "complete";
    case "output-error":
      return "failed";
    case "output-denied":
      return "cancelled";
    case "unknown":
      return "interrupted";
    default:
      return "streaming";
  }
}

function toolInvocationState(
  invocation: AgentToolInvocation,
): CraftingTableToolPart["state"] {
  switch (invocation.status) {
    case "completed":
      return "output-available";
    case "failed":
      return "output-error";
    case "cancelled":
      return "output-denied";
    case "interrupted":
      return "unknown";
    default:
      return invocation.arguments === undefined
        ? "input-streaming"
        : "input-available";
  }
}

function toolInvocationToUiPart(
  invocation: AgentToolInvocation,
): CraftingTableToolPart {
  return {
    type: `tool-${invocation.toolName}`,
    toolCallId: invocation.providerCallId,
    invocationId: invocation.id,
    toolName: invocation.toolName,
    toolVersion: invocation.toolVersion,
    state: toolInvocationState(invocation),
    input: invocation.arguments,
    output: invocation.result ?? undefined,
    errorText: invocation.errorCode,
    truncated: invocation.truncated,
  };
}

function toolMessagePartToUiPart(part: AgentToolPart): CraftingTableToolPart {
  const state =
    part.status === "complete"
      ? "output-available"
      : part.status === "failed"
        ? "output-error"
        : part.status === "cancelled"
          ? "output-denied"
          : part.status === "interrupted"
            ? "unknown"
            : part.content.arguments === undefined
              ? "input-streaming"
              : "input-available";
  return {
    type: `tool-${part.content.toolName}`,
    toolCallId: part.content.providerCallId,
    invocationId: part.content.invocationId,
    toolName: part.content.toolName,
    toolVersion: part.content.toolVersion,
    state,
    input: part.content.arguments,
    output: part.content.result ?? undefined,
    truncated: part.content.truncated,
  };
}

function messagePartStatus(
  message: AgentMessage,
  part: AgentMessagePart,
): AgentMessagePartStatus {
  return part.status ?? message.status;
}

function persistedMessagesToUi(
  detail: AgentSessionDetail,
): CraftingTableUIMessage[] {
  const invocationsByMessage = new Map<string, AgentToolInvocation[]>();
  for (const invocation of detail.toolInvocations ?? []) {
    const current = invocationsByMessage.get(invocation.assistantMessageId) ?? [];
    current.push(invocation);
    invocationsByMessage.set(invocation.assistantMessageId, current);
  }

  return detail.messages.map((message) => {
    const visibleParts = detail.messageParts.filter(
      (part) =>
        part.messageId === message.id &&
        (!message.activeRunId ||
          !part.runId ||
          part.runId === message.activeRunId),
    );
    const errorPart = visibleParts.find((part) => part.type === "error");
    const regularParts: CraftingTableUIMessage["parts"] = [];
    for (const part of visibleParts) {
      if (part.type === "text") {
        regularParts.push({
          type: "text",
          text: part.content.text,
          state:
            messagePartStatus(message, part) === "streaming"
              ? "streaming"
              : "done",
        });
      }
      if (part.type === "reasoning") {
        regularParts.push({
          id: part.id,
          type: "reasoning",
          text: part.content.text,
          state:
            messagePartStatus(message, part) === "streaming"
              ? "streaming"
              : "done",
        });
      }
    }
    const persistedTools = visibleParts
      .filter((part): part is AgentToolPart => part.type === "tool")
      .map(toolMessagePartToUiPart);
    const liveTools = (invocationsByMessage.get(message.id) ?? [])
      .filter(
        (invocation) =>
          !message.activeRunId || invocation.runId === message.activeRunId,
      )
      .map(toolInvocationToUiPart);
    const toolParts = mergeToolParts(persistedTools, liveTools);
    return {
      id: message.id,
      role: message.role,
      metadata: {
        runId: message.activeRunId,
        agentStatus: message.status,
        ...(errorPart?.type === "error"
          ? { error: errorPart.content.error }
          : {}),
      },
      parts: [
        ...regularParts,
        ...(toolParts as unknown as CraftingTableUIMessage["parts"]),
      ],
    } satisfies CraftingTableUIMessage;
  });
}

export function agentSessionDetailToUiMessages(
  detail: AgentSessionDetail,
): CraftingTableUIMessage[] {
  return persistedMessagesToUi(detail);
}

function parseAgentError(value: unknown): AgentError | null {
  const parsed = agentErrorSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function validAgentMessageStatus(value: unknown): AgentMessageStatus | null {
  return value === "streaming" ||
    value === "complete" ||
    value === "cancelled" ||
    value === "failed" ||
    value === "interrupted"
    ? value
    : null;
}

function inferMessageStatus(
  message: CraftingTableUIMessage,
  isLast: boolean,
): AgentMessageStatus {
  if (message.role === "user") {
    return "complete";
  }
  const metadataStatus = validAgentMessageStatus(message.metadata?.agentStatus);
  if (metadataStatus) {
    return metadataStatus;
  }
  const hasStreamingPart = message.parts.some((part) => {
    if ("state" in part && part.state === "streaming") {
      return true;
    }
    return (
      "state" in part &&
      typeof part.state === "string" &&
      !terminalToolStates.has(part.state)
    );
  });
  return hasStreamingPart && isLast ? "streaming" : "complete";
}

function resultFromToolOutput(
  output: unknown,
  state: CraftingTableToolPart["state"],
  errorText: string | undefined,
  truncated: boolean,
): AgentToolResult | null {
  if (isRecord(output)) {
    const content = Array.isArray(output.content)
      ? (output.content as AgentToolResult["content"])
      : null;
    if (
      content ||
      typeof output.isError === "boolean" ||
      typeof output.encodedBytes === "number"
    ) {
      return {
        content,
        isError:
          typeof output.isError === "boolean"
            ? output.isError
            : state === "output-error" || state === "output-denied",
        truncated:
          typeof output.truncated === "boolean" ? output.truncated : truncated,
        encodedBytes:
          typeof output.encodedBytes === "number"
            ? output.encodedBytes
            : 0,
      };
    }
  }

  if (output !== undefined) {
    return {
      content: [{ type: "json", json: output }],
      isError: state === "output-error" || state === "output-denied",
      truncated,
      encodedBytes: 0,
    };
  }
  if (state === "output-error" || state === "output-denied") {
    return {
      content: [],
      isError: true,
      truncated,
      encodedBytes: 0,
      error: {
        code: "TOOL_EXECUTION_FAILED",
        kind: "server",
        message: errorText ?? "工具执行失败",
        retryable: false,
      },
    };
  }
  return null;
}

function projectToolPart(
  message: CraftingTableUIMessage,
  part: CraftingTableToolPart,
  index: number,
  timestamp: string,
): AgentToolPart {
  const status = toolPartStatusFromState(part.state);
  return {
    id: `${message.id}:tool:${part.toolCallId}`,
    messageId: message.id,
    runId:
      typeof message.metadata?.runId === "string"
        ? message.metadata.runId
        : undefined,
    index,
    type: "tool",
    status,
    content: {
      type: "tool",
      invocationId:
        typeof part.invocationId === "string"
          ? part.invocationId
          : part.toolCallId,
      providerCallId: part.toolCallId,
      toolName: part.toolName,
      toolVersion:
        typeof part.toolVersion === "string" ? part.toolVersion : "unknown",
      arguments: part.input ?? {},
      result: resultFromToolOutput(
        part.output,
        part.state,
        typeof part.errorText === "string" ? part.errorText : undefined,
        part.truncated === true,
      ),
      truncated: part.truncated === true,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function projectAgentUiMessages(
  sessionId: string,
  messages: readonly CraftingTableUIMessage[],
): ProjectedAgentUiMessages {
  const timestamp = new Date().toISOString();
  const projectedMessages: AgentMessage[] = [];
  const projectedParts: AgentMessagePart[] = [];

  messages.forEach((message, messageIndex) => {
    if (message.role === "system") {
      return;
    }
    const status = inferMessageStatus(message, messageIndex === messages.length - 1);
    const runId =
      typeof message.metadata?.runId === "string"
        ? message.metadata.runId
        : undefined;
    const projectedMessage: AgentMessage = {
      id: message.id,
      sessionId,
      seq: messageIndex + 1,
      role: message.role,
      status,
      activeRunId: runId,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    projectedMessages.push(projectedMessage);

    const toolCandidates = message.parts.filter(
      (part) =>
        part.type === "dynamic-tool" ||
        (typeof part.type === "string" && part.type.startsWith("tool-")),
    );
    const toolParts = mergeToolParts([], toolCandidates);
    const seenToolIds = new Set<string>();
    let projectedIndex = 0;

    message.parts.forEach((part) => {
      if (part.type === "text") {
        projectedParts.push({
          id: `${message.id}:text:${projectedIndex}`,
          messageId: message.id,
          runId,
          index: projectedIndex,
          type: "text",
          status:
            part.state === "streaming"
              ? "streaming"
              : status === "streaming"
                ? "streaming"
                : "complete",
          content: { type: "text", text: part.text },
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        projectedIndex += 1;
        return;
      }
      if (part.type === "reasoning" && typeof part.text === "string") {
        projectedParts.push({
          id:
            typeof part.id === "string"
              ? part.id
              : `${message.id}:reasoning:${projectedIndex}`,
          messageId: message.id,
          runId,
          index: projectedIndex,
          type: "reasoning",
          status:
            part.state === "streaming" ? "streaming" : "complete",
          content: { type: "reasoning", text: part.text },
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        projectedIndex += 1;
      }
    });

    for (const part of toolParts) {
      if (seenToolIds.has(part.toolCallId)) {
        continue;
      }
      seenToolIds.add(part.toolCallId);
      projectedParts.push(
        projectToolPart(message, part, projectedIndex, timestamp),
      );
      projectedIndex += 1;
    }

    const error = parseAgentError(message.metadata?.error);
    if (error) {
      projectedParts.push({
        id: `${message.id}:error`,
        messageId: message.id,
        runId,
        index: projectedIndex,
        type: "error",
        status:
          status === "complete"
            ? "failed"
            : (status as AgentMessagePartStatus),
        content: { type: "error", error },
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    }
  });

  return { messages: projectedMessages, parts: projectedParts };
}
