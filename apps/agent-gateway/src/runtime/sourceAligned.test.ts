import { describe, expect, it } from "vitest";
import type {
  ModelEvent,
  ModelPort,
  ModelRequest,
} from "@craftingtable/agent-model";
import {
  createAgentCore,
  NoopAgentRunStore,
} from "@craftingtable/agent-core";
import { ToolRegistry } from "@craftingtable/agent-tools";
import { QuestionBroker } from "../questions/broker";
import { answerQuestionRequestSchema } from "../questions/schema";
import { createAskQuestionTool } from "../tools/askQuestion";

function modelWithQuestionCall(): ModelPort & {
  requests: ModelRequest[];
} {
  const requests: ModelRequest[] = [];
  const scripts: ModelEvent[][] = [
    [
      {
        type: "tool-call",
        providerCallId: "question-call",
        toolName: "ask_question",
        arguments: {
          question: "选择执行时间",
          type: "single_select",
          allowCustom: "true",
          options:
            "[{\"id\":\"now\",\"label\":\"立即\"},{\"id\":\"later\",\"label\":\"稍后\"}]",
        },
      },
    ],
    [
      { type: "text-delta", text: "已收到答案。" },
      { type: "finish", finishReason: "stop" },
    ],
  ];
  return {
    provider: "test",
    modelId: "test",
    requests,
    async *stream(request) {
      requests.push(request);
      yield* scripts.shift() ?? [];
    },
  };
}

describe("source-aligned ask_question flow", () => {
  it("emits tool-start with repaired arguments before waiting", async () => {
    const broker = new QuestionBroker();
    const model = modelWithQuestionCall();
    const core = createAgentCore({
      model,
      tools: new ToolRegistry([createAskQuestionTool(broker)]),
      store: new NoopAgentRunStore(),
    });
    const iterator = core.run({
      sessionId: "session-1",
      runId: "run-1",
      userMessage: "问我一个问题",
    })[Symbol.asyncIterator]();

    const seen: string[] = [];
    let submitError: unknown;
    while (true) {
      const next = await iterator.next();
      if (next.done) {
        break;
      }
      seen.push(next.value.type);
      if (next.value.type === "tool-start") {
        expect(next.value.data).toMatchObject({
          toolName: "ask_question",
          arguments: {
            allowCustom: true,
            options: [
              { id: "now", label: "立即" },
              { id: "later", label: "稍后" },
            ],
          },
        });
        const invocationId = (
          next.value.data as { invocationId: string }
        ).invocationId;
        queueMicrotask(() => {
          try {
            broker.submit(
              answerQuestionRequestSchema.parse({
                sessionId: "session-1",
                runId: "run-1",
                invocationId,
                clientRequestId: "answer-1",
                action: "skip",
              }),
            );
          } catch (error) {
            submitError = error;
          }
        });
      }
    }

    expect(submitError).toBeUndefined();
    expect(seen).toEqual([
      "run-start",
      "step-start",
      "tool-start",
      "tool-result",
      "step-finish",
      "step-start",
      "text-start",
      "text-delta",
      "text-end",
      "step-finish",
      "run-finish",
    ]);
  });
});
