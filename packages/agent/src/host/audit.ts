export type ToolAuditEvent =
  | {
      phase: "before";
      runId: string;
      toolName: string;
      arguments: unknown;
    }
  | {
      phase: "after";
      runId: string;
      toolName: string;
      arguments: unknown;
      result: unknown;
      durationMs: number;
    };

export type ToolAuditHook = (
  event: ToolAuditEvent,
) => PromiseLike<void> | void;

export async function beforeToolCall(
  event: Extract<ToolAuditEvent, { phase: "before" }>,
  audit?: ToolAuditHook,
): Promise<void> {
  await audit?.(event);
}

export async function afterToolCall(
  event: Extract<ToolAuditEvent, { phase: "after" }>,
  audit?: ToolAuditHook,
): Promise<void> {
  await audit?.(event);
}
