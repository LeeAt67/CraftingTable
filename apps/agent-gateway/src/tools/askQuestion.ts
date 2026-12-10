import { ASK_QUESTION_TOOL_NAME } from "@craftingtable/agent-core";
import { defineTool } from "@craftingtable/agent-tools";
import type { ZodType } from "zod";
import type { QuestionBroker } from "../questions/broker";
import {
  askQuestionInputSchema,
  type AskQuestionInput,
} from "../questions/schema";

export function createAskQuestionTool(broker: QuestionBroker) {
  return defineTool<AskQuestionInput>({
    name: ASK_QUESTION_TOOL_NAME,
    version: "1.0.0",
    description:
      "Ask the user exactly one blocking question and wait for the answer or skip.",
    inputSchema: askQuestionInputSchema as unknown as ZodType<AskQuestionInput>,
    timeoutMs: null,
    sideEffect: false,
    idempotent: false,
    execute: (input, context, signal) => {
      if (
        !context.sessionId ||
        !context.invocationId ||
        !context.providerCallId
      ) {
        throw new Error("ask_question requires invocation context");
      }
      return broker.wait(
        {
          sessionId: context.sessionId,
          runId: context.runId,
          invocationId: context.invocationId,
          providerCallId: context.providerCallId,
          question: input,
        },
        signal,
      );
    },
  });
}
