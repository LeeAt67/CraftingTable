import { z } from "zod";

export const agentProtocolErrorCodes = [
  "PROTOCOL_INVALID_PART",
  "PROTOCOL_INVALID_PRODUCT_PART",
  "PROTOCOL_INVALID_METADATA",
  "PROTOCOL_INVALID_EVENT",
] as const;

export const agentErrorKinds = [
  "protocol",
  "model",
  "runtime",
  "skill",
  "tool",
  "transport",
  "persistence",
] as const;

export const AgentErrorSchema = z.object({
  code: z.string().min(1),
  kind: z.enum(agentErrorKinds),
  message: z.string(),
  retryable: z.boolean(),
  requestId: z.string().min(1).optional(),
  details: z.record(z.unknown()).optional(),
});

export type AgentError = z.infer<typeof AgentErrorSchema>;

export const AgentProtocolErrorSchema = z.object({
  code: z.enum(agentProtocolErrorCodes),
  kind: z.literal("protocol"),
  message: z.string(),
  retryable: z.literal(false),
  requestId: z.string().optional(),
  details: z.record(z.unknown()).optional(),
});

export type AgentProtocolError = z.infer<typeof AgentProtocolErrorSchema>;

export function invalidProductPart(
  message: string,
  details?: Record<string, unknown>,
): AgentProtocolError {
  return {
    code: "PROTOCOL_INVALID_PRODUCT_PART",
    kind: "protocol",
    message,
    retryable: false,
    ...(details ? { details } : {}),
  };
}
