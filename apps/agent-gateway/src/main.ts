import { createAgentCore } from "@craftingtable/agent-core";
import { createGatewayServer } from "./server";
import { loadGatewayConfig } from "./config";
import {
  createGatewayModel,
  createGatewayModelPort,
} from "./provider";
import { GoHttpAgentStore } from "./store/goHttpAgentStore";
import {
  createTodayRuntimeSkills,
  createTodayRuntimeTools,
  createTodayTools,
} from "./tools/today";

async function main() {
  const config = loadGatewayConfig();
  const store = new GoHttpAgentStore({
    baseURL: config.goAPIURL,
    token: config.internalToken,
  });
  await store.recoverInterrupted();
  const model =
    config.agentRuntime === "ai-sdk"
      ? createGatewayModel(config)
      : null;
  const modelPort =
    config.agentRuntime === "builtin"
      ? createGatewayModelPort(config)
      : null;
  const runtimeTools = createTodayRuntimeTools(config.goAPIURL);
  const runtimeSkills = createTodayRuntimeSkills(runtimeTools);
  const instructions =
    config.agentSystemPrompt ||
    "You are CraftingTable Agent. Use tools when the user asks about their tasks, events, or schedule. Never invent data.";
  const server = createGatewayServer({
    store,
    model,
    runtime: config.agentRuntime,
    instructions,
    tools: createTodayTools(config.goAPIURL),
    skills: [
      {
        name: "today",
        title: "Today",
        description: "Read tasks, events, and daily summaries.",
        version: "1.0.0",
        instructions:
          "Load the today skill before reading the user's calendar. " +
          "Only report data returned by tools.",
        tools: ["today_search", "today_get_item", "today_summary"],
      },
    ],
    maxSteps: config.maxSteps,
    ...(modelPort
      ? {
          createCore: ({ runStore }) =>
            createAgentCore({
              model: modelPort,
              tools: runtimeTools,
              skills: runtimeSkills,
              store: runStore,
              instructions,
              policies: { maxSteps: config.maxSteps },
            }),
        }
      : {}),
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, "127.0.0.1", resolve);
  });
  console.log(
    JSON.stringify({
      level: "info",
      message: "agent gateway listening",
      port: config.port,
      runtime: config.agentRuntime,
      modelConfigured:
        config.agentRuntime === "builtin"
          ? modelPort !== null
          : model !== null,
    }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
