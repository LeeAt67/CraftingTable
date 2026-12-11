import {
  normalizeToolInput,
  toModelToolDefinition,
} from "@craftingtable/agent-core";
import {
  createOpenAICompatibleModel,
  type ModelEvent,
} from "@craftingtable/agent-model";
import { describe, expect, it } from "vitest";
import { QuestionBroker } from "../questions/broker";
import { askQuestionInputSchema } from "../questions/schema";
import { createAskQuestionTool } from "../tools/askQuestion";

const baseURL =
  process.env.CRAFTINGTABLE_AGENT_BASE_URL?.trim() ??
  process.env.AGENT_API_BASE_URL?.trim();
const apiKey =
  process.env.CRAFTINGTABLE_AGENT_API_KEY?.trim() ??
  process.env.AGENT_API_KEY?.trim();
const modelId =
  process.env.CRAFTINGTABLE_AGENT_MODEL?.trim() ??
  process.env.AGENT_MODEL?.trim();
const configured = Boolean(baseURL && apiKey && modelId);

describe.runIf(configured)("real MiMo ask_question contract", () => {
  it(
    "generates a schema-valid ask_question tool call",
    async () => {
      const model = createOpenAICompatibleModel({
        baseURL: baseURL!,
        apiKey: apiKey!,
        modelId: modelId!,
      });
      const tool = createAskQuestionTool(new QuestionBroker());
      const events: ModelEvent[] = [];

      for await (const event of model.stream(
        {
          messages: [
            {
              role: "system",
              content:
                "You must call ask_question exactly once. Ask a single-select question with two options and allow a custom answer.",
            },
            {
              role: "user",
              content: "让我选择现在执行还是稍后执行。",
            },
          ],
          tools: [toModelToolDefinition(tool)],
          toolChoice: "required",
        },
        {
          signal: new AbortController().signal,
          idleTimeoutMs: 60_000,
        },
      )) {
        events.push(event);
      }

      const toolCall = events.find(
        (event) => event.type === "tool-call",
      );
      expect(toolCall).toBeDefined();
      if (!toolCall || toolCall.type !== "tool-call") {
        return;
      }

      const normalized = normalizeToolInput({
        schema: askQuestionInputSchema,
        value: toolCall.arguments,
      });
      expect(normalized.ok).toBe(true);
      expect(
        askQuestionInputSchema.safeParse(normalized.value).success,
      ).toBe(true);
    },
    90_000,
  );
});
