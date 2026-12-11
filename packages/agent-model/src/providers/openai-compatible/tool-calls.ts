import { z } from "zod";
import { ModelError } from "../../errors";
import type { ModelToolCall } from "../../types";

const toolCallFragmentSchema = z
  .object({
    index: z.number().int().nonnegative().optional(),
    id: z.string().min(1).nullish(),
    function: z
      .object({
        name: z.string().min(1).nullish(),
        arguments: z
          .union([z.string(), z.record(z.unknown())])
          .nullish(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type OpenAIToolCallFragment = z.infer<
  typeof toolCallFragmentSchema
>;

type ToolCallBuilder = {
  index: number;
  providerCallId?: string;
  toolName?: string;
  argumentsText: string;
};

export class OpenAIToolCallAccumulator {
  private readonly calls = new Map<number, ToolCallBuilder>();

  add(fragments: OpenAIToolCallFragment[]): void {
    fragments.forEach((fragment, position) => {
      const index = fragment.index ?? position;
      const current = this.calls.get(index) ?? {
        index,
        argumentsText: "",
      };

      if (fragment.id) {
        current.providerCallId ??= fragment.id;
      }
      if (fragment.function?.name) {
        if (
          current.toolName === undefined ||
          current.toolName === fragment.function.name
        ) {
          current.toolName = fragment.function.name;
        } else {
          current.toolName += fragment.function.name;
        }
      }
      if (
        fragment.function?.arguments !== undefined &&
        fragment.function.arguments !== null
      ) {
        current.argumentsText +=
          typeof fragment.function.arguments === "string"
            ? fragment.function.arguments
            : JSON.stringify(fragment.function.arguments);
      }

      this.calls.set(index, current);
    });
  }

  finish(): ModelToolCall[] {
    return [...this.calls.values()]
      .sort((left, right) => left.index - right.index)
      .map((call) => {
        if (!call.providerCallId || !call.toolName) {
          throw new ModelError(
            "MODEL_INVALID_RESPONSE",
            "Provider returned an incomplete tool call",
          );
        }

        try {
          return {
            providerCallId: call.providerCallId,
            toolName: call.toolName,
            arguments:
              call.argumentsText.length === 0
                ? {}
                : JSON.parse(call.argumentsText),
          };
        } catch (error) {
          throw new ModelError(
            "MODEL_TOOL_ARGUMENTS_INVALID",
            `Tool call ${call.toolName} returned invalid JSON arguments`,
            { cause: error },
          );
        }
      });
  }
}

export function parseToolCallFragments(
  value: unknown,
): OpenAIToolCallFragment[] {
  if (value === undefined || value === null) {
    return [];
  }

  const parsed = z.array(toolCallFragmentSchema).safeParse(value);
  if (!parsed.success) {
    throw new ModelError(
      "MODEL_INVALID_RESPONSE",
      "Provider returned malformed tool call deltas",
      { cause: parsed.error },
    );
  }
  return parsed.data;
}
