import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AgentStore } from "@craftingtable/agent";
import type {
  AgentCore,
  AgentRunInput,
} from "@craftingtable/agent-core";
import type { ModelMessage } from "@craftingtable/agent-model";
import {
  agentActionDecisions,
  agentActionStatuses,
  agentTaskStatuses,
  generativeUiSubmissionRequestSchema,
} from "@craftingtable/agent-protocol";
import { ActionBroker } from "./actions/broker";
import { ActionClientError } from "./actions/client";
import type { ActionController } from "./actions/controller";
import {
  QuestionBroker,
  QuestionBrokerError,
} from "./questions/broker";
import { answerQuestionRequestSchema } from "./questions/schema";
import { RunManager } from "./runs/manager";
import {
  AgentStoreRunAdapter,
  type BuiltinCoreFactory,
} from "./runtime/builtin";
import {
  createSseResponse,
  runAgentEventStream,
} from "./runtime/sse";
import { UiBroker, UiBrokerError } from "./ui/broker";
import { TaskClientError } from "./tasks/client";
import type { TaskController } from "./tasks/controller";
import { GoHttpAgentStoreError } from "./store/goHttpAgentStore";

type GatewayServerOptions = {
  store: AgentStore;
  core?: AgentCore;
  createCore?: BuiltinCoreFactory;
  instructions?: string;
  systemContextProvider?: (input: {
    sessionId: string;
    runId: string;
  }) => Promise<string | undefined>;
  taskController?: TaskController;
  actionController?: ActionController;
  logger?: Pick<Console, "error" | "warn">;
};

type AgentRequestMessage = {
  id: string;
  role: "system" | "user" | "assistant";
  parts?: readonly unknown[];
};

type ChatRequest = {
  sessionId: string;
  clientRequestId: string;
  trigger?: "submit-message" | "regenerate-message";
  messages: AgentRequestMessage[];
};

type CancelRequest = {
  sessionId: string;
  runId?: string;
};

const createTaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    goal: z.string().trim().min(1).max(4_000),
  })
  .strict();

const updateTaskRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    progressSummary: z.string().trim().max(2_000).optional(),
    status: z.enum(["open", "completed", "cancelled", "archived"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "至少提供一个更新字段",
  });

const createTaskSessionRequestSchema = z
  .object({
    clientRequestId: z.string().trim().min(1).max(200),
  })
  .strict();

const decideActionRequestSchema = z
  .object({
    decision: z.enum(agentActionDecisions),
  })
  .strict();

const taskSourceSelectionSchema = z
  .object({
    text: z.string().max(200_000),
  })
  .strict();

const todayItemTaskSourceSchema = z
  .object({
    type: z.literal("today_item"),
    id: z.string().trim().min(1).max(200),
    date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

const docTaskSourceSchema = z
  .object({
    type: z.literal("doc"),
    id: z.string().trim().min(1).max(200),
    selection: taskSourceSelectionSchema.optional(),
  })
  .strict();

const createTaskFromSourceRequestSchema = z
  .object({
    clientRequestId: z.string().trim().min(1).max(200).optional(),
    source: z.discriminatedUnion("type", [
      todayItemTaskSourceSchema,
      docTaskSourceSchema,
    ]),
    instruction: z.string().trim().max(4_000).optional(),
  })
  .strict();

export function createGatewayServer(options: GatewayServerOptions) {
  const manager = new RunManager();
  const questionBroker = new QuestionBroker();
  const uiBroker = new UiBroker();
  const actionBroker = new ActionBroker();
  const logger = options.logger ?? console;
  options.taskController?.setManager(manager);
  options.actionController?.setManager(manager);
  options.actionController?.setBroker(actionBroker);
  if (options.actionController && options.taskController) {
    options.actionController.setTaskController(options.taskController);
  }

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/healthz") {
        writeJson(response, 200, { data: { status: "ok" } });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/agent/tasks") {
        if (!options.taskController) {
          writeError(
            response,
            503,
            "AGENT_TASKS_NOT_CONFIGURED",
            "任务服务尚未配置",
          );
          return;
        }
        const status = url.searchParams.get("status")?.trim() || undefined;
        if (
          status !== undefined &&
          !agentTaskStatuses.includes(
            status as (typeof agentTaskStatuses)[number],
          )
        ) {
          writeError(response, 400, "VALIDATION_ERROR", "任务状态无效");
          return;
        }
        const rawLimit = url.searchParams.get("limit")?.trim();
        const limit = rawLimit === undefined ? undefined : Number(rawLimit);
        if (
          limit !== undefined &&
          (!Number.isInteger(limit) || limit < 1 || limit > 200)
        ) {
          writeError(response, 400, "VALIDATION_ERROR", "任务数量无效");
          return;
        }
        const items = await options.taskController.list({
          ...(status === undefined
            ? {}
            : { status: status as (typeof agentTaskStatuses)[number] }),
          ...(limit === undefined ? {} : { limit }),
        });
        writeJson(response, 200, { data: { items } });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/agent/tasks") {
        if (!options.taskController) {
          writeError(
            response,
            503,
            "AGENT_TASKS_NOT_CONFIGURED",
            "任务服务尚未配置",
          );
          return;
        }
        const parsed = createTaskRequestSchema.safeParse(
          await readJson<unknown>(request),
        );
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "任务参数无效");
          return;
        }
        writeJson(response, 200, {
          data: await options.taskController.create(parsed.data),
        });
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/api/agent/tasks/from-source"
      ) {
        if (!options.taskController) {
          writeError(
            response,
            503,
            "AGENT_TASKS_NOT_CONFIGURED",
            "任务服务尚未配置",
          );
          return;
        }
        const parsed = createTaskFromSourceRequestSchema.safeParse(
          await readJson<unknown>(request),
        );
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "任务来源参数无效");
          return;
        }
        writeJson(response, 200, {
          data: await options.taskController.createFromSource({
            ...parsed.data,
            clientRequestId: parsed.data.clientRequestId ?? randomUUID(),
          }),
        });
        return;
      }
      const taskSessionMatch = url.pathname.match(
        /^\/api\/agent\/tasks\/([^/]+)\/sessions$/,
      );
      if (request.method === "POST" && taskSessionMatch) {
        if (!options.taskController) {
          writeError(
            response,
            503,
            "AGENT_TASKS_NOT_CONFIGURED",
            "任务服务尚未配置",
          );
          return;
        }
        const parsed = createTaskSessionRequestSchema.safeParse(
          await readJson<unknown>(request),
        );
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "任务会话参数无效");
          return;
        }
        const taskId = decodeURIComponent(taskSessionMatch[1]);
        writeJson(response, 200, {
          data: await options.taskController.createSession(
            taskId,
            parsed.data,
          ),
        });
        return;
      }
      const taskMatch = url.pathname.match(/^\/api\/agent\/tasks\/([^/]+)$/);
      if (taskMatch) {
        if (!options.taskController) {
          writeError(
            response,
            503,
            "AGENT_TASKS_NOT_CONFIGURED",
            "任务服务尚未配置",
          );
          return;
        }
        const taskId = decodeURIComponent(taskMatch[1]);
        if (request.method === "GET") {
          writeJson(response, 200, {
            data: await options.taskController.get(taskId),
          });
          return;
        }
        if (request.method === "PATCH") {
          const parsed = updateTaskRequestSchema.safeParse(
            await readJson<unknown>(request),
          );
          if (!parsed.success) {
            writeError(response, 400, "VALIDATION_ERROR", "任务更新参数无效");
            return;
          }
          writeJson(response, 200, {
            data: await options.taskController.update(taskId, parsed.data),
          });
          return;
        }
      }
      if (request.method === "GET" && url.pathname === "/api/agent/actions") {
        if (!options.actionController) {
          writeError(
            response,
            503,
            "AGENT_ACTIONS_NOT_CONFIGURED",
            "动作服务尚未配置",
          );
          return;
        }
        const taskId = url.searchParams.get("taskId")?.trim() || undefined;
        const sessionId =
          url.searchParams.get("sessionId")?.trim() || undefined;
        const status = url.searchParams.get("status")?.trim() || undefined;
        if (
          status !== undefined &&
          !agentActionStatuses.includes(
            status as (typeof agentActionStatuses)[number],
          )
        ) {
          writeError(response, 400, "VALIDATION_ERROR", "动作状态无效");
          return;
        }
        const rawLimit = url.searchParams.get("limit")?.trim();
        const limit = rawLimit === undefined ? undefined : Number(rawLimit);
        if (
          limit !== undefined &&
          (!Number.isInteger(limit) || limit < 1 || limit > 200)
        ) {
          writeError(response, 400, "VALIDATION_ERROR", "动作数量无效");
          return;
        }
        const items = await options.actionController.list({
          ...(taskId === undefined ? {} : { taskId }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(status === undefined
            ? {}
            : { status: status as (typeof agentActionStatuses)[number] }),
          ...(limit === undefined ? {} : { limit }),
        });
        writeJson(response, 200, { data: { items } });
        return;
      }
      const actionDecisionMatch = url.pathname.match(
        /^\/api\/agent\/actions\/([^/]+)\/decision$/,
      );
      if (request.method === "POST" && actionDecisionMatch) {
        if (!options.actionController) {
          writeError(
            response,
            503,
            "AGENT_ACTIONS_NOT_CONFIGURED",
            "动作服务尚未配置",
          );
          return;
        }
        const parsed = decideActionRequestSchema.safeParse(
          await readJson<unknown>(request),
        );
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "动作决策参数无效");
          return;
        }
        const actionId = decodeURIComponent(actionDecisionMatch[1]);
        writeJson(response, 200, {
          data: await options.actionController.decide(
            actionId,
            parsed.data.decision,
          ),
        });
        return;
      }
      const actionUndoMatch = url.pathname.match(
        /^\/api\/agent\/actions\/([^/]+)\/undo$/,
      );
      if (request.method === "POST" && actionUndoMatch) {
        if (!options.actionController) {
          writeError(
            response,
            503,
            "AGENT_ACTIONS_NOT_CONFIGURED",
            "动作服务尚未配置",
          );
          return;
        }
        const actionId = decodeURIComponent(actionUndoMatch[1]);
        writeJson(response, 200, {
          data: await options.actionController.undo(actionId),
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/agent/session/create") {
        const body = await readJson<{ clientRequestId: string }>(request);
        const result = await options.store.createSession(body);
        writeJson(response, 200, { data: result });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/agent/session/list") {
        writeJson(response, 200, { data: await options.store.listSessions() });
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/agent/session/get") {
        const sessionId = url.searchParams.get("sessionId")?.trim() ?? "";
        if (!sessionId) {
          writeError(response, 400, "VALIDATION_ERROR", "sessionId 不能为空");
          return;
        }
        writeJson(response, 200, {
          data: await options.store.getSession({ sessionId }),
        });
        return;
      }
      const streamMatch = url.pathname.match(
        /^\/api\/agent\/session\/([^/]+)\/stream$/,
      );
      if (request.method === "GET" && streamMatch) {
        const sessionId = decodeURIComponent(streamMatch[1]);
        const run = manager.activeForSession(sessionId);
        if (!run) {
          response.writeHead(204);
          response.end();
          return;
        }
        response.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-CraftingTable-Run-Id": run.runId,
        });
        const afterSequence = parseLastEventId(request.headers["last-event-id"]);
        for (const entry of run.journal.replay()) {
          if (entry.sequence > afterSequence) {
            response.write(entry.sse);
          }
        }
        if (run.journal.isClosed) {
          response.end();
          return;
        }
        const unsubscribeEntry = run.journal.subscribe((entry) => {
          if (entry.sequence > afterSequence) {
            response.write(entry.sse);
          }
        });
        let unsubscribeClose: () => void = () => undefined;
        const cleanup = () => {
          unsubscribeEntry();
          unsubscribeClose();
        };
        unsubscribeClose = run.journal.subscribeClose(() => {
          cleanup();
          response.end();
        });
        response.once("close", cleanup);
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/api/agent/question/answer"
      ) {
        const body = await readJson<unknown>(request);
        const parsed = answerQuestionRequestSchema.safeParse(body);
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "回答参数无效");
          return;
        }
        const activeRun = manager.get(parsed.data.runId);
        if (
          !activeRun ||
          activeRun.sessionId !== parsed.data.sessionId
        ) {
          writeError(
            response,
            409,
            "AGENT_RUN_NOT_ACTIVE",
            "运行不存在或已结束",
          );
          return;
        }
        try {
          const accepted = questionBroker.submit(parsed.data);
          writeJson(response, 200, { data: accepted });
        } catch (error) {
          if (error instanceof QuestionBrokerError) {
            writeError(response, error.status, error.code, error.message);
            return;
          }
          throw error;
        }
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === "/api/agent/ui/submit"
      ) {
        const body = await readJson<unknown>(request);
        const parsed = generativeUiSubmissionRequestSchema.safeParse(body);
        if (!parsed.success) {
          writeError(response, 400, "VALIDATION_ERROR", "表单提交参数无效");
          return;
        }
        const activeRun = manager.get(parsed.data.runId);
        if (
          !activeRun ||
          activeRun.sessionId !== parsed.data.sessionId
        ) {
          writeError(
            response,
            409,
            "AGENT_RUN_NOT_ACTIVE",
            "运行不存在或已结束",
          );
          return;
        }
        try {
          const accepted = uiBroker.submit(parsed.data);
          writeJson(response, 200, { data: accepted });
        } catch (error) {
          if (error instanceof UiBrokerError) {
            writeError(response, error.status, error.code, error.message);
            return;
          }
          throw error;
        }
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/agent/chat") {
        if (!options.core && !options.createCore) {
          writeError(
            response,
            503,
            "AGENT_NOT_CONFIGURED",
            "Agent 模型服务尚未配置",
          );
          return;
        }
        const body = await readJson<ChatRequest>(request);
        const validation = validateChat(body);
        if (validation) {
          writeError(response, 400, "VALIDATION_ERROR", validation);
          return;
        }
        const activeRun = manager.activeForSession(body.sessionId);
        if (activeRun) {
          writeError(
            response,
            409,
            "AGENT_SESSION_BUSY",
            "当前会话仍有回复正在生成",
            { runId: activeRun.runId },
          );
          return;
        }
        const userMessage = lastUserMessage(body.messages);
        if (!userMessage) {
          writeError(response, 400, "VALIDATION_ERROR", "缺少用户消息");
          return;
        }
        let retryAssistantMessageId: string | undefined;
        if (body.trigger === "regenerate-message") {
          retryAssistantMessageId = await findRetryAssistantMessageId(
            options.store,
            body.sessionId,
            userMessage.id,
          );
          if (!retryAssistantMessageId) {
            writeError(
              response,
              409,
              "AGENT_MESSAGE_NOT_RETRYABLE",
              "当前回复不能重试",
            );
            return;
          }
        }
        let taskIdForRun: string | undefined;
        if (options.taskController) {
          try {
            const session = await options.store.getSession({
              sessionId: body.sessionId,
            });
            taskIdForRun = session.session.taskId;
          } catch {
            taskIdForRun = undefined;
          }
        }
        const run = await options.store.createRun({
          sessionId: body.sessionId,
          clientRequestId: body.clientRequestId,
          userMessage: {
            id: userMessage.id,
            text: messagePartsToText(userMessage).assistantText,
          },
          ...(retryAssistantMessageId
            ? { retryAssistantMessageId }
            : {}),
        });
        if (run.replayed) {
          if (run.status !== "running") {
            writeError(
              response,
              409,
              "AGENT_REQUEST_ALREADY_PROCESSED",
              "当前请求已经处理完成",
              { runId: run.runId, status: run.status },
            );
          } else {
            writeError(
              response,
              409,
              "AGENT_SESSION_BUSY",
              "当前会话仍有回复正在生成",
              { runId: run.runId },
            );
          }
          return;
        }
        const managedRun = manager.begin({
          runId: run.runId,
          sessionId: run.sessionId,
        });
        if (managedRun.cancelledExplicitly) {
          await options.store.completeRun({
            runId: run.runId,
            status: "cancelled",
            assistantText: "",
            reasoningText: "",
          });
          manager.complete(run.runId);
          response.writeHead(204);
          response.end();
          return;
        }
        if (taskIdForRun && options.taskController) {
          await options.taskController.broadcastTaskUpdateById(taskIdForRun);
        }
        const adapter = new AgentStoreRunAdapter({
          store: options.store,
          run,
        });
        let systemContext: string | undefined;
        if (options.systemContextProvider) {
          try {
            systemContext = await options.systemContextProvider({
              sessionId: body.sessionId,
              runId: run.runId,
            });
          } catch (error) {
            logger.warn("Agent Gateway failed to recall session memory", {
              runId: run.runId,
              error,
            });
          }
        }
        let core: AgentCore;
        try {
          core =
            options.core ??
            options.createCore!({
              run,
              runStore: adapter,
              signal: managedRun.abortController.signal,
              questionBroker,
              uiBroker,
              actionBroker,
            });
        } catch (error) {
          logger.error("Agent Gateway failed to create builtin runtime", {
            runId: run.runId,
            error,
          });
          try {
            await options.store.completeRun({
              runId: run.runId,
              status: "failed",
              assistantText: "",
              reasoningText: "",
              errorCode: "AGENT_BUILTIN_RUNTIME_CREATE_FAILED",
              errorMessage: "Agent builtin runtime failed to start",
            });
          } finally {
            manager.complete(run.runId);
          }
          writeError(
            response,
            503,
            "AGENT_NOT_CONFIGURED",
            "Agent 模型服务尚未配置",
          );
          return;
        }

        const agentInput: AgentRunInput = {
          sessionId: body.sessionId,
          runId: run.runId,
          userMessageId: run.userMessageId,
          assistantMessageId: run.assistantMessageId,
          userMessage: messagePartsToText(userMessage).assistantText,
          history: uiMessagesToModelHistory(
            body.messages,
            userMessage.id,
          ),
          ...(systemContext === undefined ? {} : { systemContext }),
          ...(options.instructions === undefined
            ? {}
            : { instructions: options.instructions }),
        };
        void runAgentEventStream({
          core,
          input: agentInput,
          signal: managedRun.abortController.signal,
          runId: run.runId,
          manager,
          onEvent: (event) => {
            adapter.observe(event);
            if (
              event.type === "plan-update" &&
              taskIdForRun &&
              options.taskController
            ) {
              void options.taskController.broadcastTaskUpdateById(taskIdForRun);
            }
          },
          onEnd: async () => {
            try {
              await adapter.finalizeObserved(
                managedRun.abortController.signal.aborted,
              );
            } catch (error) {
              logger.error(
                "Agent Gateway failed to persist builtin Run terminal state",
                {
                  runId: run.runId,
                  error,
                },
              );
            } finally {
              questionBroker.clearRun(run.runId);
              uiBroker.clearRun(run.runId);
              actionBroker.clearRun(run.runId);
              if (taskIdForRun && options.taskController) {
                await options.taskController
                  .broadcastTaskUpdateById(taskIdForRun)
                  .catch(() => undefined);
              }
            }
          },
        });
        await pipeResponse(
          createSseResponse({
            manager,
            runId: run.runId,
          }),
          response,
        );
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/agent/run/cancel") {
        const body = await readJson<CancelRequest>(request);
        if (
          typeof body.sessionId !== "string" ||
          (body.runId !== undefined && typeof body.runId !== "string")
        ) {
          writeError(response, 400, "VALIDATION_ERROR", "取消参数无效");
          return;
        }
        const cancelled = manager.cancel({
          sessionId: body.sessionId,
          ...(body.runId ? { runId: body.runId } : {}),
        });
        if (!cancelled) {
          writeError(response, 404, "AGENT_RUN_NOT_ACTIVE", "运行不存在或已结束");
          return;
        }
        writeJson(response, 200, {
          data: { runId: cancelled.runId, status: "cancelled" },
        });
        return;
      }
      writeError(response, 404, "NOT_FOUND", "接口不存在");
    } catch (error) {
      logger.error("Agent Gateway request failed", {
        method: request.method,
        url: request.url,
        error,
      });
      if (!response.headersSent) {
        if (error instanceof GoHttpAgentStoreError) {
          writeError(response, error.status, error.code, error.message);
          return;
        }
        if (error instanceof TaskClientError) {
          writeError(
            response,
            error.status,
            error.code,
            error.message,
          );
          return;
        }
        if (error instanceof ActionClientError) {
          writeError(response, error.status, error.code, error.message);
          return;
        }
        if (error instanceof z.ZodError) {
          writeError(response, 400, "VALIDATION_ERROR", "请求参数无效");
          return;
        }
        writeError(
          response,
          500,
          "AGENT_GATEWAY_ERROR",
          "Agent 请求失败",
        );
      } else {
        response.destroy();
      }
    }
  });
}

export function messagePartsToText(message: {
  parts?: readonly unknown[];
}): { assistantText: string; reasoningText: string } {
  let assistantText = "";
  let reasoningText = "";
  for (const part of message.parts ?? []) {
    if (!part || typeof part !== "object") {
      continue;
    }
    const candidate = part as { type?: unknown; text?: unknown };
    if (typeof candidate.text !== "string") {
      continue;
    }
    if (candidate.type === "text") {
      assistantText += candidate.text;
    } else if (candidate.type === "reasoning") {
      reasoningText += candidate.text;
    }
  }
  return { assistantText, reasoningText };
}

function uiMessagesToModelHistory(
  messages: readonly AgentRequestMessage[],
  currentUserMessageId: string,
): ModelMessage[] {
  const currentIndex = messages.findIndex(
    (message) => message.id === currentUserMessageId,
  );
  const history: ModelMessage[] = [];
  for (const message of messages.slice(
    0,
    currentIndex < 0 ? messages.length : currentIndex,
  )) {
    if (message.role !== "user" && message.role !== "assistant") {
      continue;
    }
    const text = messagePartsToText(message).assistantText;
    if (text.trim()) {
      history.push({ role: message.role, content: text });
    }
  }
  return history;
}

function validateChat(body: ChatRequest): string | undefined {
  if (
    !body ||
    typeof body.sessionId !== "string" ||
    !body.sessionId.trim() ||
    typeof body.clientRequestId !== "string" ||
    !body.clientRequestId.trim()
  ) {
    return "会话参数无效";
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return "消息不能为空";
  }
  if (
    body.trigger !== undefined &&
    body.trigger !== "submit-message" &&
    body.trigger !== "regenerate-message"
  ) {
    return "消息触发方式无效";
  }
  return undefined;
}

async function findRetryAssistantMessageId(
  store: AgentStore,
  sessionId: string,
  userMessageId: string,
) {
  const detail = await store.getSession({ sessionId });
  return [...detail.messages]
    .reverse()
    .find(
      (message) =>
        message.role === "assistant" &&
        message.userMessageId === userMessageId &&
        (message.status === "cancelled" ||
          message.status === "failed" ||
          message.status === "interrupted"),
    )?.id;
}

function lastUserMessage(
  messages: AgentRequestMessage[],
): AgentRequestMessage | undefined {
  return [...messages].reverse().find((message) => message.role === "user");
}

function parseLastEventId(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const sequence = raw === undefined ? 0 : Number(raw);
  return Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0;
}

async function readJson<T>(request: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_048_576) {
      throw new Error("request body too large");
    }
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as T;
}

async function pipeResponse(
  source: Response,
  destination: ServerResponse,
) {
  destination.statusCode = source.status;
  source.headers.forEach((value, key) => destination.setHeader(key, value));
  if (!source.body) {
    destination.end();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const body = Readable.fromWeb(
      source.body as import("node:stream/web").ReadableStream<Uint8Array>,
    );
    body.on("error", reject);
    destination.on("finish", resolve);
    destination.on("close", resolve);
    body.pipe(destination);
  });
}

function writeJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function writeError(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) {
  writeJson(response, status, {
    error: {
      code,
      kind:
        status === 404
          ? "not_found"
          : status === 409
            ? "conflict"
            : status === 503
              ? "server"
              : "validation",
      message,
      retryable: status >= 500,
      ...(details === undefined ? {} : { details }),
    },
  });
}
