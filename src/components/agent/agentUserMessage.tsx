import type { ReactNode } from "react";

export function AgentUserMessage({ children }: { children: ReactNode }) {
  return (
    <article
      aria-label="你的消息"
      className="flex min-w-0 flex-col gap-1.5"
    >
      <div className="ml-auto max-w-[92%] rounded-2xl rounded-br-md bg-brandSoft px-3.5 py-2.5 text-textPrimary min-[768px]:max-w-[600px]">
        {children}
      </div>
    </article>
  );
}
