import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bot, CalendarDays, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { saveAgentTaskLaunchHandoff } from "@/controllers/agentTaskLaunchHandoff";
import { useAgentTaskEffect } from "@/controllers/effects/useAgentTaskEffect";
import type { AgentTaskSourceInput } from "@/models/agentTaskContracts";

export type AgentTaskLauncherSource =
  | {
      type: "today_item";
      id: string;
      title: string;
      date: string;
      timezone: string;
      status?: "unplanned" | "planned" | "done";
    }
  | {
      type: "doc";
      id: string;
      title: string;
      selectionText?: string;
    };

type Props = {
  open: boolean;
  source: AgentTaskLauncherSource | null;
  onClose: () => void;
  prepare?: () => void | boolean | Promise<void | boolean>;
};

const todayStatusLabels: Record<string, string> = {
  unplanned: "未安排",
  planned: "已计划",
  done: "已完成",
};

export function AgentTaskLauncher({
  open,
  source,
  onClose,
  prepare,
}: Props) {
  const navigate = useNavigate();
  const taskEffect = useAgentTaskEffect();
  const [instruction, setInstruction] = useState("");
  const [includeSelection, setIncludeSelection] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    setInstruction("");
    setIncludeSelection(true);
    setSubmitting(false);
    setError(null);
    submittingRef.current = false;
  }, [open, source?.id, source?.type]);

  const hasSelection =
    source?.type === "doc" && Boolean(source.selectionText?.trim());

  const submit = async () => {
    if (!source || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const prepared = await prepare?.();
      if (prepared === false) {
        setError("文档尚未保存成功，暂时无法交给 Agent，请先处理保存问题后重试");
        return;
      }
      const sourceInput: AgentTaskSourceInput =
        source.type === "today_item"
          ? {
              type: "today_item",
              id: source.id,
              date: source.date,
              timezone: source.timezone,
            }
          : {
              type: "doc",
              id: source.id,
              ...(hasSelection && includeSelection
                ? { selection: { text: source.selectionText! } }
                : {}),
            };
      const normalizedInstruction = instruction.trim();
      const [created, createError] = await taskEffect.createTaskFromSource({
        source: sourceInput,
        ...(normalizedInstruction ? { instruction: normalizedInstruction } : {}),
        clientRequestId: globalThis.crypto.randomUUID(),
      });
      if (createError || !created) {
        setError(createError?.message || "创建任务失败，请重试");
        return;
      }
      saveAgentTaskLaunchHandoff({
        taskId: created.task.id,
        sessionId: created.session.id,
        prompt: created.task.goal,
        clientRequestId: globalThis.crypto.randomUUID(),
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      onClose();
      navigate(`/agent/tasks/${created.task.id}`);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message
          : "创建任务失败，请重试",
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submittingRef.current) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="min-w-0 space-y-4"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bot aria-hidden="true" size={18} className="text-brand" />
              交给 Agent
            </DialogTitle>
            <DialogDescription>
              基于来源创建一个持续任务，并立即发送首轮指令。
            </DialogDescription>
          </DialogHeader>

          {source && (
            <div
              aria-label="任务来源"
              className="min-w-0 space-y-2 rounded-xl border border-border bg-surfaceSubtle p-3"
            >
              <div className="flex min-w-0 items-start gap-2">
                {source.type === "today_item" ? (
                  <CalendarDays
                    aria-hidden="true"
                    size={15}
                    className="mt-0.5 shrink-0 text-textSecondary"
                  />
                ) : (
                  <FileText
                    aria-hidden="true"
                    size={15}
                    className="mt-0.5 shrink-0 text-textSecondary"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-words [overflow-wrap:anywhere] text-sm font-medium text-textPrimary">
                    {source.title || (source.type === "doc" ? "未命名文档" : "未命名事项")}
                  </p>
                  <p className="mt-0.5 text-xs text-textSecondary">
                    {source.type === "today_item"
                      ? [
                          "Today",
                          source.date,
                          source.status
                            ? todayStatusLabels[source.status] ?? source.status
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "文档"}
                  </p>
                </div>
              </div>

              {source.type === "doc" && hasSelection && (
                <div className="min-w-0 space-y-1.5 border-t border-border/70 pt-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-textPrimary">
                    <input
                      type="checkbox"
                      checked={includeSelection}
                      onChange={(event) =>
                        setIncludeSelection(event.target.checked)
                      }
                      className="size-3.5 rounded border-border accent-brand"
                    />
                    携带选中内容
                  </label>
                  <blockquote
                    aria-label="选中内容预览"
                    className={`max-h-28 overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg border border-border bg-background px-2.5 py-2 text-xs leading-5 ${
                      includeSelection
                        ? "text-textBody"
                        : "text-textSecondary line-through opacity-70"
                    }`}
                  >
                    {source.selectionText}
                  </blockquote>
                  {!includeSelection && (
                    <p className="text-xs text-textSecondary">
                      已取消携带选区，将只携带文档引用。
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="agent-task-launch-instruction"
              className="block text-xs font-medium text-textSecondary"
            >
              指令（可选）
            </label>
            <Textarea
              id="agent-task-launch-instruction"
              value={instruction}
              maxLength={4_000}
              rows={3}
              onChange={(event) => setInstruction(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey)
                ) {
                  event.preventDefault();
                  void submit();
                }
              }}
              placeholder="例如：帮我拆解并安排到明天"
              className="min-w-0 text-sm"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="break-words [overflow-wrap:anywhere] rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={submitting}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={submitting || !source}
              aria-busy={submitting}
            >
              {submitting ? "正在创建…" : "交给 Agent"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
