// @vitest-environment node

import { executeTool } from "@craftingtable/agent-tools";
import { describe, expect, it } from "vitest";
import {
  createEvalSkillRegistry,
  createEvalToolRegistry,
} from "./fixtures";

describe("eval Today fixtures", () => {
  it("searches fixture items by date and query", async () => {
    const tools = createEvalToolRegistry({
      fixture: "today-planned",
      tools: ["today_search"],
    });
    const result = await executeTool({
      registry: tools,
      toolName: "today_search",
      input: { date: "2026-12-23", query: "评审" },
      context: { runId: "run-1" },
      signal: new AbortController().signal,
      activeTools: ["today_search"],
    });

    expect(result.isError).toBe(false);
    expect(result.output).toMatchObject({
      date: "2026-12-23",
      count: 1,
    });
  });

  it("returns an empty result for the empty fixture", async () => {
    const tools = createEvalToolRegistry({
      fixture: "today-empty",
      tools: ["today_summary"],
    });
    const result = await executeTool({
      registry: tools,
      toolName: "today_summary",
      input: {},
      context: { runId: "run-1" },
      signal: new AbortController().signal,
      activeTools: ["today_summary"],
    });

    expect(result.isError).toBe(false);
    expect(result.output).toMatchObject({
      count: 0,
      items: [],
    });
  });

  it("applies timeout faults through the real tool executor", async () => {
    const tools = createEvalToolRegistry({
      fixture: "today-planned",
      tools: ["today_summary"],
      faults: [
        {
          kind: "tool_timeout",
          toolName: "today_summary",
          timeoutMs: 5,
          delayMs: 60,
        },
      ],
    });
    const result = await executeTool({
      registry: tools,
      toolName: "today_summary",
      input: {},
      context: { runId: "run-1" },
      signal: new AbortController().signal,
      activeTools: ["today_summary"],
    });

    expect(result.error?.code).toBe("TOOL_TIMEOUT");
  });

  it("turns configured permissions into real permission failures", async () => {
    const tools = createEvalToolRegistry({
      fixture: "today-planned",
      tools: ["today_search"],
      faults: [
        {
          kind: "tool_permission_denied",
          toolName: "today_search",
          permission: "today:read",
        },
      ],
    });
    const result = await executeTool({
      registry: tools,
      toolName: "today_search",
      input: { date: "2026-12-23" },
      context: { runId: "run-1" },
      signal: new AbortController().signal,
      activeTools: ["today_search"],
      grantedPermissions: [],
    });

    expect(result.error?.code).toBe("TOOL_PERMISSION_DENIED");
  });

  it("registers the Today skill against the fixture tools", () => {
    const tools = createEvalToolRegistry({
      fixture: "today-planned",
      tools: ["today_search", "today_get_item", "today_summary"],
    });
    const skills = createEvalSkillRegistry(
      {
        fixture: "today-planned",
        skills: ["today"],
      },
      tools,
    );

    expect(skills.get("today")?.allowedTools).toEqual([
      "today_search",
      "today_get_item",
      "today_summary",
    ]);
  });
});
