import { PixelCatMark } from "@/components/icons";

export function AgentEmptyState({ hasSession }: { hasSession: boolean }) {
  return (
    <div className="grid min-h-full place-items-center px-5 py-10">
      <div className="max-w-lg -translate-y-8 text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-brandSoft text-brand">
          <PixelCatMark className="h-7 w-auto" />
        </div>
        <h2 className="mt-5 text-xl font-semibold text-textPrimary">
          {hasSession ? "继续这段对话" : "今天想聊点什么？"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-textSecondary">
          {hasSession
            ? "在下方继续补充内容，Agent 会结合当前会话上下文处理。"
            : "想做什么直接说，整理笔记、拆解任务、查找资料都可以。"}
        </p>
      </div>
    </div>
  );
}
