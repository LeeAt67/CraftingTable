import { describe, expect, it } from "vitest";
import { toModelToolDefinition } from "@craftingtable/agent-core";
import {
  ToolRegistry,
  executeTool,
} from "@craftingtable/agent-tools";
import { QuestionBroker } from "../questions/broker";
import { answerQuestionRequestSchema } from "../questions/schema";
import { createAskQuestionTool } from "./askQuestion";

describe("ask_question tool", () => {
  it("exposes every question variant to the model", () => {
    const modelTool = toModelToolDefinition(
      createAskQuestionTool(new QuestionBroker()),
    );

    expect(modelTool.inputSchema).toEqual({
      anyOf: expect.arrayContaining([
        expect.objectContaining({
          properties: expect.objectContaining({
            question: { type: "string" },
            allowCustom: { type: "boolean" },
            type: { const: "text" },
          }),
        }),
        expect.objectContaining({
          properties: expect.objectContaining({
            question: { type: "string" },
            allowCustom: { type: "boolean" },
            type: { const: "single_select" },
            options: {
              type: "array",
              items: expect.objectContaining({
                properties: expect.objectContaining({
                  id: { type: "string" },
                  label: { type: "string" },
                  description: { type: "string" },
                }),
              }),
            },
          }),
        }),
        expect.objectContaining({
          properties: expect.objectContaining({
            question: { type: "string" },
            allowCustom: { type: "boolean" },
            type: { const: "multi_select" },
            options: {
              type: "array",
              items: expect.objectContaining({
                properties: expect.objectContaining({
                  id: { type: "string" },
                  label: { type: "string" },
                  description: { type: "string" },
                }),
              }),
            },
          }),
        }),
      ]),
    });
  });

  it("blocks until the broker resolves the question", async () => {
    const broker = new QuestionBroker();
    const tool = createAskQuestionTool(broker);
    expect(tool).toMatchObject({
      name: "ask_question",
      timeoutMs: null,
      sideEffect: false,
      idempotent: false,
    });
    const execution = executeTool({
      registry: new ToolRegistry([tool]),
      toolName: "ask_question",
      input: {
        question: "选择执行时间",
        type: "single_select",
        options: [
          { id: "now", label: "立即" },
          { id: "later", label: "稍后" },
        ],
      },
      context: {
        runId: "run-1",
        sessionId: "session-1",
        invocationId: "tool-1",
        providerCallId: "provider-1",
      },
      signal: new AbortController().signal,
    });

    await Promise.resolve();
    broker.submit(
      answerQuestionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "answer-1",
        action: "skip",
      }),
    );

    await expect(execution).resolves.toMatchObject({
      output: { status: "skipped" },
    });
  });
});
