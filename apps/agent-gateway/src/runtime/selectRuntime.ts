export const gatewayRuntimes = ["ai-sdk", "builtin"] as const;

export type GatewayRuntime = (typeof gatewayRuntimes)[number];

export function selectRuntime(
  value: string | undefined,
  fallback: GatewayRuntime = "ai-sdk",
): GatewayRuntime {
  const normalized = value?.trim() || fallback;
  if (gatewayRuntimes.includes(normalized as GatewayRuntime)) {
    return normalized as GatewayRuntime;
  }
  throw new Error(
    `AGENT_RUNTIME must be one of: ${gatewayRuntimes.join(", ")}`,
  );
}

