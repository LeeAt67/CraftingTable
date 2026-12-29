// @vitest-environment node

import {
  createSubmitPlanModelTool,
  normalizeToolInput,
  parseSubmitPlanArguments,
  toModelToolDefinition,
} from "@craftingtable/agent-core";
import {
  createOpenAICompatibleModel,
  type ModelEvent,
} from "@craftingtable/agent-model";
import {
  generativeUiInputSchema,
  parseGenerativeUiInput,
} from "@craftingtable/agent-protocol";
import { describe, expect, it } from "vitest";
import { QuestionBroker } from "../questions/broker";
import { askQuestionInputSchema } from "../questions/schema";
import { createAskQuestionTool } from "../tools/askQuestion";
import { createRenderUiTool } from "../tools/renderUi";
import { UiBroker } from "../ui/broker";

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

describe.runIf(configured)("real MiMo render_ui contract", () => {
  it(
    "generates native arrays and objects for render_ui",
    async () => {
      const model = createOpenAICompatibleModel({
        baseURL: baseURL!,
        apiKey: apiKey!,
        modelId: modelId!,
      });
      const tool = createRenderUiTool(new UiBroker());
      const events: ModelEvent[] = [];

      for await (const event of model.stream(
        {
          messages: [
            {
              role: "system",
              content:
                "You must call render_ui exactly once in display mode. " +
                "Create a card titled 收入对比 with exactly one tabs block. " +
                "The tabs block must have exactly two views labeled 5月 and 6月. " +
                "Each view must include one metric and two chart points. " +
                "blocks, views, metrics, and points must be native JSON arrays and objects, never JSON-encoded strings.",
            },
            {
              role: "user",
              content: "展示 5 月和 6 月收入，可以在卡片内切换查看。",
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
      console.info(
        "real MiMo render_ui raw arguments:",
        JSON.stringify(toolCall.arguments),
      );

      const argumentsObject = toolCall.arguments as Record<string, unknown>;
      expect(Array.isArray(argumentsObject.blocks)).toBe(true);
      expect(typeof argumentsObject.blocks).not.toBe("string");
      const blocks = argumentsObject.blocks as Array<Record<string, unknown>>;
      expect(blocks[0]?.kind).toBe("tabs");
      expect(Array.isArray(blocks[0]?.views)).toBe(true);
      const views = blocks[0]?.views as Array<Record<string, unknown>>;
      expect(views).toHaveLength(2);
      for (const view of views) {
        expect(Array.isArray(view.metrics)).toBe(true);
        expect(Array.isArray(view.points)).toBe(true);
      }
      expect(parseGenerativeUiInput(toolCall.arguments)).not.toBeNull();
      expect(
        generativeUiInputSchema.safeParse(toolCall.arguments).success,
      ).toBe(true);
    },
    90_000,
  );
});

describe.runIf(configured)("real MiMo submit_plan contract", () => {
  it(
    "generates native arrays and objects for submit_plan",
    async () => {
      const model = createOpenAICompatibleModel({
        baseURL: baseURL!,
        apiKey: apiKey!,
        modelId: modelId!,
      });
      const events: ModelEvent[] = [];

      for await (const event of model.stream(
        {
          messages: [
            {
              role: "system",
              content:
                "You must call submit_plan exactly once for a short task. " +
                "Create 3 ordered steps with clear Chinese titles. " +
                "steps must be a native JSON array and each step must be a native JSON object. " +
                "Return only explanation, step id, and step title; do not include status.",
            },
            {
              role: "user",
              content: "先查看待办，再整理优先级，最后给出今天的执行建议。",
            },
          ],
          tools: [createSubmitPlanModelTool()],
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
      console.info(
        "real MiMo submit_plan raw arguments:",
        JSON.stringify(toolCall.arguments),
      );

      expect(toolCall.toolName).toBe("submit_plan");
      expect(toolCall.arguments).toBeTypeOf("object");
      const argumentsObject = toolCall.arguments as Record<string, unknown>;
      expect(Array.isArray(argumentsObject.steps)).toBe(true);
      expect(typeof argumentsObject.steps).not.toBe("string");
      const steps = argumentsObject.steps as Array<Record<string, unknown>>;
      expect(steps).toHaveLength(3);
      for (const step of steps) {
        expect(step).toBeTypeOf("object");
        expect(Array.isArray(step)).toBe(false);
        expect(step).not.toHaveProperty("status");
      }
      expect(parseSubmitPlanArguments(toolCall.arguments)).toMatchObject({
        ok: true,
      });
    },
    90_000,
  );
});
