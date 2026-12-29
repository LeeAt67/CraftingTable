import { generativeUiInputSchema } from "@craftingtable/agent-protocol";
import { defineTool } from "@craftingtable/agent-tools";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ModelToolSchemaError,
  buildModelMessages,
  buildModelToolList,
  toModelToolDefinition,
} from "./context";

describe("buildModelMessages", () => {
  it("inserts systemContext after activated skills and before history", () => {
    const messages = buildModelMessages({
      instructions: "base instructions",
      systemContext: "untrusted memory data",
      activeSkills: [
        {
          name: "today",
          version: "1.0.0",
          title: "Today",
          description: "Today tools",
          instructions: "skill instructions",
          allowedTools: ["today_search"],
          enabled: true,
        },
      ],
      history: [
        { role: "user", content: "earlier question" },
        { role: "assistant", content: "earlier answer" },
      ],
      userMessage: "current question",
      conversation: [],
    });

    expect(messages).toEqual([
      { role: "system", content: "base instructions" },
      {
        role: "system",
        content: "Activated Skill: today@1.0.0\nskill instructions",
      },
      { role: "system", content: "untrusted memory data" },
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
      { role: "user", content: "current question" },
    ]);
  });
});

describe("buildModelToolList", () => {
  it("does not expose the legacy skill tool name", () => {
    const tools = buildModelToolList({
      tools: [],
      exposedNames: ["skill_load"],
      skillNames: ["today", "calendar"],
    });

    expect(tools).toEqual([]);
  });

  it("creates the standard loadSkill tool with registered names", () => {
    const [tool] = buildModelToolList({
      tools: [],
      exposedNames: ["loadSkill"],
      skillNames: ["today", "calendar"],
    });

    expect(tool).toMatchObject({
      name: "loadSkill",
      inputSchema: {
        properties: {
          name: {
            type: "string",
            enum: ["calendar", "today"],
          },
        },
        required: ["name"],
        additionalProperties: false,
      },
    });
  });

  it("emits a flat object schema for render_ui without union keywords", () => {
    const tool = defineTool({
      name: "render_ui",
      version: "1.0.0",
      description: "Render declarative UI.",
      inputSchema: generativeUiInputSchema,
      sideEffect: false,
      idempotent: false,
      execute: () => ({ status: "displayed" }),
    });
    const definition = toModelToolDefinition(tool);

    expect(definition.inputSchema).toMatchObject({ type: "object" });
    expect(JSON.stringify(definition.inputSchema)).not.toContain("anyOf");
    expect(JSON.stringify(definition.inputSchema)).not.toContain("oneOf");
  });

  it("does not mark ZodDefault fields as required", () => {
    const tool = defineTool({
      name: "defaults_tool",
      version: "1.0.0",
      description: "Has an optional default.",
      inputSchema: z.object({
        query: z.string(),
        allowCustom: z.boolean().default(true),
      }),
      sideEffect: false,
      idempotent: false,
      execute: () => ({ ok: true }),
    });
    const definition = toModelToolDefinition(tool);
    const required = (definition.inputSchema as { required?: string[] })
      .required;

    expect(required).toEqual(["query"]);
    expect(JSON.stringify(definition.inputSchema)).not.toContain("ZodDefault");
  });

  it("throws when a model schema contains an unsupported Zod type", () => {
    const tool = defineTool({
      name: "record_tool",
      version: "1.0.0",
      description: "Contains an unsupported record input.",
      inputSchema: z.object({
        payload: z.record(z.unknown()),
      }),
      sideEffect: false,
      idempotent: false,
      execute: () => ({ ok: true }),
    });

    expect(() => toModelToolDefinition(tool)).toThrow(
      ModelToolSchemaError,
    );
    try {
      toModelToolDefinition(tool);
    } catch (error) {
      expect(error).toMatchObject({
        toolName: "record_tool",
        path: "inputSchema.properties.payload",
        zodType: "ZodRecord",
      });
    }
  });

  it("rejects union keywords in the conservative model schema dialect", () => {
    const tool = defineTool({
      name: "union_tool",
      version: "1.0.0",
      description: "Contains a union input.",
      inputSchema: z.object({
        value: z.union([z.string(), z.number()]),
      }),
      sideEffect: false,
      idempotent: false,
      execute: () => ({ ok: true }),
    });

    expect(() => toModelToolDefinition(tool)).toThrow(
      ModelToolSchemaError,
    );
    try {
      toModelToolDefinition(tool);
    } catch (error) {
      expect(error).toMatchObject({
        toolName: "union_tool",
        path: "inputSchema.properties.value",
      });
      expect((error as Error).message).toContain("anyOf");
    }
  });

  it("preserves render_ui field descriptions without adding union keywords", () => {
    const tool = defineTool({
      name: "render_ui",
      version: "1.0.0",
      description: "Render declarative UI.",
      inputSchema: generativeUiInputSchema,
      sideEffect: false,
      idempotent: false,
      execute: () => ({ status: "displayed" }),
    });
    const definition = toModelToolDefinition(tool);
    const serialized = JSON.stringify(definition.inputSchema);

    expect(serialized).toContain(
      "Each tabs view supports only text, metrics, items, or points",
    );
    expect(serialized).toContain(
      "form mode must omit blocks and actions",
    );
    expect(serialized).toContain(
      "Comparison blocks use items only",
    );
    expect(serialized).toContain(
      "Quiz options are allowed only on quiz blocks",
    );
    expect(serialized).not.toContain("anyOf");
    expect(serialized).not.toContain("oneOf");
  });
});
