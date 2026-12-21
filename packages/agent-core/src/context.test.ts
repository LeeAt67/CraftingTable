import { generativeUiInputSchema } from "@craftingtable/agent-protocol";
import { defineTool } from "@craftingtable/agent-tools";
import { describe, expect, it } from "vitest";
import { buildModelToolList, toModelToolDefinition } from "./context";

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

  it("does not mark optional default fields as required through ZodDefault", () => {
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
    const required = (definition.inputSchema as { required?: string[] })
      .required;

    expect(required).toEqual(["version", "mode", "title"]);
    expect(JSON.stringify(definition.inputSchema)).not.toContain("ZodDefault");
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
