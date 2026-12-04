import { createAgentCore } from "@craftingtable/agent-core";
import { createGatewayServer } from "./server";
import { loadGatewayConfig } from "./config";
import { createGatewayModelPort } from "./provider";
import { GoHttpAgentStore } from "./store/goHttpAgentStore";
import {
  createTodayRuntimeSkills,
  createTodayRuntimeTools,
} from "./tools/today";

async function main() {
  const config = loadGatewayConfig();
  const store = new GoHttpAgentStore({
    baseURL: config.goAPIURL,
    token: config.internalToken,
  });
  await store.recoverInterrupted();
  const modelPort = createGatewayModelPort(config);
  const runtimeTools = createTodayRuntimeTools(config.goAPIURL);
  const runtimeSkills = createTodayRuntimeSkills(runtimeTools);
  const instructions =
    config.agentSystemPrompt ||
    "You are CraftingTable Agent. Use tools when the user asks about their tasks, events, or schedule. Never invent data.";
  const server = createGatewayServer({
    store,
    instructions,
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
      runtime: "builtin",
      modelConfigured: modelPort !== null,
    }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
