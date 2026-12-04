import {
  ToolLoopAgent,
  isStepCount,
  type Agent,
  type AgentCallParameters,
  type AgentStreamParameters,
  type GenerateTextResult,
  type StreamTextResult,
  type ToolSet,
} from "ai";
import { createModelStepLifecycle } from "./lifecycle";
import type {
  AgentContext,
  CreateAgentOptions,
  RunAgent,
} from "./types";

class CraftingTableRunAgent<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
> implements Agent<never, TOOLS, CONTEXT>
{
  readonly version = "agent-v1" as const;
  readonly id: string | undefined;
  readonly tools: TOOLS;

  constructor(
    private readonly agent: ToolLoopAgent<never, TOOLS, CONTEXT>,
    private readonly lifecycle: ReturnType<
      typeof createModelStepLifecycle<TOOLS, CONTEXT>
    >,
  ) {
    this.id = agent.id;
    this.tools = agent.tools;
  }

  generate(
    options: AgentCallParameters<never, TOOLS, CONTEXT>,
  ): Promise<GenerateTextResult<TOOLS, CONTEXT, never>> {
    return this.agent.generate({
      ...options,
      onStepStart: async (event) => {
        await this.lifecycle.start(event);
        await options.onStepStart?.(event);
      },
      onStepEnd: async (event) => {
        await this.lifecycle.complete(event);
        await options.onStepEnd?.(event);
      },
    });
  }

  stream(
    options: AgentStreamParameters<never, TOOLS, CONTEXT>,
  ): Promise<StreamTextResult<TOOLS, CONTEXT, never>> {
    return this.agent.stream({
      ...options,
      onStepStart: async (event) => {
        await this.lifecycle.start(event);
        await options.onStepStart?.(event);
      },
      onStepEnd: async (event) => {
        await this.lifecycle.complete(event);
        await options.onStepEnd?.(event);
      },
    });
  }
}

export function createAgent<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
>(options: CreateAgentOptions<TOOLS, CONTEXT>): RunAgent<TOOLS, CONTEXT> {
  const lifecycle = createModelStepLifecycle<TOOLS, CONTEXT>({
    store: options.store,
    runId: options.context.runId,
    initialModelStepId: options.initialModelStepId,
  });

  const agent = new ToolLoopAgent({
    model: options.model,
    instructions: options.instructions,
    tools: options.tools,
    toolsContext: {} as never,
    stopWhen: isStepCount(options.maxSteps),
    runtimeContext: options.context,
  }) as ToolLoopAgent<never, TOOLS, CONTEXT>;

  return new CraftingTableRunAgent(agent, lifecycle);
}
