import type { AgentCore, AgentRunInput } from "@craftingtable/agent-core";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import type { RunManager } from "../runs/manager";

export async function runAgentEventStream(options: {
  core: AgentCore;
  input: AgentRunInput;
  signal: AbortSignal;
  runId: string;
  manager: RunManager;
  onEvent(event: AgentEvent): void;
  onEnd(): Promise<void>;
}): Promise<void> {
  let failure: unknown;
  try {
    for await (const event of options.core.run(options.input, {
      signal: options.signal,
    })) {
      const published = options.manager.publishEvent(options.runId, event);
      if (!published) {
        break;
      }
      options.onEvent(published);
    }
  } catch (error) {
    failure = error;
  } finally {
    try {
      await options.onEnd();
    } finally {
      options.manager.finishEvents(options.runId, failure);
      options.manager.complete(options.runId);
    }
  }
}

export function createSseResponse(options: {
  manager: RunManager;
  runId: string;
}): Response {
  const run = options.manager.get(options.runId);
  const encoder = new TextEncoder();
  let cleanup: () => void = () => undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!run) {
        controller.close();
        return;
      }
      let closed = false;
      let unsubscribe: () => void = () => undefined;
      let unsubscribeClose: () => void = () => undefined;
      cleanup = () => {
        unsubscribe();
        unsubscribeClose();
      };
      const write = (entry: { sequence: number; sse: string }) => {
        if (closed) return;
        controller.enqueue(encoder.encode(entry.sse));
      };
      for (const entry of run.journal.replay()) {
        write(entry);
      }
      unsubscribe = run.journal.subscribe(write);
      unsubscribeClose = run.journal.subscribeClose((error) => {
        if (closed) return;
        closed = true;
        cleanup();
        if (error === undefined) {
          controller.close();
        } else {
          controller.error(error);
        }
      });
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(
    body,
    {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-CraftingTable-Run-Id": options.runId,
      },
    },
  );
}

