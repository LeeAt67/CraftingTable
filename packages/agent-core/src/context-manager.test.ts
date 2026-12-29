import { describe, expect, it } from "vitest";
import type {
  ModelMessage,
  ModelToolDefinition,
} from "@craftingtable/agent-model";
import {
  ContextManager,
  RuntimeContextBudgetError,
  attachContextUsage,
  compressToolMessageContent,
  estimateModelMessageTokens,
  estimateTextTokens,
} from "./context-manager";

const tools: ModelToolDefinition[] = [
  {
    name: "knowledge_search",
    description: "Search saved documents.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

function manager(overrides: Partial<{
  contextWindowTokens: number;
  outputReserveTokens: number;
  safetyMarginTokens: number;
  toolMessageMaxTokens: number;
}> = {}) {
  return new ContextManager({
    contextWindowTokens: 4_000,
    outputReserveTokens: 400,
    safetyMarginTokens: 100,
    toolMessageMaxTokens: 500,
    ...overrides,
  });
}

describe("ContextManager", () => {
  it("keeps the existing request order and content when everything fits", () => {
    const history: ModelMessage[] = [
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
    ];
    const conversation: ModelMessage[] = [
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            providerCallId: "call-1",
            toolName: "knowledge_search",
            arguments: { query: "roadmap" },
          },
        ],
      },
      {
        role: "tool",
        toolCallId: "call-1",
        toolName: "knowledge_search",
        content: JSON.stringify({ result: { items: [{ title: "Roadmap" }] } }),
      },
    ];

    const prepared = manager().prepare({
      stepIndex: 1,
      instructions: "You are CraftingTable.",
      systemContext: "Recalled memory: []",
      activeSkills: [
        {
          name: "knowledge",
          version: "1.0.0",
          title: "Knowledge",
          description: "Search knowledge.",
          instructions: "Cite every source.",
          allowedTools: ["knowledge_search"],
          enabled: true,
        },
      ],
      history,
      userMessage: "current question",
      conversation,
      tools,
    });

    expect(prepared.messages.map((message) => message.role)).toEqual([
      "system",
      "system",
      "system",
      "user",
      "assistant",
      "user",
      "assistant",
      "tool",
    ]);
    expect(prepared.messages[2]).toEqual({
      role: "system",
      content: "Recalled memory: []",
    });
    expect(prepared.messages.at(-1)).toEqual(conversation[1]);
    expect(prepared.snapshot).toMatchObject({
      version: 1,
      estimator: "heuristic-v1",
      stepIndex: 1,
      compressedToolMessages: 0,
      historyUnitsRetained: 1,
      historyUnitsSummarized: 0,
      conversationUnitsRetained: 1,
      conversationUnitsDropped: 0,
    });
  });

  it("fails before a model call when fixed overhead exceeds the input budget", () => {
    expect(() =>
      manager({
        contextWindowTokens: 80,
        outputReserveTokens: 50,
        safetyMarginTokens: 20,
      }).prepare({
        stepIndex: 0,
        instructions: "a long fixed instruction",
        userMessage: "a current user message that cannot fit",
        conversation: [],
        tools,
      }),
    ).toThrowError(RuntimeContextBudgetError);

    try {
      manager({
        contextWindowTokens: 80,
        outputReserveTokens: 50,
        safetyMarginTokens: 20,
      }).prepare({
        stepIndex: 0,
        instructions: "a long fixed instruction",
        userMessage: "a current user message that cannot fit",
        conversation: [],
        tools,
      });
    } catch (error) {
      expect(error).toMatchObject({
        code: "RUNTIME_CONTEXT_BUDGET_EXCEEDED",
        kind: "runtime",
      });
    }
  });

  it("summarizes older history deterministically without changing retained order", () => {
    const history: ModelMessage[] = Array.from({ length: 12 }, (_, index) => [
      { role: "user" as const, content: `Question ${index}: ${"detail ".repeat(12)}` },
      {
        role: "assistant" as const,
        content: `Answer ${index}: ${"explanation ".repeat(12)}`,
      },
    ]).flat();
    const input = {
      stepIndex: 0,
      instructions: "Be concise.",
      history,
      userMessage: "Final question",
      conversation: [],
      tools,
    };
    const bounded = manager({
      contextWindowTokens: 420,
      outputReserveTokens: 50,
      safetyMarginTokens: 20,
    });

    const first = bounded.prepare(input);
    const second = bounded.prepare(input);

    expect(first.snapshot.historyUnitsSummarized).toBeGreaterThan(0);
    expect(first.snapshot.historyUnitsRetained).toBeGreaterThan(0);
    expect(first.messages).toEqual(second.messages);
    const summary = first.messages.find(
      (message) =>
        message.role === "user" &&
        message.content.startsWith("Earlier conversation summary"),
    );
    expect(summary).toBeDefined();
    expect(summary?.content).not.toContain("reasoning");
    expect(first.messages.at(-1)).toEqual({
      role: "user",
      content: "Final question",
    });
    expect(first.snapshot.estimatedInputTokensAfter).toBeLessThanOrEqual(
      first.snapshot.budget.availableInputTokens,
    );
  });

  it("compresses long tool observations while retaining structured metadata", () => {
    const raw = JSON.stringify({
      result: {
        items: [
          {
            title: "Architecture",
            path: "docs/architecture.md",
            snippet: "short snippet",
            content: "long body ".repeat(2_000),
          },
        ],
        coverage: { state: "full" },
        warnings: [],
        lowConfidence: false,
      },
    });

    const compressed = compressToolMessageContent(raw, 260);

    expect(compressed.compressed).toBe(true);
    expect(compressed.content.length).toBeLessThan(raw.length);
    const parsed = JSON.parse(compressed.content) as {
      result: {
        items: Array<{ title: string; path: string; snippet: string }>;
        coverage: { state: string };
        warnings: unknown[];
        lowConfidence: boolean;
      };
    };
    expect(parsed.result.items[0]).toMatchObject({
      title: "Architecture",
      path: "docs/architecture.md",
      snippet: "short snippet",
    });
    expect(parsed.result.coverage).toEqual({ state: "full" });
    expect(parsed.result.warnings).toEqual([]);
    expect(parsed.result.lowConfidence).toBe(false);
    expect(
      estimateModelMessageTokens({
        role: "tool",
        toolCallId: "call-1",
        toolName: "knowledge_search",
        content: compressed.content,
      }),
    ).toBeLessThanOrEqual(280);
  });

  it("never exceeds an extremely small tool-message token budget", () => {
    const samples = [
      "你好世界".repeat(100),
      JSON.stringify({ preview: "你好世界".repeat(100) }),
    ];

    for (const sample of samples) {
      const compressed = compressToolMessageContent(sample, 1);
      expect(compressed.compressed).toBe(true);
      expect(estimateTextTokens(compressed.content)).toBeLessThanOrEqual(1);
    }
  });

  it("keeps an assistant tool-call exchange and all matching tool messages intact", () => {
    const conversation: ModelMessage[] = [
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            providerCallId: "call-1",
            toolName: "knowledge_search",
            arguments: { query: "one" },
          },
          {
            providerCallId: "call-2",
            toolName: "knowledge_search",
            arguments: { query: "two" },
          },
        ],
      },
      {
        role: "tool",
        toolCallId: "call-1",
        toolName: "knowledge_search",
        content: JSON.stringify({ result: { text: "first ".repeat(500) } }),
      },
      {
        role: "tool",
        toolCallId: "call-2",
        toolName: "knowledge_search",
        content: JSON.stringify({ result: { text: "second ".repeat(500) } }),
      },
    ];

    const prepared = manager({
      contextWindowTokens: 520,
      outputReserveTokens: 50,
      safetyMarginTokens: 20,
      toolMessageMaxTokens: 120,
    }).prepare({
      stepIndex: 2,
      userMessage: "finish",
      conversation,
      tools,
    });

    const assistantIndex = prepared.messages.findIndex(
      (message) => message.role === "assistant",
    );
    expect(assistantIndex).toBeGreaterThanOrEqual(0);
    expect(
      prepared.messages.slice(assistantIndex + 1).map((message) => message.role),
    ).toEqual(["tool", "tool"]);
    expect(prepared.snapshot.compressedToolMessages).toBe(2);
  });

  it("attaches real usage without storing request content", () => {
    const prepared = manager().prepare({
      stepIndex: 0,
      userMessage: "hello",
      conversation: [],
      tools: [],
    });
    const snapshot = attachContextUsage(prepared.snapshot, {
      inputTokens: 12,
      outputTokens: 3,
      totalTokens: 15,
    });

    expect(snapshot.usage).toEqual({
      inputTokens: 12,
      outputTokens: 3,
      totalTokens: 15,
    });
    expect(JSON.stringify(snapshot)).not.toContain("hello");
  });
});
