import { RENDER_UI_TOOL_NAME } from "@craftingtable/agent-core";
import {
  generativeUiInputSchema,
  type GenerativeUiInput,
} from "@craftingtable/agent-protocol";
import { defineTool } from "@craftingtable/agent-tools";
import type { ZodType } from "zod";
import type { UiBroker } from "./ui-broker";

export { RENDER_UI_TOOL_NAME };

export function createRenderUiTool(broker: UiBroker) {
  return defineTool<GenerativeUiInput>({
    name: RENDER_UI_TOOL_NAME,
    version: "1.0.0",
    description:
      "Render one declarative CraftingTable UI inside the assistant message. " +
      "mode=display requires blocks and may include actions; " +
      "mode=form requires fields, and form mode must omit blocks and actions. " +
      "Supported blocks: text, metric, list, comparison, bar_chart, quiz, tabs. " +
      "Use only the matching content property: text uses text; " +
      "metric uses metrics; list and comparison use items; " +
      "bar_chart uses points; quiz uses options; tabs uses views. " +
      "Use tabs when complete views should switch locally without a new model turn. " +
      "Each tabs view supports only text, metrics, items, or points; " +
      "put quiz blocks and their options outside tabs. " +
      "quiz requires exactly one option with isCorrect=true. " +
      "Use form mode only when the Agent must receive the submitted values. " +
      "Never return HTML, CSS, JavaScript, URLs, images, or arbitrary component names.",
    inputSchema: generativeUiInputSchema as unknown as ZodType<GenerativeUiInput>,
    timeoutMs: null,
    sideEffect: false,
    idempotent: false,
    execute: (input, context, signal) => {
      if (input.mode === "display") {
        return { status: "displayed" };
      }
      if (
        !context.sessionId ||
        !context.invocationId ||
        !context.providerCallId
      ) {
        throw new Error("render_ui form mode requires invocation context");
      }
      return broker.wait(
        {
          sessionId: context.sessionId,
          runId: context.runId,
          invocationId: context.invocationId,
          providerCallId: context.providerCallId,
          input,
        },
        signal,
      );
    },
  });
}
