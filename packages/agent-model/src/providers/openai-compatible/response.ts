import { z } from "zod";
import { parseSseResponse } from "@craftingtable/agent-sse";
import { ModelError } from "../../errors";
import type { ModelCallOptions, ModelEvent } from "../../types";
import {
  OpenAIToolCallAccumulator,
  parseToolCallFragments,
} from "./tool-calls";

const usageSchema = z
  .object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative().optional(),
    completion_tokens_details: z
      .object({
        reasoning_tokens: z.number().int().nonnegative().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const chunkSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            index: z.number().int().nonnegative().optional(),
            delta: z.record(z.unknown()).nullable().optional(),
            finish_reason: z.string().min(1).nullable().optional(),
          })
          .passthrough(),
      )
      .optional(),
    usage: usageSchema.nullable().optional(),
    error: z
      .object({
        message: z.string().optional(),
        code: z.union([z.string(), z.number()]).optional(),
        type: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export async function* normalizeOpenAICompatibleStream(
  response: Response,
  options: ModelCallOptions,
): AsyncIterable<ModelEvent> {
  const toolCalls = new OpenAIToolCallAccumulator();
  let finishReason: string | undefined;
  let receivedDone = false;

  for await (const message of parseSseResponse(response, {
    signal: options.signal,
    maxBufferSize: options.maxBufferSize,
    idleTimeoutMs: options.idleTimeoutMs,
  })) {
    const data = message.data.trim();
    if (data === "[DONE]") {
      receivedDone = true;
      break;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch (error) {
      throw new ModelError(
        "MODEL_INVALID_RESPONSE",
        "Provider returned an invalid JSON chunk",
        { cause: error },
      );
    }

    const parsed = chunkSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ModelError(
        "MODEL_INVALID_RESPONSE",
        "Provider returned a malformed streaming chunk",
        { cause: parsed.error },
      );
    }
    const chunk = parsed.data;

    if (chunk.error) {
      throw new ModelError(
        "MODEL_PROVIDER_ERROR",
        chunk.error.message ?? "The model provider returned an error",
        {
          providerCode:
            chunk.error.code === undefined
              ? chunk.error.type
              : String(chunk.error.code),
        },
      );
    }

    const choice = chunk.choices?.[0];
    if (choice?.delta) {
      const text = extractContent(choice.delta.content);
      if (text) {
        yield { type: "text-delta", text };
      }

      const reasoning = extractContent(
        choice.delta.reasoning_content ?? choice.delta.reasoning,
      );
      if (reasoning) {
        yield { type: "reasoning-delta", text: reasoning };
      }

      toolCalls.add(parseToolCallFragments(choice.delta.tool_calls));
    }
    if (choice?.finish_reason) {
      finishReason = choice.finish_reason;
    }
    if (chunk.usage) {
      yield {
        type: "usage",
        inputTokens: chunk.usage.prompt_tokens,
        outputTokens: chunk.usage.completion_tokens,
        ...(chunk.usage.total_tokens === undefined
          ? {}
          : { totalTokens: chunk.usage.total_tokens }),
        ...(chunk.usage.completion_tokens_details?.reasoning_tokens ===
        undefined
          ? {}
          : {
              reasoningTokens:
                chunk.usage.completion_tokens_details.reasoning_tokens,
            }),
      };
    }
  }

  if (!receivedDone && finishReason === undefined) {
    throw new ModelError(
      "MODEL_STREAM_INTERRUPTED",
      "Provider stream ended before a finish reason or [DONE] marker",
      { retryable: true },
    );
  }

  for (const toolCall of toolCalls.finish()) {
    yield { type: "tool-call", ...toolCall };
  }
  yield {
    type: "finish",
    finishReason: finishReason ?? "stop",
  };
}

function extractContent(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (!Array.isArray(value)) {
    return undefined;
  }

  const parts = value
    .map((part) => {
      if (typeof part === "string") {
        return part;
      }
      if (
        typeof part === "object" &&
        part !== null &&
        "text" in part &&
        typeof part.text === "string"
      ) {
        return part.text;
      }
      return "";
    })
    .filter(Boolean);

  return parts.length > 0 ? parts.join("") : undefined;
}
