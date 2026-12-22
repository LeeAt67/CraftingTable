import { describe, expect, it } from "vitest";
import {
  normalizeToolInput,
  toModelToolDefinition,
} from "@craftingtable/agent-core";
import {
  ToolRegistry,
  executeTool,
} from "@craftingtable/agent-tools";
import { QuestionBroker } from "../questions/broker";
import {
  answerQuestionRequestSchema,
  askQuestionInputSchema,
} from "../questions/schema";
import { createAskQuestionTool } from "./askQuestion";

describe("ask_question tool", () => {
  it("repairs MiMo string fields before question validation", () => {
    const normalized = normalizeToolInput({
      schema: askQuestionInputSchema,
      value: {
        question: "这项工作属于哪个方向？",
        type: "single_select",
        allowCustom: "true",
        options:
          "[{\"id\":\"work\",\"label\":\"工作相关\"},{\"id\":\"personal\",\"label\":\"个人事务\"}]",
        maxSelections: "1",
      },
    });

    expect(normalized).toMatchObject({
      ok: true,
      value: {
        question: "这项工作属于哪个方向？",
        type: "single_select",
        allowCustom: true,
        options: [
          { id: "work", label: "工作相关" },
          { id: "personal", label: "个人事务" },
        ],
        maxSelections: 1,
      },
    });
    expect(
      askQuestionInputSchema.safeParse(normalized.value).success,
    ).toBe(true);
  });

  it("exposes one flat model schema with native field types", () => {
    const modelTool = toModelToolDefinition(
      createAskQuestionTool(new QuestionBroker()),
    );

    expect(modelTool.inputSchema).toMatchObject({
      type: "object",
      properties: {
        question: { type: "string" },
        type: {
          type: "string",
          enum: ["text", "single_select", "multi_select"],
        },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              label: { type: "string" },
              description: { type: "string" },
            },
          },
        },
        allowCustom: { type: "boolean" },
        placeholder: { type: "string" },
        minSelections: { type: "number" },
        maxSelections: { type: "number" },
      },
    });
    expect(modelTool.inputSchema).not.toHaveProperty("anyOf");
    expect(
      (modelTool.inputSchema as { required?: string[] }).required,
    ).toEqual(["question", "type"]);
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
