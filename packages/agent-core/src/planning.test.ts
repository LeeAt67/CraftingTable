import { describe, expect, it } from "vitest";
import { toModelToolDefinition } from "./context";
import {
  SUBMIT_PLAN_TOOL_NAME,
  advancePlanSnapshot,
  convergePlanSnapshot,
  createInitialPlanSnapshot,
  createSubmitPlanTool,
  parseSubmitPlanArguments,
  planExecutionContext,
} from "./planning";

describe("agent planning", () => {
  it("exposes a flat submit_plan schema without model-controlled status", () => {
    const modelTool = toModelToolDefinition(createSubmitPlanTool());
    const serialized = JSON.stringify(modelTool.inputSchema);

    expect(modelTool.name).toBe(SUBMIT_PLAN_TOOL_NAME);
    expect(serialized).not.toContain("anyOf");
    expect(serialized).not.toContain("oneOf");
    expect(serialized).not.toContain("default");
    expect(serialized).not.toContain("status");
    expect(modelTool.inputSchema).toMatchObject({
      type: "object",
      required: ["explanation", "steps"],
      additionalProperties: false,
      properties: {
        explanation: { type: "string" },
        steps: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "title"],
            additionalProperties: false,
            properties: {
              id: { type: "string" },
              title: { type: "string" },
            },
          },
        },
      },
    });
  });

  it("parses and normalizes a valid plan while rejecting duplicate ids", () => {
    expect(
      parseSubmitPlanArguments({
        explanation: " 先查资料再整理结论 ",
        steps: [
          { id: " research ", title: " 检索资料 " },
          { id: "summarize", title: "整理结论" },
        ],
      }),
    ).toEqual({
      ok: true,
      explanation: "先查资料再整理结论",
      steps: [
        { id: "research", title: "检索资料" },
        { id: "summarize", title: "整理结论" },
      ],
    });

    expect(
      parseSubmitPlanArguments({
        explanation: "重复步骤",
        steps: [
          { id: "same", title: "步骤一" },
          { id: "same", title: "步骤二" },
        ],
      }),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("duplicate"),
    });
  });

  it("starts with the first step in progress and advances one step at a time", () => {
    const initial = createInitialPlanSnapshot({
      planId: "plan-1",
      explanation: "分两步完成",
      steps: [
        { id: "one", title: "第一步" },
        { id: "two", title: "第二步" },
      ],
    });

    expect(initial).toEqual({
      planId: "plan-1",
      revision: 1,
      explanation: "分两步完成",
      steps: [
        { id: "one", title: "第一步", status: "in_progress" },
        { id: "two", title: "第二步", status: "pending" },
      ],
    });

    const next = advancePlanSnapshot(initial);
    expect(next).toEqual({
      planId: "plan-1",
      revision: 2,
      explanation: "分两步完成",
      steps: [
        { id: "one", title: "第一步", status: "completed" },
        { id: "two", title: "第二步", status: "in_progress" },
      ],
    });
    expect(advancePlanSnapshot(next).steps).toEqual([
      { id: "one", title: "第一步", status: "completed" },
      { id: "two", title: "第二步", status: "completed" },
    ]);
    expect(advancePlanSnapshot(next).revision).toBe(3);
  });

  it("converges unfinished steps on failure or cancellation without changing completed steps", () => {
    const initial = createInitialPlanSnapshot({
      planId: "plan-2",
      explanation: "分三步完成",
      steps: [
        { id: "one", title: "第一步" },
        { id: "two", title: "第二步" },
        { id: "three", title: "第三步" },
      ],
    });
    const second = advancePlanSnapshot(initial);

    expect(convergePlanSnapshot(second, "failed").steps).toEqual([
      { id: "one", title: "第一步", status: "completed" },
      { id: "two", title: "第二步", status: "failed" },
      { id: "three", title: "第三步", status: "skipped" },
    ]);
    expect(convergePlanSnapshot(second, "cancelled").steps).toEqual([
      { id: "one", title: "第一步", status: "completed" },
      { id: "two", title: "第二步", status: "skipped" },
      { id: "three", title: "第三步", status: "skipped" },
    ]);
  });

  it("describes the active step as execution context data", () => {
    const plan = createInitialPlanSnapshot({
      planId: "plan-3",
      explanation: "检查数据",
      steps: [{ id: "inspect", title: "检查数据" }],
    });

    expect(planExecutionContext(plan)).toContain("plan-3");
    expect(planExecutionContext(plan)).toContain('"title":"检查数据"');
    expect(planExecutionContext(plan)).toContain("in_progress");
  });
});
