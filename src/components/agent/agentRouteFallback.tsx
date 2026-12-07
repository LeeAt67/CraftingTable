import { AgentCatStatusMark } from "@/components/icons";

export function AgentRouteFallback() {
  return (
    <div
      role="status"
      aria-label="正在加载 Agent"
      className="flex h-full min-h-40 items-center justify-center bg-background text-brand"
    >
      <AgentCatStatusMark
        streaming
        className="h-10 w-auto motion-reduce:animate-none"
      />
      <span className="sr-only">正在加载 Agent</span>
    </div>
  );
}
