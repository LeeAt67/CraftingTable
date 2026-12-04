import { createGatewayServer } from "./server";
import { loadGatewayConfig } from "./config";
import { createGatewayModel } from "./provider";
import { GoHttpAgentStore } from "./store/goHttpAgentStore";
import { createTodayTools } from "./tools/today";

async function main() {
  const config = loadGatewayConfig();
  const store = new GoHttpAgentStore({
    baseURL: config.goAPIURL,
    token: config.internalToken,
  });
  await store.recoverInterrupted();
  const model = createGatewayModel(config);
  const server = createGatewayServer({
    store,
    model,
    instructions:
      config.agentSystemPrompt ||
      "You are CraftingTable Agent. Use tools when the user asks about their tasks, events, or schedule. Never invent data.",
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
      modelConfigured: model !== null,
    }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
