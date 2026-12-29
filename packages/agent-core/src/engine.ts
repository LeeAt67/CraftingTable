import type {
  AgentError,
  AgentEvent,
  AgentPlanSnapshot,
} from "@craftingtable/agent-protocol";
import {
  type ModelPort,
  type ModelRequest,
  type ModelResult,
  type ModelToolCall,
  type ModelUsage,
} from "@craftingtable/agent-model";
import { ModelError } from "@craftingtable/agent-model";
import type {
  TraceEvent,
  TraceSink,
} from "@craftingtable/agent-observability";
import {
  LOAD_SKILL_TOOL_NAME,
  loadSkill,
  type SkillDefinition,
  type SkillError,
  type SkillRegistry,
} from "@craftingtable/agent-skills";
import {
  executeTool,
  type ToolExecutionResult,
  type ToolRegistry,
} from "@craftingtable/agent-tools";
import {
  ModelToolSchemaError,
  buildModelToolList,
} from "./context";
import {
  ContextManager,
  RuntimeContextBudgetError,
  attachContextUsage,
  type ContextSnapshot,
} from "./context-manager";
import { parseSkillLoadArguments } from "./builtins/skill-load";
import { AgentEventFactory } from "./events";
import { evaluateAgentStop, prepareAgentStep } from "./loop";
import {
  SUBMIT_PLAN_TOOL_NAME,
  advancePlanSnapshot,
  convergePlanSnapshot,
  createInitialPlanSnapshot,
  createSubmitPlanModelTool,
  parseSubmitPlanArguments,
  planExecutionContext,
  type SubmitPlanInput,
} from "./planning";
import {
  resolveAgentPolicies,
  type AgentPolicies,
} from "./policies";
import type {
  AgentCore,
  AgentRunCallOptions,
  AgentRunInput,
  AgentTerminalResult,
} from "./run";
import type {
  AgentRunStore,
  AgentTerminalRunStatus,
  FinishAgentStepRecord,
} from "./store";
import { normalizeToolInput } from "./tool-input";

export type CreateAgentCoreOptions = {
  model: ModelPort;
  tools: ToolRegistry;
  skills?: SkillRegistry;
  store: AgentRunStore;
  trace?: TraceSink;
  policies?: Partial<AgentPolicies>;
  instructions?: string;
  now?: () => Date;
  idFactory?: (prefix: string) => string;
};

type StepState = Omit<FinishAgentStepRecord, "status" | "error" | "finishedAt">;

type ModelStepResult = ModelResult & {
  usage?: ModelUsage;
};

class AgentStreamFailure extends Error {
  readonly agentError: AgentError;

  constructor(agentError: AgentError) {
    super(agentError.message);
    this.name = "AgentStreamFailure";
    this.agentError = agentError;
  }
}

function defaultIdFactory(prefix: string): string {
  return `${prefix}-${globalThis.crypto.randomUUID()}`;
}

function errorFromUnknown(
  error: unknown,
  code: string,
  kind: AgentError["kind"],
  message: string,
  retryable = false,
): AgentError {
  if (error instanceof AgentStreamFailure) {
    return error.agentError;
  }
  if (error instanceof ModelError) {
    return error.toAgentError();
  }
  return {
    code,
    kind,
    message:
      error instanceof Error && error.message
        ? `${message}: ${error.message}`
        : message,
    retryable,
  };
}

function cancelledError(): AgentError {
  return {
    code: "RUNTIME_CANCELLED",
    kind: "runtime",
    message: "Agent run was cancelled",
    retryable: false,
  };
}

function runtimeError(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): AgentError {
  return {
    code,
    kind: "runtime",
    message,
    retryable: false,
    ...(details ? { details } : {}),
  };
}

function joinModelStepText(current: string, next: string): string {
  if (!current) {
    return next;
  }
  if (!next) {
    return current;
  }
  const trailingNewlines = current.match(/\n+$/)?.[0].length ?? 0;
  const leadingNewlines = next.match(/^\n+/)?.[0].length ?? 0;
  const existingNewlines = trailingNewlines + leadingNewlines;
  return `${current}${"\n".repeat(Math.max(0, 2 - existingNewlines))}${next}`;
}

function skillError(error: SkillError): AgentError {
  return {
    code: error.code,
    kind: "skill",
    message: error.message,
    retryable: error.retryable,
  };
}

function toolError(result: ToolExecutionResult): AgentError {
  return result.error
    ? {
        code: result.error.code,
        kind: "tool",
        message: result.error.message,
        retryable: result.error.retryable,
      }
    : {
        code: "TOOL_EXECUTION_FAILED",
        kind: "tool",
        message: `Tool ${result.toolName} failed`,
        retryable: false,
      };
}

function toolContent(result: ToolExecutionResult): string {
  const value = result.isError
    ? { error: result.error ?? toolError(result) }
    : { result: result.output ?? null };
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify({
      error: {
        code: "TOOL_RESULT_SERIALIZATION_FAILED",
        message: "Tool result could not be serialized",
      },
    });
  }
}

function usageEventData(usage: ModelUsage) {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...(usage.totalTokens === undefined
      ? {}
      : { totalTokens: usage.totalTokens }),
    ...(usage.reasoningTokens === undefined
      ? {}
      : { reasoningTokens: usage.reasoningTokens }),
    ...(usage.costUsd === undefined ? {} : { costUsd: usage.costUsd }),
  };
}

function modelFailure(error: unknown, signal: AbortSignal): AgentError {
  if (signal.aborted) {
    return cancelledError();
  }
  if (error instanceof ModelToolSchemaError) {
    return {
      code: error.code,
      kind: error.kind,
      message: error.message,
      retryable: false,
    };
  }
  if (error instanceof RuntimeContextBudgetError) {
    return {
      code: error.code,
      kind: error.kind,
      message: error.message,
      retryable: error.retryable,
      details: error.details,
    };
  }
  if (error instanceof AgentStreamFailure) {
    return error.agentError;
  }
  if (error instanceof ModelError) {
    return error.toAgentError();
  }
  return {
    code: "MODEL_STREAM_FAILED",
    kind: "model",
    message:
      error instanceof Error && error.message
        ? `Model stream failed: ${error.message}`
        : "Model stream failed",
    retryable: true,
  };
}

const PLANNING_INSTRUCTIONS = [
  "Before executing the user's request, call submit_plan exactly once.",
  "Return a concise ordered plan with 1 to 8 steps.",
  "Each step must contain only an id and title; do not include status.",
].join("\n");

async function requestPlan(options: {
  model: ModelPort;
  request: ModelRequest;
  signal: AbortSignal;
  policies: AgentPolicies;
}): Promise<SubmitPlanInput | undefined> {
  for (
    let attempt = 0;
    attempt <= options.policies.modelRetries;
    attempt += 1
  ) {
    const toolCalls: ModelToolCall[] = [];
    try {
      for await (const event of options.model.stream(options.request, {
        signal: options.signal,
        ...(options.policies.modelIdleTimeoutMs === undefined
          ? {}
          : { idleTimeoutMs: options.policies.modelIdleTimeoutMs }),
      })) {
        if (options.signal.aborted) {
          throw new AgentStreamFailure(cancelledError());
        }
        if (event.type === "tool-call") {
          toolCalls.push({
            providerCallId: event.providerCallId,
            toolName: event.toolName,
            arguments: event.arguments,
          });
        } else if (event.type === "error") {
          throw new AgentStreamFailure(event.error);
        }
      }
    } catch (error) {
      if (options.signal.aborted) {
        throw error;
      }
      const failure = modelFailure(error, options.signal);
      if (failure.retryable && attempt < options.policies.modelRetries) {
        continue;
      }
      return undefined;
    }

    const call = toolCalls[0];
    if (
      toolCalls.length !== 1 ||
      call.toolName !== SUBMIT_PLAN_TOOL_NAME
    ) {
      return undefined;
    }
    const parsed = parseSubmitPlanArguments(call.arguments);
    return parsed.ok
      ? {
          explanation: parsed.explanation,
          steps: parsed.steps,
        }
      : undefined;
  }
  return undefined;
}

async function* publishPlanSnapshot(options: {
  store: AgentRunStore;
  runId: string;
  plan: AgentPlanSnapshot;
  events: AgentEventFactory;
  trace?: TraceSink;
  now: () => Date;
}): AsyncGenerator<AgentEvent, void> {
  if (!options.store.savePlan) {
    throw new Error("Agent store does not support plan persistence");
  }
  await options.store.savePlan({
    runId: options.runId,
    plan: options.plan,
  });
  const event = options.events.create("plan-update", options.plan);
  try {
    options.trace?.record(createTraceEvent(event, "plan.update"));
  } catch {
  }
  yield event;
}

function createTraceEvent(
  event: AgentEvent,
  name: string,
): TraceEvent {
  return {
    id: event.id,
    type: event.type,
    name,
    timestamp: event.timestamp,
    sessionId: event.sessionId,
    runId: event.runId,
    ...(event.traceId === undefined ? {} : { traceId: event.traceId }),
    ...(event.stepId === undefined ? {} : { stepId: event.stepId }),
    attributes: event.data,
  };
}

async function* runModelStep(options: {
  model: ModelPort;
  request: ModelRequest;
  signal: AbortSignal;
  policies: AgentPolicies;
  runId: string;
  stepId: string;
  events: AgentEventFactory;
  trace?: TraceSink;
  now: () => Date;
}): AsyncGenerator<AgentEvent, ModelStepResult> {
  let lastError: AgentError | undefined;

  for (
    let attempt = 0;
    attempt <= options.policies.modelRetries;
    attempt += 1
  ) {
    let text = "";
    let reasoning = "";
    let usage: ModelUsage | undefined;
    let finishReason: string | undefined;
    const toolCalls: ModelToolCall[] = [];
    let textOpen = false;
    let reasoningOpen = false;
    let outputStarted = false;

    try {
      for await (const event of options.model.stream(options.request, {
        signal: options.signal,
        ...(options.policies.modelIdleTimeoutMs === undefined
          ? {}
          : { idleTimeoutMs: options.policies.modelIdleTimeoutMs }),
      })) {
        if (options.signal.aborted) {
          throw new AgentStreamFailure(cancelledError());
        }
        switch (event.type) {
          case "text-delta":
            if (!textOpen) {
              textOpen = true;
              outputStarted = true;
              yield options.events.create(
                "text-start",
                {},
                { stepId: options.stepId },
              );
            }
            text += event.text;
            yield options.events.create(
              "text-delta",
              { text: event.text },
              { stepId: options.stepId },
            );
            break;
          case "reasoning-delta":
            if (!reasoningOpen) {
              reasoningOpen = true;
              outputStarted = true;
              yield options.events.create(
                "reasoning-start",
                {},
                { stepId: options.stepId },
              );
            }
            reasoning += event.text;
            yield options.events.create(
              "reasoning-delta",
              { text: event.text },
              { stepId: options.stepId },
            );
            break;
          case "tool-call":
            outputStarted = true;
            toolCalls.push({
              providerCallId: event.providerCallId,
              toolName: event.toolName,
              arguments: event.arguments,
            });
            break;
          case "usage":
            usage = {
              inputTokens: event.inputTokens,
              outputTokens: event.outputTokens,
              ...(event.totalTokens === undefined
                ? {}
                : { totalTokens: event.totalTokens }),
              ...(event.reasoningTokens === undefined
                ? {}
                : { reasoningTokens: event.reasoningTokens }),
              ...(event.costUsd === undefined
                ? {}
                : { costUsd: event.costUsd }),
            };
            break;
          case "finish":
            finishReason = event.finishReason;
            break;
          case "error":
            throw new AgentStreamFailure(event.error);
        }
      }

      if (textOpen) {
        yield options.events.create(
          "text-end",
          {},
          { stepId: options.stepId },
        );
      }
      if (reasoningOpen) {
        yield options.events.create(
          "reasoning-end",
          {},
          { stepId: options.stepId },
        );
      }
      if (usage) {
        yield options.events.create(
          "usage",
          usageEventData(usage),
          { stepId: options.stepId },
        );
      }
      return {
        text,
        reasoning,
        toolCalls,
        ...(usage ? { usage } : {}),
        ...(finishReason === undefined ? {} : { finishReason }),
      };
    } catch (error) {
      if (textOpen) {
        yield options.events.create(
          "text-end",
          {},
          { stepId: options.stepId },
        );
      }
      if (reasoningOpen) {
        yield options.events.create(
          "reasoning-end",
          {},
          { stepId: options.stepId },
        );
      }

      lastError = modelFailure(error, options.signal);
      const canRetry =
        !outputStarted &&
        lastError.retryable &&
        attempt < options.policies.modelRetries;
      if (!canRetry) {
        throw new AgentStreamFailure(lastError);
      }
      try {
        options.trace?.record({
          id: `model-retry-${options.runId}-${options.stepId}-${attempt}`,
          type: "model-retry",
          name: "model.retry",
          timestamp: options.now().toISOString(),
          runId: options.runId,
          stepId: options.stepId,
          attributes: {
            attempt,
            code: lastError.code,
          },
        });
      } catch {
      }
    }
  }

  throw new AgentStreamFailure(
    lastError ?? {
      code: "MODEL_UNKNOWN",
      kind: "model",
      message: "Model failed without an error",
      retryable: false,
    },
  );
}

function resolveSkillMetadata(
  activeSkills: readonly SkillDefinition[],
  toolName: string,
): { skillName: string; skillVersion: string } {
  const skill = activeSkills.find((candidate) =>
    candidate.allowedTools.includes(toolName),
  );
  return skill
    ? { skillName: skill.name, skillVersion: skill.version }
    : { skillName: "system", skillVersion: "1.0.0" };
}

async function* terminalEvents(options: {
  terminal: AgentTerminalResult;
  store: AgentRunStore;
  runId: string;
  assistantText: string;
  reasoningText: string;
  events: AgentEventFactory;
  now: () => Date;
  trace?: TraceSink;
}): AsyncGenerator<AgentEvent, AgentTerminalResult> {
  let terminal = options.terminal;
  if (terminal.error) {
    const errorEvent = options.events.create("error", {
      error: terminal.error,
    });
    try {
      options.trace?.record(createTraceEvent(errorEvent, "run.error"));
    } catch {
    }
    yield errorEvent;
  }

  try {
    await options.store.finishRun({
      runId: options.runId,
      status: terminal.status,
      lastSequence: options.events.lastSequence + 1,
      assistantText: options.assistantText,
      reasoningText: options.reasoningText,
      ...(terminal.finishReason === undefined
        ? {}
        : { finishReason: terminal.finishReason }),
      ...(terminal.error === undefined ? {} : { error: terminal.error }),
      finishedAt: options.now().toISOString(),
    });
  } catch (error) {
    terminal = {
      status: "failed",
      error: errorFromUnknown(
        error,
        "PERSISTENCE_FINISH_RUN_FAILED",
        "persistence",
        "Failed to persist Run terminal state",
      ),
    };
    const persistenceEvent = options.events.create("error", {
      error: terminal.error,
    });
    try {
      options.trace?.record(
        createTraceEvent(persistenceEvent, "run.persistence-error"),
      );
    } catch {
    }
    yield persistenceEvent;
  }

  const finishEvent = options.events.create("run-finish", {
    status: terminal.status,
    ...(terminal.finishReason === undefined
      ? {}
      : { finishReason: terminal.finishReason }),
    ...(terminal.error === undefined ? {} : { error: terminal.error }),
  });
  try {
    options.trace?.record(createTraceEvent(finishEvent, "run.finish"));
  } catch {
  }
  yield finishEvent;
  return terminal;
}

export function createAgentCore(
  options: CreateAgentCoreOptions,
): AgentCore {
  const policies = resolveAgentPolicies(options.policies);
  const contextManager = new ContextManager({
    contextWindowTokens: policies.contextWindowTokens,
    outputReserveTokens: policies.outputReserveTokens,
    safetyMarginTokens: policies.safetyMarginTokens,
    toolMessageMaxTokens: policies.toolMessageMaxTokens,
  });
  const now = options.now ?? (() => new Date());
  const idFactory = options.idFactory ?? defaultIdFactory;
  const skills = options.skills;
  const registeredTools = options.tools.list();
  const toolNames = registeredTools.map((tool) => tool.name);
  const enabledSkillDefinitions = Object.freeze(
    (skills?.list() ?? []).filter((skill) => skill.enabled),
  );
  const enabledSkillNames = Object.freeze(
    enabledSkillDefinitions.map((skill) => skill.name),
  );

  return {
    run(input, callOptions = {}) {
      return executeRun(input, callOptions, {
        ...options,
        policies,
        contextManager,
        now,
        idFactory,
        skills,
        registeredTools,
        toolNames,
        enabledSkillDefinitions,
        enabledSkillNames,
      });
    },
  };
}

async function* executeRun(
  input: AgentRunInput,
  callOptions: AgentRunCallOptions,
  options: CreateAgentCoreOptions & {
    policies: AgentPolicies;
    contextManager: ContextManager;
    now: () => Date;
    idFactory: (prefix: string) => string;
    skills: SkillRegistry | undefined;
    registeredTools: readonly import("@craftingtable/agent-tools").ToolDefinition[];
    toolNames: readonly string[];
    enabledSkillDefinitions: readonly SkillDefinition[];
    enabledSkillNames: readonly string[];
  },
): AsyncGenerator<AgentEvent, void> {
  const runId = input.runId ?? options.idFactory("run");
  const signal = callOptions.signal ?? new AbortController().signal;
  const events = new AgentEventFactory({
    sessionId: input.sessionId,
    runId,
    ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
    now: options.now,
    idFactory: options.idFactory,
  });

  try {
    await options.store.createRun({
      runId,
      sessionId: input.sessionId,
      ...(input.userMessageId === undefined
        ? {}
        : { userMessageId: input.userMessageId }),
      ...(input.assistantMessageId === undefined
        ? {}
        : { assistantMessageId: input.assistantMessageId }),
      createdAt: options.now().toISOString(),
    });
  } catch (error) {
    const terminal = yield* terminalEvents({
      terminal: {
        status: "failed",
        error: errorFromUnknown(
          error,
          "PERSISTENCE_CREATE_RUN_FAILED",
          "persistence",
          "Failed to persist Run start",
        ),
      },
      store: options.store,
      runId,
      assistantText: "",
      reasoningText: "",
      events,
      now: options.now,
      trace: options.trace,
    });
    void terminal;
    return;
  }

  const runStart = events.create("run-start", {
    ...(input.userMessageId === undefined
      ? {}
      : { userMessageId: input.userMessageId }),
    ...(input.assistantMessageId === undefined
      ? {}
      : { assistantMessageId: input.assistantMessageId }),
  });
  try {
    options.trace?.record(createTraceEvent(runStart, "run.start"));
  } catch {
  }
  yield runStart;

  if (signal.aborted) {
    yield* terminalEvents({
      terminal: { status: "cancelled", error: cancelledError() },
      store: options.store,
      runId,
      assistantText: "",
      reasoningText: "",
      events,
      now: options.now,
      trace: options.trace,
    });
    return;
  }

  const baseInstructions = input.instructions ?? options.instructions;
  const conversation: import("@craftingtable/agent-model").ModelMessage[] = [];
  const activeSkills: SkillDefinition[] = [];
  let toolCallCount = 0;
  let toolCallBudgetExceeded = false;
  let assistantText = "";
  let reasoningText = "";
  let terminal: AgentTerminalResult | undefined;
  let currentStep: StepState | undefined;
  let currentContextSnapshot: ContextSnapshot | undefined;
  let currentStepFailure: AgentError | undefined;
  let plan: AgentPlanSnapshot | undefined;
  let planPersistenceFailed = false;

  if (options.policies.planningEnabled) {
    const planningTools = [createSubmitPlanModelTool()];
    try {
      const prepared = options.contextManager.prepare({
        stepIndex: -1,
        instructions: [baseInstructions, PLANNING_INSTRUCTIONS]
          .filter((value): value is string => Boolean(value))
          .join("\n\n"),
        ...(input.systemContext === undefined
          ? {}
          : { systemContext: input.systemContext }),
        ...(input.history === undefined
          ? {}
          : { history: input.history }),
        userMessage: input.userMessage,
        conversation: [],
        tools: planningTools,
      });
      const planned = await requestPlan({
        model: options.model,
        request: {
          messages: prepared.messages,
          tools: [...prepared.tools],
          toolChoice: "required",
        },
        signal,
        policies: options.policies,
      });
      if (planned) {
        const initialPlan = createInitialPlanSnapshot({
          planId: options.idFactory("plan"),
          explanation: planned.explanation,
          steps: planned.steps,
        });
        try {
          yield* publishPlanSnapshot({
            store: options.store,
            runId,
            plan: initialPlan,
            events,
            trace: options.trace,
            now: options.now,
          });
          plan = initialPlan;
        } catch (error) {
          planPersistenceFailed = true;
          terminal = {
            status: "failed",
            error: errorFromUnknown(
              error,
              "PERSISTENCE_SAVE_PLAN_FAILED",
              "persistence",
              "Failed to persist plan update",
            ),
          };
        }
      }
    } catch {
      if (signal.aborted) {
        terminal = { status: "cancelled", error: cancelledError() };
      }
    }
    if (signal.aborted) {
      terminal = { status: "cancelled", error: cancelledError() };
    }
  }

  for (
    let stepIndex = 0;
    !terminal && stepIndex < options.policies.maxSteps;
    stepIndex += 1
  ) {
    const stepId = options.idFactory(`step-${stepIndex}`);
    currentStep = {
      runId,
      stepId,
      kind: "model",
      index: stepIndex,
    };
    currentContextSnapshot = undefined;
    currentStepFailure = undefined;

    try {
      await options.store.startStep({
        ...currentStep,
        createdAt: options.now().toISOString(),
      });
    } catch (error) {
      terminal = {
        status: "failed",
        error: errorFromUnknown(
          error,
          "PERSISTENCE_START_STEP_FAILED",
          "persistence",
          "Failed to persist Step start",
        ),
      };
      currentStep = undefined;
      break;
    }

    const stepStart = events.create(
      "step-start",
      { kind: "model", index: stepIndex },
      { stepId },
    );
    try {
      options.trace?.record(createTraceEvent(stepStart, "step.start"));
    } catch {
    }
    yield stepStart;

    const stepPlan = prepareAgentStep({
      stepIndex,
      ...(baseInstructions === undefined ? {} : { baseInstructions }),
      toolNames: options.toolNames,
      skills: options.enabledSkillDefinitions,
      activeSkills,
      maxActiveSkills: options.policies.maxActiveSkills,
    });
    let modelResult: ModelStepResult;
    try {
      const tools = buildModelToolList({
        tools: options.registeredTools,
        exposedNames: stepPlan.activeToolNames,
        skillNames: options.enabledSkillNames,
      });
      const prepared = options.contextManager.prepare({
        stepIndex,
        ...(stepPlan.instructions === undefined
          ? {}
          : { instructions: stepPlan.instructions }),
        ...(input.systemContext === undefined && plan === undefined
          ? {}
          : {
              systemContext: [
                input.systemContext,
                plan ? planExecutionContext(plan) : undefined,
              ]
                .filter((value): value is string => Boolean(value))
                .join("\n\n"),
            }),
        activeSkills,
        ...(input.history === undefined ? {} : { history: input.history }),
        userMessage: input.userMessage,
        conversation,
        tools,
      });
      currentContextSnapshot = prepared.snapshot;
      const request: ModelRequest = {
        messages: prepared.messages,
        tools: [...prepared.tools],
        toolChoice: stepPlan.toolChoice,
      };
      modelResult = yield* runModelStep({
        model: options.model,
        request,
        signal,
        policies: options.policies,
        runId,
        stepId,
        events,
        trace: options.trace,
        now: options.now,
      });
      if (modelResult.usage && currentContextSnapshot) {
        currentContextSnapshot = attachContextUsage(
          currentContextSnapshot,
          modelResult.usage,
        );
      }
    } catch (error) {
      const agentError = modelFailure(error, signal);
      terminal = {
        status: signal.aborted ? "cancelled" : "failed",
        error: agentError,
      };
      currentStepFailure = agentError;
      break;
    }

    if (
      modelResult.text.length > 0 ||
      modelResult.toolCalls.length > 0
    ) {
      conversation.push({
        role: "assistant",
        content: modelResult.text,
        ...(modelResult.toolCalls.length === 0
          ? {}
          : { toolCalls: modelResult.toolCalls }),
      });
    }
    assistantText = joinModelStepText(assistantText, modelResult.text);
    reasoningText += modelResult.reasoning;

    for (const toolCall of modelResult.toolCalls) {
      if (signal.aborted) {
        break;
      }
      if (toolCallCount >= options.policies.maxToolCalls) {
        toolCallBudgetExceeded = true;
        break;
      }
      toolCallCount += 1;

      if (toolCall.toolName === LOAD_SKILL_TOOL_NAME) {
        const parsed = parseSkillLoadArguments(
          toolCall.arguments,
          options.enabledSkillNames,
        );
        const skillName = parsed.success ? parsed.data.name : "unknown";
        const skillStart = events.create(
          "skill-load-start",
          { skillName },
          { stepId },
        );
        try {
          options.trace?.record(
            createTraceEvent(skillStart, "skill.load.start"),
          );
        } catch {
        }
        yield skillStart;

        let skillLoadError: AgentError | undefined;
        let skill = options.skills?.get(skillName);
        if (!parsed.success) {
          skillLoadError = {
            code: "SKILL_INVALID_ARGUMENTS",
            kind: "skill",
            message: "loadSkill requires a registered Skill name",
            retryable: false,
          };
        } else if (options.skills) {
          const loaded = loadSkill(options.skills, skillName);
          if (!loaded.ok) {
            skillLoadError = skillError(loaded.error);
          } else {
            skill = loaded.skill;
          }
        } else {
          skillLoadError = {
            code: "SKILL_NOT_FOUND",
            kind: "skill",
            message: `Skill ${skillName} is not registered`,
            retryable: false,
          };
        }
        if (
          skillLoadError === undefined &&
          activeSkills.length >= options.policies.maxActiveSkills &&
          skill !== undefined &&
          !activeSkills.some((active) => active.name === skill.name)
        ) {
          skillLoadError = runtimeError(
            "RUNTIME_MAX_ACTIVE_SKILLS",
            `Run exceeded maxActiveSkills=${options.policies.maxActiveSkills}`,
          );
        }

        if (skillLoadError || !skill) {
          const error =
            skillLoadError ??
            skillError({
              code: "SKILL_NOT_FOUND",
              kind: "skill",
              message: `Skill ${skillName} is not registered`,
              retryable: false,
            });
          const errorEvent = events.create(
            "skill-load-error",
            { skillName, error },
            { stepId },
          );
          try {
            options.trace?.record(
              createTraceEvent(errorEvent, "skill.load.error"),
            );
          } catch {
          }
          yield errorEvent;
          conversation.push({
            role: "tool",
            toolCallId: toolCall.providerCallId,
            toolName: toolCall.toolName,
            content: JSON.stringify({ error }),
          });
          continue;
        }

        if (!activeSkills.some((active) => active.name === skill.name)) {
          activeSkills.push(skill);
        }
        const loadedEvent = events.create(
          "skill-loaded",
          {
            activationId: options.idFactory(`skill-${skill.name}`),
            skillName: skill.name,
            skillVersion: skill.version,
            allowedTools: [...skill.allowedTools],
          },
          { stepId },
        );
        try {
          options.trace?.record(
            createTraceEvent(loadedEvent, "skill.loaded"),
          );
        } catch {
        }
        yield loadedEvent;
        conversation.push({
          role: "tool",
          toolCallId: toolCall.providerCallId,
          toolName: toolCall.toolName,
          content: JSON.stringify({
            ok: true,
            skillName: skill.name,
            skillVersion: skill.version,
            allowedTools: skill.allowedTools,
          }),
        });
        continue;
      }

      const registeredTool = options.tools.get(toolCall.toolName);
      const normalized =
        registeredTool === undefined
          ? {
              ok: false as const,
              value: toolCall.arguments,
              repairedPaths: [],
              issues: ["TOOL_NOT_FOUND"],
            }
          : normalizeToolInput({
              schema: registeredTool.inputSchema,
              value: toolCall.arguments,
            });
      const effectiveArguments = normalized.value;
      if (normalized.ok && normalized.repairedPaths.length > 0) {
        try {
          options.trace?.record({
            id: `tool-repair-${runId}-${toolCall.providerCallId}`,
            type: "tool-repair",
            name: "tool.input.repaired",
            timestamp: options.now().toISOString(),
            runId,
            stepId,
            attributes: {
              toolName: toolCall.toolName,
              repairedPaths: normalized.repairedPaths,
            },
          });
        } catch {
        }
      }
      const skillMetadata = resolveSkillMetadata(
        activeSkills,
        toolCall.toolName,
      );
      const invocationId = options.idFactory(
        `tool-${stepIndex}-${toolCall.providerCallId}`,
      );
      try {
        await options.store.startToolInvocation({
          invocationId,
          runId,
          stepId,
          providerCallId: toolCall.providerCallId,
          toolName: toolCall.toolName,
          toolVersion: registeredTool?.version ?? "unknown",
          skillName: skillMetadata.skillName,
          skillVersion: skillMetadata.skillVersion,
          arguments: effectiveArguments,
        });
      } catch (error) {
        terminal = {
          status: "failed",
          error: errorFromUnknown(
            error,
            "PERSISTENCE_START_TOOL_FAILED",
            "persistence",
            "Failed to persist Tool invocation start",
          ),
        };
        currentStepFailure = terminal.error;
        break;
      }

      const toolStart = events.create(
        "tool-start",
        {
          invocationId,
          providerCallId: toolCall.providerCallId,
          toolName: toolCall.toolName,
          toolVersion: registeredTool?.version ?? "unknown",
          skillName: skillMetadata.skillName,
          skillVersion: skillMetadata.skillVersion,
          arguments: effectiveArguments,
        },
        { stepId },
      );
      try {
        options.trace?.record(createTraceEvent(toolStart, "tool.start"));
      } catch {
      }
      yield toolStart;

      const result = await executeTool({
        registry: options.tools,
        toolName: toolCall.toolName,
        input: effectiveArguments,
        context: {
          ...input.context,
          runId,
          sessionId: input.sessionId,
          stepId,
          invocationId,
          providerCallId: toolCall.providerCallId,
          permissions: callOptions.permissions ?? [],
        },
        signal,
        activeTools: stepPlan.activeToolNames,
        grantedPermissions: callOptions.permissions ?? [],
      });

      let persistedResult = false;
      try {
        await options.store.finishToolInvocation({
          invocationId,
          runId,
          stepId,
          providerCallId: toolCall.providerCallId,
          toolName: result.toolName,
          status: result.isError
            ? result.error?.code === "TOOL_CANCELLED"
              ? "cancelled"
              : "failed"
            : "completed",
          ...(result.isError
            ? { error: toolError(result) }
            : { result: result.output }),
          isError: result.isError,
          truncated: result.truncated,
          encodedBytes: result.encodedBytes,
          durationMs: result.durationMs,
          finishedAt: options.now().toISOString(),
        });
        persistedResult = true;
      } catch (error) {
        terminal = {
          status: "failed",
          error: errorFromUnknown(
            error,
            "PERSISTENCE_FINISH_TOOL_FAILED",
            "persistence",
            "Failed to persist Tool invocation result",
          ),
        };
        currentStepFailure = terminal.error;
        break;
      }
      if (!persistedResult) {
        break;
      }

      if (result.isError) {
        const errorEvent = events.create(
          "tool-error",
          {
            invocationId,
            error: toolError(result),
            truncated: result.truncated,
            encodedBytes: result.encodedBytes,
          },
          { stepId },
        );
        try {
          options.trace?.record(
            createTraceEvent(errorEvent, "tool.error"),
          );
        } catch {
        }
        yield errorEvent;
      } else {
        const resultEvent = events.create(
          "tool-result",
          {
            invocationId,
            result: result.output ?? null,
            truncated: result.truncated,
            encodedBytes: result.encodedBytes,
          },
          { stepId },
        );
        try {
          options.trace?.record(
            createTraceEvent(resultEvent, "tool.result"),
          );
        } catch {
        }
        yield resultEvent;
      }

      conversation.push({
        role: "tool",
        toolCallId: toolCall.providerCallId,
        toolName: toolCall.toolName,
        content: toolContent(result),
      });

      if (result.error?.code === "TOOL_CANCELLED" || signal.aborted) {
        terminal = { status: "cancelled", error: cancelledError() };
        currentStepFailure = terminal.error;
        break;
      }
      if (result.error?.code === "TOOL_PERMISSION_DENIED") {
        terminal = {
          status: "failed",
          error: toolError(result),
        };
        currentStepFailure = terminal.error;
        break;
      }
    }

    const finishReason =
      modelResult.toolCalls.length > 0
        ? modelResult.finishReason ?? "tool-calls"
        : modelResult.finishReason ?? "stop";
    const stop = evaluateAgentStop({
      stepIndex,
      maxSteps: options.policies.maxSteps,
      hasToolCalls: modelResult.toolCalls.length > 0,
      signalAborted: signal.aborted,
      ...(currentStepFailure === undefined
        ? {}
        : { terminalError: currentStepFailure }),
      toolCallBudgetExceeded,
      ...(modelResult.finishReason === undefined
        ? {}
        : { finishReason: modelResult.finishReason }),
    });
    let nextPlan: AgentPlanSnapshot | undefined;
    if (stop.stopped) {
      switch (stop.reason) {
        case "model-finished": {
          if (plan) {
            const activeIndex = plan.steps.findIndex(
              (step) => step.status === "in_progress",
            );
            if (activeIndex >= 0 && activeIndex < plan.steps.length - 1) {
              if (stepIndex + 1 >= options.policies.maxSteps) {
                terminal = {
                  status: "failed",
                  error: runtimeError(
                    "RUNTIME_MAX_STEPS",
                    "本次请求需要的处理步骤过多，请重试或拆分请求",
                    { maxSteps: options.policies.maxSteps },
                  ),
                };
                currentStepFailure = terminal.error;
              } else {
                nextPlan = advancePlanSnapshot(plan);
              }
            } else {
              if (activeIndex >= 0) {
                nextPlan = advancePlanSnapshot(plan);
              }
              terminal = {
                status: "completed",
                ...(stop.finishReason === undefined
                  ? {}
                  : { finishReason: stop.finishReason }),
              };
            }
          } else {
            terminal = {
              status: "completed",
              ...(stop.finishReason === undefined
                ? {}
                : { finishReason: stop.finishReason }),
            };
          }
          break;
        }
        case "cancelled":
          terminal = { status: "cancelled", error: cancelledError() };
          currentStepFailure = terminal.error;
          break;
        case "max-steps":
          terminal = {
            status: "failed",
            error: runtimeError(
              "RUNTIME_MAX_STEPS",
              "本次请求需要的处理步骤过多，请重试或拆分请求",
              { maxSteps: options.policies.maxSteps },
            ),
          };
          currentStepFailure = terminal.error;
          break;
        case "max-tool-calls":
          terminal = {
            status: "failed",
            error: runtimeError(
              "RUNTIME_MAX_TOOL_CALLS",
              "本次请求需要的工具调用过多，请重试或拆分请求",
              { maxToolCalls: options.policies.maxToolCalls },
            ),
          };
          currentStepFailure = terminal.error;
          break;
        case "fatal-error":
          terminal = {
            status: "failed",
            error:
              currentStepFailure ??
              terminal?.error ??
              runtimeError("RUNTIME_FAILED", "Agent run failed"),
          };
          currentStepFailure = terminal.error;
          break;
      }
    }
    let stepStatus = terminal?.status ?? "completed";
    try {
      await options.store.finishStep({
        ...currentStep,
        status: stepStatus,
        assistantText: modelResult.text,
        reasoningText: modelResult.reasoning,
        finishReason,
        ...(currentStepFailure === undefined
          ? {}
          : { error: currentStepFailure }),
        ...(currentContextSnapshot === undefined
          ? {}
          : { contextSnapshot: currentContextSnapshot }),
        finishedAt: options.now().toISOString(),
      });
    } catch (error) {
      terminal = {
        status: "failed",
        error: errorFromUnknown(
          error,
          "PERSISTENCE_FINISH_STEP_FAILED",
          "persistence",
          "Failed to persist Step completion",
        ),
      };
      currentStepFailure = terminal.error;
      stepStatus = terminal.status;
    } finally {
      const stepEvent = stepStatus === "completed"
        ? events.create(
            "step-finish",
            {
              kind: "model",
              finishReason,
            },
            { stepId },
          )
        : events.create(
            "step-error",
            {
              error:
                currentStepFailure ??
                terminal?.error ??
                runtimeError("RUNTIME_FAILED", "Agent run failed"),
            },
            { stepId },
          );
      try {
        options.trace?.record(
          createTraceEvent(
            stepEvent,
            stepStatus === "completed" ? "step.finish" : "step.error",
          ),
        );
      } catch {
      }
      yield stepEvent;
      currentStep = undefined;
    }

    if (nextPlan) {
      try {
        yield* publishPlanSnapshot({
          store: options.store,
          runId,
          plan: nextPlan,
          events,
          trace: options.trace,
          now: options.now,
        });
        plan = nextPlan;
      } catch (error) {
        planPersistenceFailed = true;
        terminal = {
          status: "failed",
          error: errorFromUnknown(
            error,
            "PERSISTENCE_SAVE_PLAN_FAILED",
            "persistence",
            "Failed to persist plan update",
          ),
        };
      }
    }

    if (terminal) {
      break;
    }
  }

  if (currentStep) {
    const status = terminal?.status ?? "failed";
    const error =
      currentStepFailure ??
      terminal?.error ??
      runtimeError("RUNTIME_INCOMPLETE_STEP", "Run ended with an active Step");
    try {
      await options.store.finishStep({
        ...currentStep,
        status,
        ...(error === undefined ? {} : { error }),
        ...(currentContextSnapshot === undefined
          ? {}
          : { contextSnapshot: currentContextSnapshot }),
        finishedAt: options.now().toISOString(),
      });
    } catch (persistenceError) {
      terminal = {
        status: "failed",
        error: errorFromUnknown(
          persistenceError,
          "PERSISTENCE_FINISH_STEP_FAILED",
          "persistence",
          "Failed to persist Step completion",
        ),
      };
    }
    const stepError = events.create(
      "step-error",
      { error: terminal?.error ?? error },
      { stepId: currentStep.stepId },
    );
    yield stepError;
    currentStep = undefined;
  }

  if (!terminal) {
    terminal = {
      status: "failed",
      error: runtimeError(
        "RUNTIME_NO_TERMINAL_STATE",
        "Run exited without a terminal state",
      ),
    };
  }

  if (plan && !planPersistenceFailed) {
    const converged = convergePlanSnapshot(
      plan,
      terminal.status === "cancelled" ? "cancelled" : "failed",
    );
    if (converged !== plan) {
      try {
        yield* publishPlanSnapshot({
          store: options.store,
          runId,
          plan: converged,
          events,
          trace: options.trace,
          now: options.now,
        });
        plan = converged;
      } catch (error) {
        terminal = {
          status: "failed",
          error: errorFromUnknown(
            error,
            "PERSISTENCE_SAVE_PLAN_FAILED",
            "persistence",
            "Failed to persist plan update",
          ),
        };
      }
    }
  }
  yield* terminalEvents({
    terminal,
    store: options.store,
    runId,
    assistantText,
    reasoningText,
    events,
    now: options.now,
    trace: options.trace,
  });
}

