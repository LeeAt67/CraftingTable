import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import {
  createAgent,
  type AgentContext,
  type AgentStore,
  type SkillDefinition,
} from "@craftingtable/agent";
import type {
  AgentCore,
  AgentRunInput,
} from "@craftingtable/agent-core";
import type { ModelMessage } from "@craftingtable/agent-model";
import {
  createAgentUIStreamResponse,
  type LanguageModel,
  type ToolSet,
  type UIMessage,
} from "ai";
import { RunManager } from "./runs/manager";
import {
  AgentStoreRunAdapter,
  type BuiltinCoreFactory,
} from "./runtime/builtin";
import {
  createAgentEventStream,
  createSseResponse,
} from "./runtime/sse";
import type { GatewayRuntime } from "./runtime/selectRuntime";

type GatewayServerOptions<TOOLS extends ToolSet> = {
  store: AgentStore;
  model: LanguageModel | null;
  runtime?: GatewayRuntime;
  core?: AgentCore;
  createCore?: BuiltinCoreFactory;
  instructions?: string;
  tools: TOOLS;
  skills: readonly SkillDefinition[];
  maxSteps: number;
  logger?: Pick<Console, "error" | "warn">;
};

type ChatRequest = {
  sessionId: string;
  clientRequestId: string;
  trigger?: "submit-message" | "regenerate-message";
  messages: UIMessage[];
};

type CancelRequest = {
  sessionId: string;
  runId?: string;
};

export function createGatewayServer<TOOLS extends ToolSet>(
  options: GatewayServerOptions<TOOLS>,
) {
  const manager = new RunManager();
  const logger = options.logger ?? console;
  const runtime = options.runtime ?? "ai-sdk";

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/healthz") {
        writeJson(response, 200, { data: { status: "ok" } });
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
        for (const entry of run.journal.replay()) {
          response.write(entry.sse);
        }
        const unsubscribe = run.journal.subscribe((entry) => {
          response.write(entry.sse);
        });
        response.on("close", unsubscribe);
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/agent/chat") {
        if (
          runtime === "ai-sdk" &&
          !options.model
        ) {
          writeError(
            response,
            503,
            "AGENT_NOT_CONFIGURED",
            "Agent 模型服务尚未配置",
          );
          return;
        }
        if (
          runtime === "builtin" &&
          !options.core &&
          !options.createCore
        ) {
          writeError(
            response,
            503,
            "AGENT_NOT_CONFIGURED",
            "Agent builtin runtime 尚未配置",
          );
          return;
        }
        const body = await readJson<ChatRequest>(request);
        const validation = validateChat(body);
        if (validation) {
          writeError(response, 400, "VALIDATION_ERROR", validation);
          return;
        }
        if (manager.activeForSession(body.sessionId)) {
          writeError(
            response,
            409,
            "AGENT_SESSION_BUSY",
            "当前会话仍有回复正在生成",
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
        if (runtime === "builtin") {
          const adapter = new AgentStoreRunAdapter({
            store: options.store,
            run,
          });
          let core: AgentCore;
          try {
            core =
              options.core ??
              options.createCore!({
                run,
                runStore: adapter,
                signal: managedRun.abortController.signal,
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
              "Agent builtin runtime 尚未配置",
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
            ...(options.instructions === undefined
              ? {}
              : { instructions: options.instructions }),
          };
          const stream = createAgentEventStream({
            core,
            input: agentInput,
            signal: managedRun.abortController.signal,
            runId: run.runId,
            manager,
            onEvent: (event) => adapter.observe(event),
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
              }
            },
          });
          await pipeResponse(
            createSseResponse({
              manager,
              runId: run.runId,
              stream,
            }),
            response,
          );
          return;
        }
        if (!options.model) {
          throw new Error("AI SDK model is not configured");
        }
        const context: AgentContext = { runId: run.runId };
        const agent = createAgent({
          model: options.model,
          instructions: options.instructions,
          tools: options.tools,
          skills: options.skills,
          store: options.store,
          context,
          initialModelStepId: run.initialModelStepId,
          maxSteps: options.maxSteps,
        });
        const streamResponse = await createAgentUIStreamResponse({
          agent,
          uiMessages: body.messages,
          abortSignal: managedRun.abortController.signal,
          headers: { "x-craftingtable-run-id": run.runId },
          messageMetadata: () => ({ runId: run.runId }),
          onUIMessageStepEnd: async ({ responseMessage }) => {
            const text = messagePartsToText(responseMessage);
            managedRun.assistantText = text.assistantText;
            managedRun.reasoningText = text.reasoningText;
            await options.store.updateAssistantParts({
              runId: run.runId,
              ...text,
            });
          },
          onEnd: async (event) => {
            const text = messagePartsToText(event.responseMessage);
            managedRun.assistantText = text.assistantText;
            managedRun.reasoningText = text.reasoningText;
            if (event.isCancelled && !managedRun.cancelledExplicitly) {
              return;
            }
            const status =
              event.isAborted || event.outcome.status === "aborted"
                ? "cancelled"
                : event.outcome.status === "failed"
                  ? "failed"
                  : event.outcome.status === "completed"
                    ? "completed"
                    : "interrupted";
            try {
              await options.store.completeRun({
                runId: run.runId,
                status,
                ...text,
                ...(status === "failed"
                  ? {
                      errorCode: "AGENT_GATEWAY_STREAM_FAILED",
                      errorMessage: "Agent 服务执行失败",
                    }
                  : {}),
              });
            } catch (error) {
              logger.error("Agent Gateway failed to persist Run terminal state", {
                runId: run.runId,
                error,
              });
            } finally {
              manager.complete(run.runId);
            }
          },
          onError: (error) => {
            logger.error("Agent Gateway stream failed", {
              runId: run.runId,
              error,
            });
            return "Agent 服务暂时不可用";
          },
          consumeSseStream: ({ stream }) =>
            manager.consumeSseStream(run.runId, stream),
        });
        await pipeResponse(streamResponse, response);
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
  messages: readonly UIMessage[],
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

function lastUserMessage(messages: UIMessage[]): UIMessage | undefined {
  return [...messages].reverse().find((message) => message.role === "user");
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
    },
  });
}
