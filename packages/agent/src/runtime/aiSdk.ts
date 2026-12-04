import {
  type ActiveTools,
  ToolLoopAgent,
  isStepCount,
  type Agent,
  type AgentCallParameters,
  type AgentStreamParameters,
  type GenerateTextResult,
  type StreamTextResult,
  type ToolExecutionEndEvent,
  type ToolExecutionStartEvent,
  type ToolSet,
} from "ai";
import {
  RunScopedSkillState,
  createSkillLoadTool,
} from "../host/skill";
import {
  getBusinessToolMetadata,
  governToolForRun,
  mapToolExecutionResult,
  type BusinessToolMetadata,
} from "../tools/wrapper";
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
    private readonly toolLifecycle: ReturnType<
      typeof createToolInvocationLifecycle<TOOLS>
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
      onToolExecutionStart: async (event) => {
        await this.toolLifecycle.start(event);
        await options.onToolExecutionStart?.(event);
      },
      onToolExecutionEnd: async (event) => {
        await this.toolLifecycle.complete(event);
        await options.onToolExecutionEnd?.(event);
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
      onToolExecutionStart: async (event) => {
        await this.toolLifecycle.start(event);
        await options.onToolExecutionStart?.(event);
      },
      onToolExecutionEnd: async (event) => {
        await this.toolLifecycle.complete(event);
        await options.onToolExecutionEnd?.(event);
      },
    });
  }
}

export function createAgent<
  TOOLS extends ToolSet,
  CONTEXT extends AgentContext,
>(options: CreateAgentOptions<TOOLS, CONTEXT>): RunAgent<TOOLS, CONTEXT> {
  const skillState = new RunScopedSkillState({
    skills: options.skills,
    registeredToolNames: new Set(Object.keys(options.tools)),
  });
  const lifecycle = createModelStepLifecycle<TOOLS, CONTEXT>({
    store: options.store,
    runId: options.context.runId,
    initialModelStepId: options.initialModelStepId,
  });
  const metadataByName = new Map<string, BusinessToolMetadata>();
  for (const [name, registeredTool] of Object.entries(options.tools)) {
    const metadata = getBusinessToolMetadata(registeredTool);
    if (metadata) {
      metadataByName.set(name, metadata);
    }
  }
  const toolLifecycle = createToolInvocationLifecycle<TOOLS>({
    store: options.store,
    runId: options.context.runId,
    lifecycle,
    metadataByName,
    skills: options.skills,
  });
  const governedTools = Object.fromEntries(
    Object.entries(options.tools).map(([name, registeredTool]) => [
      name,
      governToolForRun({
        name,
        tool: registeredTool,
        activeTools: () => skillState.activeTools,
      }),
    ]),
  ) as TOOLS;

  const runTools = {
    ...governedTools,
    skill_load: createSkillLoadTool(skillState),
  } as TOOLS & {
    skill_load: ReturnType<typeof createSkillLoadTool>;
  };

  const agent = new ToolLoopAgent({
    model: options.model,
    instructions: options.instructions,
    tools: runTools,
    toolsContext: {} as never,
    stopWhen: isStepCount(options.maxSteps),
    runtimeContext: options.context,
    prepareStep: () => ({
      activeTools: skillState.activeTools as ActiveTools<
        TOOLS & { skill_load: ReturnType<typeof createSkillLoadTool> }
      >,
      instructions: skillState.instructions(options.instructions),
    }),
  }) as unknown as ToolLoopAgent<never, TOOLS, CONTEXT>;

  return new CraftingTableRunAgent(agent, lifecycle, toolLifecycle);
}

type ToolInvocationLifecycle<TOOLS extends ToolSet> = {
  start(event: ToolExecutionStartEvent<TOOLS>): Promise<void>;
  complete(event: ToolExecutionEndEvent<TOOLS>): Promise<void>;
};

function createToolInvocationLifecycle<TOOLS extends ToolSet>(options: {
  store: CreateAgentOptions<TOOLS, AgentContext>["store"];
  runId: string;
  lifecycle: ReturnType<typeof createModelStepLifecycle<TOOLS, AgentContext>>;
  metadataByName: ReadonlyMap<string, BusinessToolMetadata>;
  skills: CreateAgentOptions<TOOLS, AgentContext>["skills"];
}): ToolInvocationLifecycle<TOOLS> {
  return {
    async start(event) {
      if (!options.store) {
        return;
      }

      const metadata = resolveToolMetadata(
        event.toolCall.toolName,
        options.metadataByName,
        options.skills,
      );
      await options.store.startToolInvocation({
        runId: options.runId,
        stepId: options.lifecycle.currentStepId(),
        providerCallId: event.toolCall.toolCallId,
        toolName: event.toolCall.toolName,
        toolVersion: metadata.version,
        skillName: metadata.skillName,
        skillVersion: metadata.skillVersion,
        arguments: event.toolCall.input,
      });
    },

    async complete(event) {
      if (!options.store) {
        return;
      }

      const result = mapToolExecutionResult(event.toolOutput);
      await options.store.completeToolInvocation({
        runId: options.runId,
        stepId: options.lifecycle.currentStepId(),
        providerCallId: event.toolCall.toolCallId,
        toolName: event.toolCall.toolName,
        result,
        encodedBytes: new TextEncoder().encode(JSON.stringify(result))
          .byteLength,
        durationMs: event.toolExecutionMs,
      });
    },
  };
}

function resolveToolMetadata(
  toolName: string,
  metadataByName: ReadonlyMap<string, BusinessToolMetadata>,
  skills: readonly {
    name: string;
    version: string;
    tools: readonly string[];
  }[],
): Pick<
  BusinessToolMetadata,
  "version" | "skillName" | "skillVersion"
> {
  const metadata = metadataByName.get(toolName);
  if (metadata) {
    return metadata;
  }

  const skill = skills.find((candidate) =>
    candidate.tools.includes(toolName),
  );
  if (skill) {
    return {
      version: "1.0.0",
      skillName: skill.name,
      skillVersion: skill.version,
    };
  }

  return {
    version: "1.0.0",
    skillName: "system",
    skillVersion: "1.0.0",
  };
}
