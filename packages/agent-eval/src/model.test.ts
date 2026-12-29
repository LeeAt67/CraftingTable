// @vitest-environment node

import { ModelError, collectModelStream } from "@craftingtable/agent-model";
import { describe, expect, it } from "vitest";
import {
  createFaultInjectingModel,
  createRecordingModel,
  MissingModelConfigError,
  resolveModelConfig,
} from "./model";
import { createScriptedModel, textEvents } from "../test/helpers";

describe("eval model configuration", () => {
  it("prefers dedicated variables and hashes the base URL", () => {
    const config = resolveModelConfig({
      CRAFTINGTABLE_AGENT_BASE_URL: "https://example.test/v1",
      CRAFTINGTABLE_AGENT_API_KEY: "secret-key",
      CRAFTINGTABLE_AGENT_MODEL: "mimo-test",
      AGENT_API_BASE_URL: "https://legacy.test/v1",
      AGENT_API_KEY: "legacy-key",
      AGENT_MODEL: "legacy-model",
    });

    expect(config).toMatchObject({
      baseURL: "https://example.test/v1",
      apiKey: "secret-key",
      modelId: "mimo-test",
      provider: "openai-compatible",
    });
    expect(config.baseURLHash).toMatch(/^[a-f0-9]{64}$/);
    expect(config.baseURLHash).not.toContain("example.test");
  });

  it("supports the legacy AGENT_API_* variables", () => {
    const config = resolveModelConfig({
      AGENT_API_BASE_URL: "https://legacy.test/v1",
      AGENT_API_KEY: "legacy-key",
      AGENT_MODEL: "legacy-model",
    });
    expect(config.modelId).toBe("legacy-model");
  });

  it("throws a typed error when configuration is missing", () => {
    expect(() => resolveModelConfig({})).toThrow(MissingModelConfigError);
  });
});

describe("recording and fault-injecting model wrappers", () => {
  it("records raw requests, events and errors", async () => {
    const traces: Parameters<
      NonNullable<Parameters<typeof createRecordingModel>[1]>
    >[0][] = [];
    const base = createScriptedModel([
      {
        events: [
          {
            type: "tool-call",
            providerCallId: "call-1",
            toolName: "render_ui",
            arguments: { blocks: [{ id: "card" }] },
          },
        ],
      },
    ]);
    const model = createRecordingModel(base, (trace) => {
      traces.push(trace);
    });

    await collectModelStream(
      model.stream(
        { messages: [{ role: "user", content: "hi" }] },
        { signal: new AbortController().signal },
      ),
    );

    expect(traces).toHaveLength(1);
    expect(traces[0]?.index).toBe(0);
    expect(traces[0]?.events[0]).toMatchObject({
      type: "tool-call",
      arguments: { blocks: [{ id: "card" }] },
    });
  });

  it("injects retryable rate limits only on selected calls", async () => {
    const base = createScriptedModel([
      { events: textEvents("first") },
      { events: textEvents("second") },
    ]);
    const model = createFaultInjectingModel(base, [
      { kind: "model_rate_limit", callIndexes: [0] },
    ]);

    await expect(
      collectModelStream(
        model.stream(
          { messages: [{ role: "user", content: "hi" }] },
          { signal: new AbortController().signal },
        ),
      ),
    ).rejects.toMatchObject({
      code: "MODEL_RATE_LIMITED",
      retryable: true,
    });

    const result = await collectModelStream(
      model.stream(
        { messages: [{ role: "user", content: "hi" }] },
        { signal: new AbortController().signal },
      ),
    );
    expect(result.text).toBe("first");
  });

  it("interrupts after text has already been yielded", async () => {
    const base = createScriptedModel([
      { events: textEvents("partial answer") },
    ]);
    const model = createFaultInjectingModel(base, [
      { kind: "model_interrupt_after_text", callIndexes: [0] },
    ]);
    const seen: string[] = [];

    await expect(async () => {
      for await (const event of model.stream(
        { messages: [{ role: "user", content: "hi" }] },
        { signal: new AbortController().signal },
      )) {
        if (event.type === "text-delta") {
          seen.push(event.text);
        }
      }
    }).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ModelError &&
        error.code === "MODEL_STREAM_INTERRUPTED",
    );
    expect(seen).toEqual(["partial answer"]);
  });
});
