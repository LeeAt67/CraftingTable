import { create } from "zustand";
import type {
  AgentError,
  AgentMessage,
  AgentMessagePart,
  AgentSession,
  AgentToolPart,
  AgentToolInvocation,
} from "@/models/agentContracts";
import { toolInvocationToPart } from "@/models/agentToolParts";

export type AgentSendPhase = "idle" | "submitting" | "streaming" | "error";

export type QuestionSubmissionState = {
  phase: "submitting" | "accepted" | "error";
  clientRequestId: string;
  error?: AgentError;
};

export type UiSubmissionState = {
  phase: "submitting" | "accepted" | "error";
  clientRequestId: string;
  error?: AgentError;
};

type AgentState = {
  sessions: AgentSession[];
  activeSessionId: string | null;
  messagesBySessionId: Record<string, AgentMessage[]>;
  partsByMessageId: Record<string, AgentMessagePart[]>;
  sendPhase: AgentSendPhase;
  liveRun: { sessionId: string; runId: string } | null;
  questionSubmissionsByInvocationId: Record<
    string,
    QuestionSubmissionState
  >;
  uiSubmissionsByInvocationId: Record<string, UiSubmissionState>;
  error: AgentError | null;
};

type AgentActions = {
  setSessions: (sessions: AgentSession[]) => void;
  upsertSession: (session: AgentSession) => void;
  setActiveSession: (sessionId: string | null) => void;
  setSessionMessages: (
    sessionId: string,
    messages: AgentMessage[],
    parts?: AgentMessagePart[],
    toolInvocations?: AgentToolInvocation[],
  ) => void;
  replaceSessionMessages: (
    sessionId: string,
    messages: AgentMessage[],
    parts?: AgentMessagePart[],
  ) => void;
  appendMessage: (sessionId: string, message: AgentMessage) => void;
  upsertMessage: (sessionId: string, message: AgentMessage) => void;
  upsertMessagePart: (messageId: string, part: AgentMessagePart) => void;
  setSendPhase: (phase: AgentSendPhase) => void;
  setLiveRun: (run: AgentState["liveRun"]) => void;
  setQuestionSubmission: (
    invocationId: string,
    submission?: QuestionSubmissionState,
  ) => void;
  setUiSubmission: (
    invocationId: string,
    submission?: UiSubmissionState,
  ) => void;
  setError: (error: AgentError | null) => void;
};

export const initialAgentState: AgentState = {
  sessions: [],
  activeSessionId: null,
  messagesBySessionId: {},
  partsByMessageId: {},
  sendPhase: "idle",
  liveRun: null,
  questionSubmissionsByInvocationId: {},
  uiSubmissionsByInvocationId: {},
  error: null,
};

export const useAgentStore = create<AgentState & AgentActions>()((set) => ({
  ...initialAgentState,
  setSessions: (sessions) => set({ sessions }),
  upsertSession: (session) =>
    set((state) => {
      const exists = state.sessions.some((current) => current.id === session.id);
      const sessions = exists
        ? state.sessions.map((current) =>
            current.id === session.id ? session : current,
          )
        : [session, ...state.sessions];
      return {
        sessions: sessions.sort((left, right) =>
          right.updatedAt.localeCompare(left.updatedAt),
        ),
      };
    }),
  setActiveSession: (activeSessionId) => set({ activeSessionId }),
  setSessionMessages: (
    sessionId,
    messages,
    parts = [],
    toolInvocations = [],
  ) =>
    set((state) => {
      const partsByMessageId = { ...state.partsByMessageId };
      for (const message of messages) {
        const messageParts = parts.filter(
          (part) => part.messageId === message.id,
        );
        const nextIndex =
          messageParts.reduce(
            (highest, part) => Math.max(highest, part.index),
            -1,
          ) + 1;
        const toolPartsByCallId = new Map<string, AgentToolPart>();
        const nonToolParts: AgentMessagePart[] = [];
        for (const part of messageParts) {
          if (part.type === "tool") {
            toolPartsByCallId.set(part.content.providerCallId, part);
          } else {
            nonToolParts.push(part);
          }
        }
        let restoredToolIndex = nextIndex;
        toolInvocations
          .filter(
            (invocation) => invocation.assistantMessageId === message.id,
          )
          .sort(
            (left, right) => {
              if (
                typeof left.stepIndex === "number" &&
                typeof right.stepIndex === "number"
              ) {
                return (
                  left.stepIndex - right.stepIndex ||
                  left.createdAt.localeCompare(right.createdAt) ||
                  left.id.localeCompare(right.id)
                );
              }
              return (
                left.createdAt.localeCompare(right.createdAt) ||
                left.id.localeCompare(right.id)
              );
            },
          )
          .forEach((invocation) => {
            const restored = toolInvocationToPart(
              invocation,
              restoredToolIndex,
            );
            const existing = toolPartsByCallId.get(
              restored.content.providerCallId,
            );
            if (existing) {
              restored.index = existing.index;
            } else {
              restoredToolIndex += 1;
            }
            toolPartsByCallId.set(
              restored.content.providerCallId,
              restored,
            );
          });
        partsByMessageId[message.id] = [
          ...nonToolParts,
          ...toolPartsByCallId.values(),
        ].sort((left, right) => left.index - right.index);
      }
      return {
        messagesBySessionId: {
          ...state.messagesBySessionId,
          [sessionId]: messages,
        },
        partsByMessageId,
      };
    }),
  replaceSessionMessages: (sessionId, messages, parts = []) =>
    set((state) => {
      const previousMessageIds = new Set(
        (state.messagesBySessionId[sessionId] ?? []).map(
          (message) => message.id,
        ),
      );
      const nextMessageIds = new Set(messages.map((message) => message.id));
      const partsByMessageId = { ...state.partsByMessageId };
      for (const messageId of previousMessageIds) {
        if (!nextMessageIds.has(messageId)) {
          delete partsByMessageId[messageId];
        }
      }
      for (const message of messages) {
        partsByMessageId[message.id] = parts
          .filter((part) => part.messageId === message.id)
          .sort((left, right) => left.index - right.index);
      }
      return {
        messagesBySessionId: {
          ...state.messagesBySessionId,
          [sessionId]: messages,
        },
        partsByMessageId,
      };
    }),
  appendMessage: (sessionId, message) =>
    set((state) => ({
      messagesBySessionId: {
        ...state.messagesBySessionId,
        [sessionId]: [...(state.messagesBySessionId[sessionId] ?? []), message],
      },
    })),
  upsertMessage: (sessionId, message) =>
    set((state) => {
      const messages = state.messagesBySessionId[sessionId] ?? [];
      const exists = messages.some((current) => current.id === message.id);
      return {
        messagesBySessionId: {
          ...state.messagesBySessionId,
          [sessionId]: exists
            ? messages.map((current) =>
                current.id === message.id ? message : current,
              )
            : [...messages, message],
        },
      };
    }),
  upsertMessagePart: (messageId, part) =>
    set((state) => {
      const parts = state.partsByMessageId[messageId] ?? [];
      const exists = parts.some((current) => current.id === part.id);
      return {
        partsByMessageId: {
          ...state.partsByMessageId,
          [messageId]: (
            exists
              ? parts.map((current) => (current.id === part.id ? part : current))
              : [...parts, part]
          ).sort((left, right) => left.index - right.index),
        },
      };
    }),
  setSendPhase: (sendPhase) => set({ sendPhase }),
  setLiveRun: (liveRun) => set({ liveRun }),
  setQuestionSubmission: (invocationId, submission) =>
    set((state) => {
      const next = { ...state.questionSubmissionsByInvocationId };
      if (submission) {
        next[invocationId] = submission;
      } else {
        delete next[invocationId];
      }
      return { questionSubmissionsByInvocationId: next };
    }),
  setUiSubmission: (invocationId, submission) =>
    set((state) => {
      const next = { ...state.uiSubmissionsByInvocationId };
      if (submission) {
        next[invocationId] = submission;
      } else {
        delete next[invocationId];
      }
      return { uiSubmissionsByInvocationId: next };
    }),
  setError: (error) => set({ error }),
}));

export function resetAgentStore() {
  useAgentStore.setState(initialAgentState);
}
