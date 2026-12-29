// @vitest-environment node

import type { EvalCase } from "./types";
import { agentHarnessV1 } from "./cases";
import { describe, expect, it } from "vitest";
import { runEvalCase } from "./runner";
import {
  createScriptedModel,
  textEvents,
  toolCallEvents,
} from "../test/helpers";

function suiteCase(id: string): EvalCase {
  const item = agentHarnessV1.cases.find((candidate) => candidate.id === id);
  if (!item) {
    throw new Error(`Missing suite case: ${id}`);
  }
  return item;
}

describe("eval runner", () => {
  it("runs a no-tool answer and captures the final text", async () => {
    const model = createScriptedModel([
      { events: textEvents("你好，我是 CraftingTable Agent。") },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("schema.chat-no-tool"),
      model,
    });

    expect(result.terminalStatus).toBe("completed");
    expect(result.finalText).toContain("CraftingTable Agent");
    expect(result.steps).toHaveLength(1);
    expect(result.modelCalls).toHaveLength(1);
  });

  it("answers ask_question automatically and preserves raw arguments", async () => {
    const model = createScriptedModel([
      {
        events: toolCallEvents("ask-1", "ask_question", {
          type: "single_select",
          question: "现在执行还是稍后执行？",
          options: [
            { id: "now", label: "现在执行" },
            { id: "later", label: "稍后执行" },
          ],
          allowCustom: true,
        }),
      },
      { events: textEvents("已按你的选择记录为现在执行。") },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("interaction.ask.single-select"),
      model,
    });

    expect(result.terminalStatus).toBe("completed");
    expect(result.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "question",
          action: "answer_question",
          accepted: true,
          status: "answered",
        }),
      ]),
    );
    expect(result.toolInvocations[0]?.result).toMatchObject({
      status: "answered",
    });
    expect(result.modelCalls[0]?.events[0]).toMatchObject({
      type: "tool-call",
      arguments: {
        allowCustom: true,
        options: expect.any(Array),
      },
    });
  });

  it("auto-submits render_ui forms with schema-valid values", async () => {
    const model = createScriptedModel([
      {
        events: toolCallEvents("ui-1", "render_ui", {
          version: "1",
          mode: "form",
          title: "新建任务",
          fields: [
            {
              type: "text",
              id: "name",
              label: "任务名称",
              required: true,
            },
          ],
        }),
      },
      { events: textEvents("已收到任务名称。") },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("interaction.ui.form-submit"),
      model,
    });

    expect(result.terminalStatus).toBe("completed");
    expect(result.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "ui",
          action: "submit_ui",
          accepted: true,
          status: "submitted",
        }),
      ]),
    );
    expect(result.toolInvocations[0]?.result).toMatchObject({
      status: "submitted",
      fields: [expect.objectContaining({ id: "name" })],
    });
  });

  it("records displayed render_ui output without waiting for input", async () => {
    const model = createScriptedModel([
      {
        events: toolCallEvents("ui-display", "render_ui", {
          version: "1",
          mode: "display",
          title: "5月与6月",
          blocks: [
            {
              kind: "metric",
              id: "revenue",
              metrics: [
                { id: "total", label: "收入", value: "100" },
              ],
            },
          ],
        }),
      },
      { events: textEvents("已展示。") },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("interaction.ui.display-tabs"),
      model,
    });

    expect(result.terminalStatus).toBe("completed");
    expect(result.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "display",
          accepted: true,
          status: "displayed",
        }),
      ]),
    );
  });

  it("cancels a Run while ask_question is waiting", async () => {
    const model = createScriptedModel([
      {
        events: toolCallEvents("ask-cancel", "ask_question", {
          type: "single_select",
          question: "是否继续？",
          options: [
            { id: "yes", label: "继续" },
            { id: "no", label: "停止" },
          ],
          allowCustom: false,
        }),
      },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("recovery.cancel-while-asking"),
      model,
    });

    expect(result.terminalStatus).toBe("cancelled");
    expect(result.error?.code).toBe("RUNTIME_CANCELLED");
  });

  it("keeps duplicate submissions idempotent and rejects conflicts", async () => {
    const askArgs = {
      type: "single_select",
      question: "请选择",
      options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
      allowCustom: false,
    };
    const duplicate = await runEvalCase({
      evalCase: suiteCase("recovery.duplicate-submit-idempotent"),
      model: createScriptedModel([
        { events: toolCallEvents("ask-dup", "ask_question", askArgs) },
        { events: textEvents("完成") },
      ]),
    });
    expect(duplicate.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "duplicate_submit",
          accepted: true,
        }),
      ]),
    );
    expect(
      duplicate.interactions.find(
        (item) => item.action === "answer_question",
      )?.result,
    ).toMatchObject({ status: "answered" });
    expect(
      duplicate.interactions.find(
        (item) => item.action === "duplicate_submit",
      )?.result,
    ).toBeUndefined();

    const conflict = await runEvalCase({
      evalCase: suiteCase("recovery.conflict-submit"),
      model: createScriptedModel([
        { events: toolCallEvents("ask-conflict", "ask_question", askArgs) },
        { events: textEvents("完成") },
      ]),
    });
    expect(conflict.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "conflict_submit",
          accepted: false,
          errorCode: "AGENT_QUESTION_ALREADY_ANSWERED",
        }),
      ]),
    );
    expect(
      conflict.interactions.find((item) => item.action === "answer_question")
        ?.result,
    ).toMatchObject({ status: "answered" });
    expect(
      conflict.interactions.find((item) => item.action === "conflict_submit")
        ?.result,
    ).toBeUndefined();
  });

  it("rejects submissions against a cleared Run", async () => {
    const result = await runEvalCase({
      evalCase: suiteCase("recovery.stale-run-submit"),
      model: createScriptedModel([
        {
          events: toolCallEvents("ask-stale", "ask_question", {
            type: "single_select",
            question: "请选择",
            options: [
              { id: "a", label: "A" },
              { id: "b", label: "B" },
            ],
            allowCustom: false,
          }),
        },
        { events: textEvents("完成") },
      ]),
    });

    expect(result.interactions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "stale_submit",
          accepted: false,
          errorCode: "AGENT_QUESTION_NOT_FOUND",
        }),
      ]),
    );
  });

  it("auto-fills all seven form field types with normalized values", async () => {
    const evalCase: EvalCase = {
      id: "test.all-form-fields",
      title: "all form fields",
      group: "interaction",
      split: "holdout",
      gate: "trend",
      origin: "contract",
      userMessage: "填写全部字段",
      environment: {
        fixture: "today-empty",
        userActions: [{ type: "submit_ui", values: "auto" }],
      },
      expect: { terminal: "completed" },
    };
    const result = await runEvalCase({
      evalCase,
      model: createScriptedModel([
        {
          events: toolCallEvents("form-all", "render_ui", {
            version: "1",
            mode: "form",
            title: "全部字段",
            fields: [
              {
                type: "text",
                id: "name",
                label: "名称",
                required: true,
                minLength: 2,
                maxLength: 10,
              },
              {
                type: "textarea",
                id: "notes",
                label: "备注",
              },
              {
                type: "number",
                id: "count",
                label: "数量",
                min: 2,
                max: 5,
              },
              {
                type: "date",
                id: "due",
                label: "日期",
              },
              {
                type: "select",
                id: "priority",
                label: "优先级",
                options: [
                  { id: "high", label: "高" },
                  { id: "low", label: "低" },
                ],
              },
              {
                type: "multiselect",
                id: "tags",
                label: "标签",
                required: true,
                options: [
                  { id: "a", label: "甲" },
                  { id: "b", label: "乙" },
                ],
              },
              {
                type: "toggle",
                id: "remind",
                label: "提醒",
              },
            ],
          }),
        },
        { events: textEvents("表单已收到") },
      ]),
    });

    const submitted = result.toolInvocations[0]?.result as {
      fields?: Array<{ id: string; value: string }>;
    };
    expect(Object.fromEntries((submitted.fields ?? []).map((item) => [item.id, item.value]))).toEqual({
      name: "自动填写",
      notes: "自动填写",
      count: "2",
      due: "2026-12-23",
      priority: "高",
      tags: "甲",
      remind: "否",
    });
  });

  it("runs model retries through the real core retry policy", async () => {
    const model = createScriptedModel([
      { events: textEvents("重试后成功") },
    ]);

    const result = await runEvalCase({
      evalCase: suiteCase("fault.provider-rate-limit-recovery"),
      model,
    });

    expect(result.terminalStatus).toBe("completed");
    expect(result.modelCalls).toHaveLength(2);
    expect(result.modelCalls[0]?.error?.code).toBe("MODEL_RATE_LIMITED");
    expect(result.finalText).toContain("重试后成功");
  });
});
