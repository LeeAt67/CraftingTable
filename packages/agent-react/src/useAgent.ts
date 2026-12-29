import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import {
  createAgentEventTransport,
  type AgentEventTransportOptions,
} from "./agentEventTransport";
import {
  createAgentState,
  reduceAgentEvent,
  type AgentEventReducerState,
  type AgentViewStatus,
} from "./agentEventReducer";
import type {
  CraftingTableUIMessage,
  CraftingTableUIMessagePart,
} from "./agentMessage";

export type UseAgentOptions = {
  apiBase: string;
  sessionId: string;
  initialMessages?: readonly CraftingTableUIMessage[];
  transport?: ReturnType<typeof createAgentEventTransport>;
  createRequestId?: () => string;
  fetch?: AgentEventTransportOptions["fetch"];
  headers?: HeadersInit;
  onError?: (error: Error) => void;
  onEvent?: (event: AgentEvent) => void;
};

export type UseAgentHelpers = {
  messages: CraftingTableUIMessage[];
  status: AgentViewStatus;
  error: Error | null;
  sessionId: string;
  runId?: string;
  sendMessage(input: { text: string }): Promise<void>;
  regenerate(): Promise<void>;
  stop(): Promise<void>;
  resumeStream(): Promise<void>;
};

function createId(prefix: string): string {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

function userMessage(text: string): CraftingTableUIMessage {
  return {
    id: createId("user"),
    role: "user",
    parts: [{ type: "text", text, state: "done" }],
  };
}

function errorFromUnknown(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error(typeof error === "string" ? error : "Agent request failed");
}

function isAbortError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function frameScheduler() {
  if (typeof requestAnimationFrame === "function") {
    return {
      schedule(callback: () => void) {
        return requestAnimationFrame(callback);
      },
      cancel(handle: number) {
        cancelAnimationFrame(handle);
      },
    };
  }
  return {
    schedule(callback: () => void) {
      return setTimeout(callback, 0) as unknown as number;
    },
    cancel(handle: number) {
      clearTimeout(handle);
    },
  };
}

export function useAgent(options: UseAgentOptions): UseAgentHelpers {
  const transport = useMemo(
    () =>
      options.transport ??
      createAgentEventTransport({
        apiBase: options.apiBase,
        ...(options.createRequestId
          ? { createRequestId: options.createRequestId }
          : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.headers ? { headers: options.headers } : {}),
      }),
    [
      options.apiBase,
      options.createRequestId,
      options.fetch,
      options.headers,
      options.transport,
    ],
  );
  const initialState = useMemo(
    () =>
      createAgentState(
        options.initialMessages ?? [],
        options.sessionId,
      ),
    [options.initialMessages, options.sessionId],
  );
  const [state, setState] = useState(initialState);
  const stateRef = useRef(initialState);
  const mountedRef = useRef(true);
  const frameRef = useRef<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const scheduler = useMemo(frameScheduler, []);
  const initialMessagesSignature = JSON.stringify(
    options.initialMessages ?? [],
  );

  const commit = useCallback(
    (next: AgentEventReducerState, immediate = false) => {
      stateRef.current = next;
      if (!mountedRef.current) {
        return;
      }
      if (immediate) {
        if (frameRef.current !== null) {
          scheduler.cancel(frameRef.current);
          frameRef.current = null;
        }
        setState(next);
        return;
      }
      if (frameRef.current !== null) {
        return;
      }
      frameRef.current = scheduler.schedule(() => {
        frameRef.current = null;
        if (mountedRef.current) {
          setState(stateRef.current);
        }
      });
    },
    [scheduler],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (frameRef.current !== null) {
        scheduler.cancel(frameRef.current);
      }
      controllerRef.current?.abort();
    };
  }, [scheduler]);

  const handleEvent = useCallback(
    (event: AgentEvent) => {
      options.onEvent?.(event);
      commit(reduceAgentEvent(stateRef.current, event));
    },
    [commit, options.onEvent],
  );

  useEffect(() => {
    if (controllerRef.current) {
      return;
    }
    const next = createAgentState(
      options.initialMessages ?? [],
      options.sessionId,
    );
    commit(next, true);
  }, [commit, initialMessagesSignature, options.sessionId]);

  const finishRequest = useCallback(() => {
    controllerRef.current = null;
    const current = stateRef.current;
    if (
      current.status === "submitted" ||
      current.status === "streaming"
    ) {
      commit({ ...current, status: "ready" }, true);
    } else {
      commit(current, true);
    }
  }, [commit]);

  const runStream = useCallback(
    async (
      mode: "submit" | "regenerate" | "resume",
      messages: readonly CraftingTableUIMessage[],
    ) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      try {
        if (mode === "resume") {
          await transport.reconnect({
            sessionId: options.sessionId,
            lastEventId:
              stateRef.current.lastSequence > 0
                ? String(stateRef.current.lastSequence)
                : undefined,
            onEvent: handleEvent,
            signal: controller.signal,
          });
        } else {
          await transport.send({
            sessionId: options.sessionId,
            messages,
            trigger:
              mode === "regenerate"
                ? "regenerate-message"
                : "submit-message",
            onEvent: handleEvent,
            signal: controller.signal,
          });
        }
        finishRequest();
      } catch (cause) {
        const error = errorFromUnknown(cause);
        if (isAbortError(cause)) {
          finishRequest();
          return;
        }
        const current = stateRef.current;
        commit(
          {
            ...current,
            status: "error",
            error,
          },
          true,
        );
        options.onError?.(error);
      }
    },
    [
      finishRequest,
      handleEvent,
      options.onError,
      options.sessionId,
      transport,
    ],
  );

  const sendMessage = useCallback(
    async (input: { text: string }) => {
      const text = input.text.trim();
      if (!text) {
        return;
      }
      const current = stateRef.current;
      const nextMessages: CraftingTableUIMessage[] = [
        ...current.messages,
        userMessage(text),
      ];
      commit(
        {
          ...current,
          messages: nextMessages,
          status: "submitted",
          error: null,
          runId: undefined,
          activeAssistantId: undefined,
        },
        true,
      );
      await runStream("submit", nextMessages);
    },
    [commit, runStream],
  );

  const regenerate = useCallback(async () => {
    const current = stateRef.current;
    let lastUserIndex = -1;
    for (let index = current.messages.length - 1; index >= 0; index -= 1) {
      if (current.messages[index].role === "user") {
        lastUserIndex = index;
        break;
      }
    }
    if (lastUserIndex < 0) {
      return;
    }
    const messages = current.messages.slice(0, lastUserIndex + 1);
    commit(
      {
        ...current,
        messages,
        status: "submitted",
        error: null,
        runId: undefined,
        activeAssistantId: undefined,
      },
      true,
    );
    await runStream("regenerate", messages);
  }, [commit, runStream]);

  const stop = useCallback(async () => {
    const current = stateRef.current;
    try {
      await transport.cancel({
        sessionId: options.sessionId,
        ...(current.runId === undefined ? {} : { runId: current.runId }),
      });
    } catch (cause) {
      const error = errorFromUnknown(cause);
      commit(
        {
          ...stateRef.current,
          status: "error",
          error,
        },
        true,
      );
      options.onError?.(error);
    } finally {
      controllerRef.current?.abort();
    }
  }, [commit, options.onError, options.sessionId, transport]);

  const resumeStream = useCallback(async () => {
    commit(
      {
        ...stateRef.current,
        status: "streaming",
        error: null,
      },
      true,
    );
    await runStream("resume", stateRef.current.messages);
  }, [commit, runStream]);

  return {
    messages: state.messages,
    status: state.status,
    error: state.error,
    sessionId: options.sessionId,
    ...(state.runId === undefined ? {} : { runId: state.runId }),
    sendMessage,
    regenerate,
    stop,
    resumeStream,
  };
}

