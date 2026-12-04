import type { Agent, LanguageModel, ToolSet } from "ai";
import type { AgentStore } from "../store/types";

export type AgentContext = {
  runId: string;
} & Record<string, unknown>;

export type SkillDefinition = {
  name: string;
  title: string;
  description: string;
  version: string;
  instructions: string;
  tools: readonly string[];
};

export type CreateAgentOptions<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
> = {
  model: LanguageModel;
  instructions?: string;
  tools: TOOLS;
  skills: readonly SkillDefinition[];
  store?: AgentStore;
  context: CONTEXT;
  initialModelStepId: string;
  maxSteps: number;
};

export type RunAgent<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
> = Agent<never, TOOLS, CONTEXT>;
