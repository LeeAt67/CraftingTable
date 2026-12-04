import { z } from "zod";
import { agentRunStatuses } from "./records";

export const AGENT_PROTOCOL_VERSION = "1.0" as const;

export const AgentMessageMetadataSchema = z
  .object({
    sessionId: z.string().min(1),
    runId: z.string().min(1).optional(),
    userMessageId: z.string().min(1).optional(),
    assistantMessageId: z.string().min(1).optional(),
    status: z.enum(agentRunStatuses).optional(),
  })
  .passthrough();

export type AgentMessageMetadata = z.infer<typeof AgentMessageMetadataSchema>;
