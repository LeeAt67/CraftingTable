import { describe, expect, it } from "vitest";
import type { AgentToolResult } from "@/models/agentContracts";
import {
  askQuestionInput,
  askQuestionResult,
  type AgentQuestionInput,
} from "@/models/agentQuestion";

function toolResult(json: unknown): AgentToolResult {
  return {
    content: [{ type: "json", json }],
    isError: false,
    truncated: false,
    encodedBytes: 0,
  };
}

describe("agent question contracts", () => {
  it("parses and normalizes the Gateway question constraints", () => {
    const parsed = askQuestionInput({
      type: "single_select",
      question: "  什么时候发布？  ",
      placeholder: "  请选择  ",
      options: [
        { id: "now", label: "  立即  ", description: "  现在发布  " },
        { id: "later", label: "稍后" },
      ],
    });

    expect(parsed).toEqual({
      type: "single_select",
      question: "什么时候发布？",
      allowCustom: true,
      placeholder: "请选择",
      options: [
        { id: "now", label: "立即", description: "现在发布" },
        { id: "later", label: "稍后" },
      ],
    });
  });

  it("rejects invalid option and selection constraints", () => {
    const validOptions = [
      { id: "now", label: "立即" },
      { id: "later", label: "稍后" },
    ];
    const invalid = [
      {
        type: "single_select",
        question: "什么时候发布？",
        allowCustom: true,
        options: [{ id: "now", label: "立即" }],
      },
      {
        type: "multi_select",
        question: "选择渠道",
        allowCustom: true,
        options: [
          { id: "invalid id", label: "站内" },
          { id: "mail", label: "邮件" },
        ],
      },
      {
        type: "multi_select",
        question: "选择渠道",
        allowCustom: true,
        options: [
          { id: "web", label: "站内" },
          { id: "mail", label: "站内" },
        ],
      },
      {
        type: "multi_select",
        question: "选择渠道",
        allowCustom: true,
        minSelections: 3,
        maxSelections: 2,
        options: validOptions,
      },
    ];

    for (const value of invalid) {
      expect(askQuestionInput(value)).toBeNull();
    }
  });

  it("drops option-only fields from text questions", () => {
    const value = {
      type: "text",
      question: "补充说明",
      options: [{ id: "now", label: "立即" }],
    };
    expect(askQuestionInput(value)).toEqual({
      type: "text",
      question: "补充说明",
      allowCustom: true,
    });
  });

  it("parses answered and skipped tool results", () => {
    expect(
      askQuestionResult(
        toolResult({
          status: "answered",
          answer: {
            selectedOptionIds: ["now"],
            selectedOptions: [{ id: "now", label: "立即发布" }],
            text: "今天 18:00",
          },
        }),
      ),
    ).toEqual({
      status: "answered",
      answer: {
        selectedOptionIds: ["now"],
        selectedOptions: [{ id: "now", label: "立即发布" }],
        text: "今天 18:00",
      },
    });
    expect(askQuestionResult(toolResult({ status: "skipped" }))).toEqual({
      status: "skipped",
    });
  });

  it("rejects malformed or missing tool results", () => {
    const malformed: unknown = {
      status: "answered",
      answer: { selectedOptionIds: ["now"] },
    };
    const _typeCheck: AgentQuestionInput | null = askQuestionInput(null);

    expect(_typeCheck).toBeNull();
    expect(askQuestionResult(toolResult(malformed))).toBeNull();
    expect(askQuestionResult(null)).toBeNull();
  });
});
