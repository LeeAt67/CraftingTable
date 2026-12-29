import { defineConfig, devices } from "@playwright/test";

const apiPort = process.env.E2E_API_PORT ?? process.env.API_PORT ?? "3101";
const gatewayPort = process.env.E2E_AGENT_GATEWAY_PORT ?? "3002";
const fakeAgentPort = process.env.E2E_FAKE_AGENT_PORT ?? "3201";
const webPort = process.env.E2E_WEB_PORT ?? "4174";
const apiURL = `http://127.0.0.1:${apiPort}`;
const gatewayURL = `http://127.0.0.1:${gatewayPort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["**/*.e2e.ts", "**/*.spec.ts"],
  testIgnore: "**/modules/agent/reasoning.e2e.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node scripts/fakeAgentProvider.mjs",
      url: `http://127.0.0.1:${fakeAgentPort}/healthz`,
      reuseExistingServer: false,
      env: {
        FAKE_AGENT_PORT: fakeAgentPort,
      },
    },
    {
      command: "pnpm e2e:api",
      url: `http://127.0.0.1:${apiPort}/api/v1/categories`,
      reuseExistingServer: false,
      env: {
        API_PORT: apiPort,
      },
    },
    {
      command: "pnpm --filter @craftingtable/agent-gateway start",
      url: `${gatewayURL}/healthz`,
      reuseExistingServer: false,
      env: {
        AGENT_GATEWAY_PORT: gatewayPort,
        CRAFTINGTABLE_GO_API_URL: apiURL,
        CRAFTINGTABLE_INTERNAL_TOKEN: "e2e-internal-token",
        KNOWLEDGE_SERVICE_URL: "http://127.0.0.1:3003",
        KNOWLEDGE_INTERNAL_TOKEN: "e2e-knowledge-token",
        CRAFTINGTABLE_AGENT_BASE_URL: `http://127.0.0.1:${fakeAgentPort}/v1`,
        CRAFTINGTABLE_AGENT_API_KEY: "e2e-test-key",
        CRAFTINGTABLE_AGENT_MODEL: "e2e-fake",
      },
    },
    {
      command: `pnpm exec vite build --mode e2e && pnpm exec vite preview --mode e2e --host 127.0.0.1 --port ${webPort}`,
      url: `http://127.0.0.1:${webPort}`,
      reuseExistingServer: false,
      env: {
        AGENT_GATEWAY_URL: gatewayURL,
        VITE_API_PROXY_TARGET: apiURL,
      },
    },
  ],
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
