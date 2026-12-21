import {
  parseGenerativeUiToolResult,
  type GenerativeUiInput,
  type GenerativeUiToolResult,
} from "@craftingtable/agent-protocol";
import type { AgentToolPart } from "@/models/agentContracts";

export function generativeUiResultFromPart(
  part: AgentToolPart,
): GenerativeUiToolResult | null {
  for (const content of part.content.result?.content ?? []) {
    if (content.type === "json") {
      const parsed = parseGenerativeUiToolResult(content.json);
      if (parsed) {
        return parsed;
      }
    }
  }
  return null;
}

export function generativeUiSubmissionText(
  input: GenerativeUiInput,
  result: GenerativeUiToolResult,
): string | null {
  if (result.status === "skipped") {
    return `我暂时跳过“${input.title}”表单。`;
  }
  if (result.status !== "submitted") {
    return null;
  }
  const values = (result.fields ?? [])
    .map((field) => `${field.label}：${field.value}`)
    .join("；");
  return values
    ? `请根据以下条件继续处理：${values}。`
    : `我提交了“${input.title}”表单。`;
}
