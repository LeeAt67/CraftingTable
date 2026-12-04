import type {
  AgentError,
  AgentMessage,
  AgentMessagePart,
  AgentMessageSnapshot,
  AgentMessageStatus,
  AgentReasoningPart,
  AgentRunHandle,
  AgentRunStatus,
  AgentToolPart,
  AgentToolResult,
} from "@/models/agentContracts";
import {
  completeToolPart,
  startToolPart,
  type ToolPartResultInput,
  type ToolPartStartInput,
} from "@/models/agentToolParts";

export type RunMaterializer = {
  start: (handle: AgentRunHandle, timestamp: string) => AgentMessageSnapshot;
  reasoningStart: () => AgentMessageSnapshot;
  reasoningDelta: (text: string, cursor: number) => AgentMessageSnapshot;
  toolStart: (update: ToolPartStartInput) => AgentMessageSnapshot;
  toolResult: (update: ToolPartResultInput) => AgentMessageSnapshot;
  delta: (text: string, cursor: number) => AgentMessageSnapshot;
  finish: (status: AgentRunStatus, timestamp: string) => AgentMessageSnapshot;
  error: (error: AgentError, timestamp: string) => AgentMessageSnapshot;
};

type MaterializerInput = {
  sessionId: string;
  runId: string;
  userMessageId: string;
  assistantMessageId: string;
  assistantPartId: string;
  reasoningPartId?: string;
  initialSnapshot?: AgentMessageSnapshot;
};

function messageStatus(status: AgentRunStatus): AgentMessageStatus {
  if (status === "completed") {
    return "complete";
  }
  if (status === "running") {
    return "streaming";
  }
  return status;
}

function clonePart(part: AgentMessagePart): AgentMessagePart {
  if (part.type === "tool") {
    return {
      ...part,
      content: {
        ...part.content,
        arguments: cloneJSON(part.content.arguments),
        result: cloneToolResult(part.content.result),
      },
    };
  }
  if (part.type === "error") {
    return {
      ...part,
      content: {
        ...part.content,
        error: { ...part.content.error },
      },
    };
  }
  if (part.type === "reasoning") {
    return {
      ...part,
      content: { type: "reasoning", text: part.content.text },
    };
  }
  return {
    ...part,
    content: { type: "text", text: part.content.text },
  };
}

function cloneJSON(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  return structuredClone(value);
}

function cloneToolResult(result: AgentToolResult | null): AgentToolResult | null {
  if (!result) {
    return null;
  }
  return {
    ...result,
    content: result.content?.map((block) => ({
      ...block,
      json: cloneJSON(block.json),
    })) ?? null,
    error: result.error ? { ...result.error } : undefined,
  };
}

function cloneSnapshot(snapshot: AgentMessageSnapshot): AgentMessageSnapshot {
  return {
    message: { ...snapshot.message },
    parts: snapshot.parts.map(clonePart),
  };
}

export function createAgentRunMaterializer(
  input: MaterializerInput,
): RunMaterializer {
  const timestamp = new Date().toISOString();
  let message: AgentMessage = input.initialSnapshot
    ? { ...input.initialSnapshot.message }
    : {
        id: input.assistantMessageId,
        sessionId: input.sessionId,
        seq: 0,
        role: "assistant",
        status: "streaming",
        activeRunId: input.runId,
        userMessageId: input.userMessageId,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
  const initialParts = input.initialSnapshot?.parts
    .filter((part) => !part.runId || part.runId === input.runId)
    .map(clonePart);
  let reasoningPart = initialParts?.find(
    (part): part is AgentReasoningPart => part.type === "reasoning",
  );
  let textPart = initialParts?.find(
    (part): part is Extract<AgentMessagePart, { type: "text" }> =>
      part.type === "text",
  );
  let errorPart = initialParts?.find(
    (part): part is Extract<AgentMessagePart, { type: "error" }> =>
      part.type === "error",
  );
  let toolParts = initialParts?.filter(
    (part): part is AgentToolPart => part.type === "tool",
  ) ?? [];

  if (!textPart) {
    textPart = {
      id: input.assistantPartId,
      messageId: input.assistantMessageId,
      runId: input.runId,
      index: reasoningPart || input.reasoningPartId ? 1 : 0,
      type: "text",
      status: "streaming",
      content: { type: "text", text: "" },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  }

  const reindex = () => {
    let index = 0;
    if (reasoningPart) {
      reasoningPart = { ...reasoningPart, index };
      index += 1;
    } else if (input.reasoningPartId) {
      index = 1;
    }
    toolParts = toolParts.map((part) => {
      const updated = { ...part, index };
      index += 1;
      return updated;
    });
    textPart = { ...textPart!, index };
    index += 1;
    if (errorPart) {
      errorPart = { ...errorPart, index };
    }
  };
  reindex();

  const snapshot = (): AgentMessageSnapshot => ({
    message: { ...message },
    parts: [
      ...(reasoningPart ? [clonePart(reasoningPart)] : []),
      ...toolParts.map(clonePart),
      clonePart(textPart!),
      ...(errorPart ? [clonePart(errorPart)] : []),
    ],
  });

  const setTerminalStatus = (
    status: AgentRunStatus,
    updatedAt: string,
  ) => {
    const terminalStatus = messageStatus(status);
    message = {
      ...message,
      status: terminalStatus,
      updatedAt,
    };
    textPart = { ...textPart!, status: terminalStatus, updatedAt };
    if (reasoningPart) {
      reasoningPart = { ...reasoningPart, status: terminalStatus, updatedAt };
    }
    if (errorPart) {
      errorPart = {
        ...errorPart,
        status: terminalStatus,
        updatedAt,
      };
    }
    toolParts = toolParts.map((part) => ({
      ...part,
      status:
        part.status === "streaming" ? terminalStatus : part.status,
      updatedAt,
    }));
  };

  return {
    start(handle, startedAt) {
      message = {
        id: handle.assistantMessageId,
        sessionId: handle.sessionId,
        seq: message.seq,
        role: "assistant",
        status: "streaming",
        activeRunId: handle.runId,
        userMessageId: handle.userMessageId,
        createdAt: message.createdAt,
        updatedAt: startedAt,
      };
      reasoningPart = undefined;
      toolParts = [];
      textPart = {
        id: handle.assistantPartId,
        messageId: handle.assistantMessageId,
        runId: handle.runId,
        index: 0,
        type: "text",
        status: "streaming",
        content: { type: "text", text: "" },
        createdAt: startedAt,
        updatedAt: startedAt,
      };
      errorPart = undefined;
      reindex();
      return snapshot();
    },

    reasoningStart() {
      if (reasoningPart || !input.reasoningPartId) {
        return snapshot();
      }
      const updatedAt = new Date().toISOString();
      reasoningPart = {
        id: input.reasoningPartId,
        messageId: input.assistantMessageId,
        runId: input.runId,
        index: 0,
        type: "reasoning",
        status: "streaming",
        content: { type: "reasoning", text: "" },
        createdAt: updatedAt,
        updatedAt,
      };
      reindex();
      message = { ...message, status: "streaming", updatedAt };
      return snapshot();
    },

    reasoningDelta(text, _cursor) {
      if (!reasoningPart) {
        return snapshot();
      }
      const updatedAt = new Date().toISOString();
      reasoningPart = {
        ...reasoningPart,
        content: {
          type: "reasoning",
          text: reasoningPart.content.text + text,
        },
        updatedAt,
      };
      message = { ...message, status: "streaming", updatedAt };
      return snapshot();
    },

    toolStart(update) {
      const updatedAt = new Date().toISOString();
      const existing = toolParts.find((part) => part.id === update.id);
      const started = startToolPart(
        input.assistantMessageId,
        input.runId,
        update,
        updatedAt,
        existing,
      );
      toolParts = existing
        ? toolParts.map((part) => (part.id === update.id ? started : part))
        : [...toolParts, started];
      reindex();
      message = { ...message, status: "streaming", updatedAt };
      return snapshot();
    },

    toolResult(update) {
      const updatedAt = new Date().toISOString();
      const existing = toolParts.find((part) => part.id === update.id);
      const completed = completeToolPart(
        input.assistantMessageId,
        input.runId,
        update,
        updatedAt,
        existing,
      );
      toolParts = existing
        ? toolParts.map((part) => (part.id === update.id ? completed : part))
        : [...toolParts, completed];
      reindex();
      message = { ...message, status: "streaming", updatedAt };
      return snapshot();
    },

    delta(text, _cursor) {
      const updatedAt = new Date().toISOString();
      textPart = {
        ...textPart!,
        content: {
          type: "text",
          text: textPart!.content.text + text,
        },
        updatedAt,
      };
      message = {
        ...message,
        status: "streaming",
        updatedAt,
      };
      return snapshot();
    },

    finish(status, finishedAt) {
      setTerminalStatus(status, finishedAt);
      return snapshot();
    },

    error(agentError, failedAt) {
      setTerminalStatus("failed", failedAt);
      errorPart = {
        id: `${input.assistantMessageId}:error:${errorPart ? errorPart.index + 1 : 0}`,
        messageId: input.assistantMessageId,
        runId: input.runId,
        index: 0,
        type: "error",
        status: "failed",
        content: {
          type: "error",
          error: { ...agentError },
        },
        createdAt: failedAt,
        updatedAt: failedAt,
      };
      reindex();
      return snapshot();
    },
  };
}
