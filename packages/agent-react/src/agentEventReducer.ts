import type {
  AgentError,
  AgentEvent,
  AgentPlanSnapshot,
} from "@craftingtable/agent-protocol";
import type {
  CraftingTablePlanPart,
  CraftingTableToolUIPart,
  CraftingTableUIMessage,
  CraftingTableUIMessagePart,
} from "./agentMessage";

export type AgentViewStatus =
  | "ready"
  | "submitted"
  | "streaming"
  | "error";

type AgentTerminalRunStatus =
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type AgentToolInvocationView = {
  invocationId: string;
  providerCallId: string;
  toolName: string;
  toolVersion: string;
  skillName?: string;
  skillVersion?: string;
  arguments?: unknown;
  result?: unknown;
  error?: AgentError;
  status: "running" | "completed" | "failed" | "cancelled" | "interrupted";
  truncated: boolean;
  encodedBytes: number;
};

export type AgentEventReducerState = {
  sessionId?: string;
  runId?: string;
  status: AgentViewStatus;
  messages: CraftingTableUIMessage[];
  toolsById: Record<string, AgentToolInvocationView>;
  error: Error | null;
  lastSequence: number;
  activeAssistantId?: string;
  activeTextPartId?: string;
  activeReasoningPartId?: string;
};

type MutableState = AgentEventReducerState & {
  messages: CraftingTableUIMessage[];
};

function cloneState(state: AgentEventReducerState): MutableState {
  return {
    ...state,
    messages: state.messages.map((message) => ({
      ...message,
      metadata: message.metadata ? { ...message.metadata } : undefined,
      parts: [...message.parts],
    })),
    toolsById: { ...state.toolsById },
  };
}

function toolPartState(
  status: AgentToolInvocationView["status"],
): CraftingTableToolUIPart["state"] {
  switch (status) {
    case "completed":
      return "output-available";
    case "failed":
      return "output-error";
    case "cancelled":
      return "output-denied";
    case "interrupted":
      return "unknown";
    default:
      return "input-available";
  }
}

function invocationStatusFromPart(
  part: CraftingTableToolUIPart,
): AgentToolInvocationView["status"] {
  switch (part.state) {
    case "output-available":
      return "completed";
    case "output-error":
      return "failed";
    case "output-denied":
      return "cancelled";
    case "unknown":
      return "interrupted";
    default:
      return "running";
  }
}

function isToolPart(
  part: CraftingTableUIMessagePart,
): part is CraftingTableToolUIPart {
  return part.type === "dynamic-tool" || part.type.startsWith("tool-");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const planStepStatuses = new Set([
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
]);

function parsePlanSnapshot(value: unknown): AgentPlanSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const { planId, revision, explanation, steps } = value;
  if (
    typeof planId !== "string" ||
    planId.length === 0 ||
    !Number.isInteger(revision) ||
    (revision as number) < 0 ||
    typeof explanation !== "string" ||
    !Array.isArray(steps) ||
    steps.length === 0 ||
    steps.length > 8
  ) {
    return null;
  }
  const parsedSteps: AgentPlanSnapshot["steps"] = [];
  const seenStepIds = new Set<string>();
  for (const step of steps) {
    if (!isRecord(step)) {
      return null;
    }
    const { id, title, status } = step;
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      typeof title !== "string" ||
      title.length === 0 ||
      typeof status !== "string" ||
      !planStepStatuses.has(status) ||
      seenStepIds.has(id)
    ) {
      return null;
    }
    seenStepIds.add(id);
    parsedSteps.push({
      id,
      title,
      status: status as AgentPlanSnapshot["steps"][number]["status"],
    });
  }
  return {
    planId,
    revision: revision as number,
    explanation,
    steps: parsedSteps,
  };
}

function planPartState(
  plan: AgentPlanSnapshot,
): NonNullable<CraftingTablePlanPart["state"]> {
  return plan.steps.some(
    (step) => step.status === "pending" || step.status === "in_progress",
  )
    ? "streaming"
    : "done";
}

function applyPlanUpdate(
  state: MutableState,
  event: AgentEvent,
): void {
  const data = eventData(event);
  const snapshot = parsePlanSnapshot(
    isRecord(data.plan) ? data.plan : data,
  );
  if (!snapshot) {
    return;
  }
  state.status = "streaming";
  const message = ensureAssistant(state, event);
  const index = message.parts.findIndex(
    (part) =>
      part.type === "plan" && part.plan.planId === snapshot.planId,
  );
  if (index >= 0) {
    const current = message.parts[index];
    if (
      current?.type !== "plan" ||
      snapshot.revision < current.plan.revision
    ) {
      return;
    }
    message.parts[index] = {
      ...current,
      plan: snapshot,
      state: planPartState(snapshot),
    };
    return;
  }
  message.parts.push({
    id: `${message.id}:plan:${snapshot.planId}`,
    type: "plan",
    plan: snapshot,
    state: planPartState(snapshot),
  });
}

function toolNameFromPart(part: CraftingTableToolUIPart): string {
  return (
    part.toolName ??
    (part.type === "dynamic-tool" ? "unknown" : part.type.slice(5))
  );
}

export function createAgentState(
  initialMessages: readonly CraftingTableUIMessage[] = [],
  sessionId?: string,
): AgentEventReducerState {
  const messages = initialMessages.map((message) => ({
    ...message,
    metadata: message.metadata ? { ...message.metadata } : undefined,
    parts: message.parts.map((part) => ({ ...part })),
  }));
  const toolsById: Record<string, AgentToolInvocationView> = {};
  for (const message of messages) {
    for (const part of message.parts) {
      if (!isToolPart(part)) {
        continue;
      }
      const invocationId =
        typeof part.invocationId === "string"
          ? part.invocationId
          : part.toolCallId;
      toolsById[invocationId] = {
        invocationId,
        providerCallId: part.toolCallId,
        toolName: toolNameFromPart(part),
        toolVersion:
          typeof part.toolVersion === "string" ? part.toolVersion : "unknown",
        ...(typeof part.skillName === "string"
          ? { skillName: part.skillName }
          : {}),
        ...(typeof part.skillVersion === "string"
          ? { skillVersion: part.skillVersion }
          : {}),
        arguments: part.input,
        result: part.output,
        status: invocationStatusFromPart(part),
        truncated: part.truncated === true,
        encodedBytes:
          typeof part.encodedBytes === "number" ? part.encodedBytes : 0,
      };
    }
  }
  return {
    ...(sessionId === undefined ? {} : { sessionId }),
    status: "ready",
    messages,
    toolsById,
    error: null,
    lastSequence: 0,
  };
}

function eventData(event: AgentEvent): Record<string, unknown> {
  return event.data && typeof event.data === "object"
    ? (event.data as Record<string, unknown>)
    : {};
}

function assistantMessageId(event: AgentEvent): string {
  const data = eventData(event);
  return typeof data.assistantMessageId === "string"
    ? data.assistantMessageId
    : `assistant-${event.runId}`;
}

function ensureAssistant(
  state: MutableState,
  event: AgentEvent,
): CraftingTableUIMessage {
  state.sessionId = event.sessionId;
  state.runId = event.runId;
  const requestedId = assistantMessageId(event);
  const existing =
    state.messages.find((message) => message.id === requestedId) ??
    [...state.messages]
      .reverse()
      .find(
        (message) =>
          message.role === "assistant" &&
          message.metadata?.runId === event.runId,
      );
  if (existing) {
    if (
      existing.metadata?.agentStatus === "failed" ||
      existing.metadata?.agentStatus === "cancelled" ||
      existing.metadata?.agentStatus === "interrupted"
    ) {
      existing.parts = [];
      existing.metadata = {
        ...existing.metadata,
        error: undefined,
      };
    }
    existing.metadata = {
      ...existing.metadata,
      runId: event.runId,
      agentStatus: "streaming",
    };
    state.activeAssistantId = existing.id;
    return existing;
  }

  const message: CraftingTableUIMessage = {
    id: requestedId,
    role: "assistant",
    metadata: {
      runId: event.runId,
      agentStatus: "streaming",
    },
    parts: [],
  };
  state.messages.push(message);
  state.activeAssistantId = message.id;
  return message;
}

function activeAssistant(
  state: MutableState,
  event: AgentEvent,
): CraftingTableUIMessage {
  return (
    state.messages.find(
      (message) => message.id === state.activeAssistantId,
    ) ?? ensureAssistant(state, event)
  );
}

function setAssistantPart(
  message: CraftingTableUIMessage,
  part: CraftingTableUIMessagePart,
  index?: number,
): void {
  if (index === undefined) {
    message.parts.push(part);
    return;
  }
  message.parts[index] = part;
}

function findToolPart(
  state: MutableState,
  providerCallId: string,
): {
  message: CraftingTableUIMessage;
  index: number;
  part: CraftingTableToolUIPart;
} | null {
  for (const message of state.messages) {
    const index = message.parts.findIndex(
      (part) => isToolPart(part) && part.toolCallId === providerCallId,
    );
    if (index >= 0) {
      return {
        message,
        index,
        part: message.parts[index] as CraftingTableToolUIPart,
      };
    }
  }
  return null;
}

function terminalMessageStatus(
  status: AgentTerminalRunStatus,
): NonNullable<CraftingTableUIMessage["metadata"]>["agentStatus"] {
  return status === "completed"
    ? "complete"
    : status === "failed"
      ? "failed"
      : status === "cancelled"
        ? "cancelled"
        : "interrupted";
}

function finishRun(
  state: MutableState,
  event: AgentEvent,
): AgentEventReducerState {
  const data = eventData(event);
  const status = (
    typeof data.status === "string"
      ? data.status
      : "failed"
  ) as AgentTerminalRunStatus;
  const assistant = activeAssistant(state, event);
  assistant.metadata = {
    ...assistant.metadata,
    runId: event.runId,
    agentStatus: terminalMessageStatus(status),
  };
  const error =
    data.error && typeof data.error === "object"
      ? (data.error as AgentError)
      : undefined;
  if (error) {
    assistant.metadata.error = error;
    state.error = new Error(error.message);
  } else {
    state.error = null;
  }
  state.status =
    status === "failed" ? "error" : "ready";
  state.activeAssistantId = assistant.id;
  state.activeTextPartId = undefined;
  state.activeReasoningPartId = undefined;
  return state;
}

function toolTerminalStatus(
  data: Record<string, unknown>,
  isError: boolean,
): AgentToolInvocationView["status"] {
  if (!isError) {
    return "completed";
  }
  const error = data.error;
  return error && typeof error === "object" &&
    (error as { code?: unknown }).code === "TOOL_CANCELLED"
    ? "cancelled"
    : "failed";
}

function applyToolResult(
  state: MutableState,
  event: AgentEvent,
  isError: boolean,
): AgentEventReducerState {
  const data = eventData(event);
  const invocationId =
    typeof data.invocationId === "string" ? data.invocationId : "unknown";
  let invocation = state.toolsById[invocationId];
  if (!invocation) {
    const matched = Object.values(state.toolsById).find(
      (candidate) => candidate.invocationId === invocationId,
    );
    if (matched) {
      invocation = matched;
    }
  }
  if (!invocation) {
    invocation = {
      invocationId,
      providerCallId: invocationId,
      toolName: "unknown",
      toolVersion: "unknown",
      status: "running",
      truncated: false,
      encodedBytes: 0,
    };
  }
  invocation = {
    ...invocation,
    status: toolTerminalStatus(data, isError),
    ...(isError
      ? { error: data.error as AgentError }
      : { result: data.result }),
    truncated: data.truncated === true,
    encodedBytes:
      typeof data.encodedBytes === "number" ? data.encodedBytes : 0,
  };
  state.toolsById[invocationId] = invocation;

  const located = findToolPart(state, invocation.providerCallId);
  const message = located?.message ?? activeAssistant(state, event);
  const currentPart = located?.part;
  const cancelled = invocation.status === "cancelled";
  const part: CraftingTableToolUIPart = {
    ...(currentPart ?? {
      type: `tool-${invocation.toolName}` as const,
      toolCallId: invocation.providerCallId,
    }),
    invocationId,
    toolName: invocation.toolName,
    toolVersion: invocation.toolVersion,
    state: cancelled
      ? "output-denied"
      : isError
        ? "output-error"
        : "output-available",
    input: currentPart?.input ?? invocation.arguments,
    ...(isError
      ? { errorText: invocation.error?.message }
      : { output: invocation.result }),
    truncated: invocation.truncated,
    encodedBytes: invocation.encodedBytes,
  };
  setAssistantPart(message, part, located?.index);
  return state;
}

export function reduceAgentEvent(
  state: AgentEventReducerState,
  event: AgentEvent,
): AgentEventReducerState {
  if (state.runId === event.runId && event.seq <= state.lastSequence) {
    return state;
  }
  const next = cloneState(state);
  next.lastSequence = event.seq;
  next.sessionId = event.sessionId;
  next.runId = event.runId;

  switch (event.type) {
    case "run-start": {
      next.status = "streaming";
      ensureAssistant(next, event);
      break;
    }
    case "text-start": {
      const message = ensureAssistant(next, event);
      const partId = `${message.id}:text:${message.parts.length}`;
      setAssistantPart(message, {
        id: partId,
        type: "text",
        text: "",
        state: "streaming",
      });
      next.activeTextPartId = partId;
      next.status = "streaming";
      break;
    }
    case "text-delta": {
      const message = ensureAssistant(next, event);
      let part = message.parts.find(
        (candidate) =>
          candidate.type === "text" &&
          "id" in candidate &&
          candidate.id === next.activeTextPartId,
      );
      if (!part || part.type !== "text") {
        const partId = `${message.id}:text:${message.parts.length}`;
        part = {
          id: partId,
          type: "text",
          text: "",
          state: "streaming",
        };
        message.parts.push(part);
        next.activeTextPartId = partId;
      }
      part.text += String(eventData(event).text ?? "");
      break;
    }
    case "text-end": {
      const message = activeAssistant(next, event);
      const part = message.parts.find(
        (candidate) =>
          candidate.type === "text" &&
          "id" in candidate &&
          candidate.id === next.activeTextPartId,
      );
      if (part?.type === "text") {
        part.state = "done";
      }
      next.activeTextPartId = undefined;
      break;
    }
    case "reasoning-start": {
      const message = ensureAssistant(next, event);
      const partId = `${message.id}:reasoning:${message.parts.length}`;
      setAssistantPart(message, {
        id: partId,
        type: "reasoning",
        text: "",
        state: "streaming",
      });
      next.activeReasoningPartId = partId;
      next.status = "streaming";
      break;
    }
    case "reasoning-delta": {
      const message = ensureAssistant(next, event);
      let part = message.parts.find(
        (candidate) =>
          candidate.type === "reasoning" &&
          "id" in candidate &&
          candidate.id === next.activeReasoningPartId,
      );
      if (!part || part.type !== "reasoning") {
        const partId = `${message.id}:reasoning:${message.parts.length}`;
        part = {
          id: partId,
          type: "reasoning",
          text: "",
          state: "streaming",
        };
        message.parts.push(part);
        next.activeReasoningPartId = partId;
      }
      part.text += String(eventData(event).text ?? "");
      break;
    }
    case "reasoning-end": {
      const message = activeAssistant(next, event);
      const part = message.parts.find(
        (candidate) =>
          candidate.type === "reasoning" &&
          "id" in candidate &&
          candidate.id === next.activeReasoningPartId,
      );
      if (part?.type === "reasoning") {
        part.state = "done";
      }
      next.activeReasoningPartId = undefined;
      break;
    }
    case "tool-start": {
      const data = eventData(event);
      const invocationId =
        typeof data.invocationId === "string" ? data.invocationId : "unknown";
      const providerCallId =
        typeof data.providerCallId === "string"
          ? data.providerCallId
          : invocationId;
      const toolName =
        typeof data.toolName === "string" ? data.toolName : "unknown";
      const toolVersion =
        typeof data.toolVersion === "string" ? data.toolVersion : "unknown";
      const invocation: AgentToolInvocationView = {
        invocationId,
        providerCallId,
        toolName,
        toolVersion,
        ...(typeof data.skillName === "string"
          ? { skillName: data.skillName }
          : {}),
        ...(typeof data.skillVersion === "string"
          ? { skillVersion: data.skillVersion }
          : {}),
        arguments: data.arguments,
        status: "running",
        truncated: false,
        encodedBytes: 0,
      };
      next.toolsById[invocationId] = invocation;
      const located = findToolPart(next, providerCallId);
      const message = located?.message ?? ensureAssistant(next, event);
      const part: CraftingTableToolUIPart = {
        ...(located?.part ?? {
          type: `tool-${toolName}` as const,
          toolCallId: providerCallId,
        }),
        invocationId,
        toolName,
        toolVersion,
        state: "input-available",
        input: data.arguments,
        ...(typeof data.skillName === "string"
          ? { skillName: data.skillName }
          : {}),
        ...(typeof data.skillVersion === "string"
          ? { skillVersion: data.skillVersion }
          : {}),
      };
      setAssistantPart(message, part, located?.index);
      break;
    }
    case "tool-result":
      applyToolResult(next, event, false);
      break;
    case "tool-error":
      applyToolResult(next, event, true);
      break;
    case "plan-update":
      applyPlanUpdate(next, event);
      break;
    case "error": {
      const message = ensureAssistant(next, event);
      message.metadata = {
        ...message.metadata,
        error: eventData(event).error,
      };
      const error = eventData(event).error;
      next.error =
        error && typeof error === "object" && "message" in error
          ? new Error(String(error.message))
          : new Error("Agent request failed");
      next.status = "error";
      break;
    }
    case "run-finish":
      return finishRun(next, event);
    default:
      break;
  }
  return next;
}

