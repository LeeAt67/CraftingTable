import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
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
      "@craftingtable/agent-react": fileURLToPath(
        new URL("./packages/agent-react/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/testSetup.ts"],
    css: true,
    include: [
      "tests/**/*.test.{ts,tsx}",
      "packages/**/*.test.{ts,tsx}",
      "apps/**/*.test.{ts,tsx}",
    ],
  },
});
