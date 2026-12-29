import { defineConfig, devices } from "@playwright/test";

const apiPort = process.env.API_PORT ?? "3101";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["**/*.e2e.ts", "**/*.spec.ts"],
  testIgnore: "**/modules/agent/reasoning.e2e.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4174",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "node scripts/fakeAgentProvider.mjs",
      url: "http://127.0.0.1:3201/healthz",
      reuseExistingServer: false,
    },
    {
      command: "pnpm e2e:api",
      url: `http://127.0.0.1:${apiPort}/api/v1/categories`,
      reuseExistingServer: false,
    },
    {
      command: "pnpm --filter @craftingtable/agent-gateway start",
      url: "http://127.0.0.1:3002/healthz",
      reuseExistingServer: false,
      env: {
        AGENT_GATEWAY_PORT: "3002",
        CRAFTINGTABLE_GO_API_URL: `http://127.0.0.1:${apiPort}`,
        CRAFTINGTABLE_INTERNAL_TOKEN: "e2e-internal-token",
        KNOWLEDGE_SERVICE_URL: "http://127.0.0.1:3003",
        KNOWLEDGE_INTERNAL_TOKEN: "e2e-knowledge-token",
        CRAFTINGTABLE_AGENT_BASE_URL: "http://127.0.0.1:3201/v1",
        CRAFTINGTABLE_AGENT_API_KEY: "e2e-test-key",
        CRAFTINGTABLE_AGENT_MODEL: "e2e-fake",
      },
    },
    {
      command: "pnpm e2e:web",
      url: "http://127.0.0.1:4174",
      reuseExistingServer: false,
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
