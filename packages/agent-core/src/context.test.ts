import { describe, expect, it } from "vitest";
import { buildModelToolList } from "./context";

describe("buildModelToolList", () => {
  it("constrains the legacy skill tool to registered names", () => {
    const [tool] = buildModelToolList({
      tools: [],
      exposedNames: ["skill_load"],
      skillNames: ["today", "calendar"],
    });

    expect(tool).toMatchObject({
      name: "skill_load",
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
