import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = env.VITE_API_PROXY_TARGET ?? "http://127.0.0.1:3001";
  const gatewayTarget =
    env.AGENT_GATEWAY_URL ?? "http://127.0.0.1:3002";

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        "@craftingtable/agent-protocol": fileURLToPath(
          new URL("./packages/agent-protocol/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent": fileURLToPath(
          new URL("./packages/agent/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-sse": fileURLToPath(
          new URL("./packages/agent-sse/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-model": fileURLToPath(
          new URL("./packages/agent-model/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-core": fileURLToPath(
          new URL("./packages/agent-core/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-eval": fileURLToPath(
          new URL("./packages/agent-eval/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-interaction": fileURLToPath(
          new URL("./packages/agent-interaction/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-tools": fileURLToPath(
          new URL("./packages/agent-tools/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-skills": fileURLToPath(
          new URL("./packages/agent-skills/src/index.ts", import.meta.url),
        ),
        "@craftingtable/agent-observability": fileURLToPath(
          new URL(
            "./packages/agent-observability/src/index.ts",
            import.meta.url,
          ),
        ),
        "@craftingtable/agent-react": fileURLToPath(
          new URL("./packages/agent-react/src/index.ts", import.meta.url),
        ),
      },
    },
    server: {
      port: 5173,
      proxy: {
        "/api/agent": gatewayTarget,
        "/api": apiTarget,
      },
    },
    preview: {
      port: 4174,
      proxy: {
        "/api/agent": gatewayTarget,
        "/api": apiTarget,
      },
    },
  };
});
