import { describe, expect, it } from "vitest";
import { buildModelToolList } from "./context";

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
});
