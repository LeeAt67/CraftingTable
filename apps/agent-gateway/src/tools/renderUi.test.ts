import {
  generativeUiInputSchema,
  generativeUiSubmissionRequestSchema,
} from "@craftingtable/agent-protocol";
import { ToolRegistry, executeTool } from "@craftingtable/agent-tools";
import { describe, expect, it } from "vitest";
import { UiBroker } from "../ui/broker";
import { createRenderUiTool } from "./renderUi";

const displayInput = generativeUiInputSchema.parse({
  version: "1",
  mode: "display",
  title: "月度概览",
  blocks: [
    {
      kind: "metric",
      id: "metrics",
      metrics: [{ id: "income", label: "收入", value: "18000" }],
    },
  ],
});

const formInput = generativeUiInputSchema.parse({
  version: "1",
  mode: "form",
  title: "创建周报",
  fields: [
    {
      type: "text",
      id: "topic",
      label: "主题",
      required: true,
    },
  ],
  allowSkip: true,
});

const context = {
  runId: "run-1",
  sessionId: "session-1",
  invocationId: "tool-1",
  providerCallId: "provider-1",
};

function execute(
  input: unknown,
  options: {
    broker?: UiBroker;
    context?: typeof context | { runId: string };
    signal?: AbortSignal;
  } = {},
) {
  return executeTool({
    registry: new ToolRegistry([
      createRenderUiTool(options.broker ?? new UiBroker()),
    ]),
    toolName: "render_ui",
    input,
    context: options.context ?? context,
    signal: options.signal ?? new AbortController().signal,
  });
}

describe("render_ui tool", () => {
  it("documents local tabs as a supported display block", () => {
    const tool = createRenderUiTool(new UiBroker());

    expect(tool.description).toContain("tabs");
    expect(tool.description).toContain("without a new model turn");
  });

  it("documents relational constraints before the first model call", () => {
    const tool = createRenderUiTool(new UiBroker());

    expect(tool.description).toContain(
      "Each tabs view supports only text, metrics, items, or points",
    );
    expect(tool.description).toContain(
      "quiz requires exactly one option with isCorrect=true",
    );
    expect(tool.description).toContain(
      "form mode must omit blocks and actions",
    );
    expect(tool.description).toContain(
      "text uses text; metric uses metrics; list and comparison use items",
    );
    expect(tool.description).toContain(
      "bar_chart uses points; quiz uses options; tabs uses views",
    );
  });

  it("returns displayed immediately for display mode", async () => {
    const execution = await execute(displayInput);

    expect(execution).toMatchObject({
      toolName: "render_ui",
      isError: false,
      output: { status: "displayed" },
    });
  });

  it("waits for a form submission and returns normalized fields", async () => {
    const broker = new UiBroker();
    const execution = execute(formInput, { broker });

    await Promise.resolve();
    broker.submit(
      generativeUiSubmissionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "request-1",
        action: "submit",
        values: { topic: " 周报 " },
      }),
    );

    await expect(execution).resolves.toMatchObject({
      isError: false,
      output: {
        status: "submitted",
        fields: [{ id: "topic", label: "主题", value: "周报" }],
      },
    });
  });

  it("returns skipped for an allowed skip", async () => {
    const broker = new UiBroker();
    const execution = execute(formInput, { broker });

    await Promise.resolve();
    broker.submit(
      generativeUiSubmissionRequestSchema.parse({
        sessionId: "session-1",
        runId: "run-1",
        invocationId: "tool-1",
        clientRequestId: "skip-1",
        action: "skip",
      }),
    );

    await expect(execution).resolves.toMatchObject({
      isError: false,
      output: { status: "skipped" },
    });
  });

  it("rejects form waits without invocation context", async () => {
    const execution = await execute(formInput, {
      context: { runId: "run-1" },
    });

    expect(execution).toMatchObject({
      isError: true,
      error: { code: "TOOL_EXECUTION_FAILED" },
    });
  });

  it("cancels a waiting form when the signal aborts", async () => {
    const controller = new AbortController();
    const execution = execute(formInput, { signal: controller.signal });

    controller.abort(new DOMException("stopped", "AbortError"));

    await expect(execution).resolves.toMatchObject({
      isError: true,
      error: { code: "TOOL_CANCELLED" },
    });
  });
});
