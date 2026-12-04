import type { AgentCore, AgentRunInput } from "@craftingtable/agent-core";
import type { AgentEvent } from "@craftingtable/agent-protocol";
import { encodeSseMessage } from "@craftingtable/agent-sse";
import type { RunManager } from "../runs/manager";

const textDecoder = new TextDecoder();

export function createAgentEventStream(options: {
  core: AgentCore;
  input: AgentRunInput;
  signal: AbortSignal;
  runId: string;
  manager: RunManager;
  onEvent(event: AgentEvent): void;
  onEnd(): Promise<void>;
}): ReadableStream<string> {
  return new ReadableStream<string>({
    async start(controller) {
      let failure: unknown;
      try {
        for await (const event of options.core.run(options.input, {
          signal: options.signal,
        })) {
          options.onEvent(event);
          controller.enqueue(
            textDecoder.decode(
              encodeSseMessage({
                event: event.type,
                id: String(event.seq),
                data: JSON.stringify(event),
              }),
            ),
          );
        }
      } catch (error) {
        failure = error;
      } finally {
        try {
          await options.onEnd();
        } finally {
          if (failure === undefined) {
            controller.close();
          } else {
            controller.error(failure);
          }
        }
      }
    },
  });
}

export function createSseResponse(options: {
  manager: RunManager;
  runId: string;
  stream: ReadableStream<string>;
}): Response {
  const [responseStream, journalStream] = options.stream.tee();
  void options.manager
    .consumeSseStream(options.runId, journalStream)
    .finally(() => {
      options.manager.complete(options.runId);
    });
  return new Response(
    responseStream.pipeThrough(new TextEncoderStream()),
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

