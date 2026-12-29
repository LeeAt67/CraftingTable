import { useEffect, useMemo, useState } from "react";
import { ListTodo, MessageSquarePlus, Plus } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AgentErrorBanner } from "@/components/agent/agentErrorBanner";
import { AgentTaskList } from "@/components/agent/agentTaskList";
import { Button } from "@/components/ui/button";
import { useAgentEffect } from "@/controllers/effects/useAgentEffect";
import { useAgentTaskEffect } from "@/controllers/effects/useAgentTaskEffect";
import { useAgentTaskStore } from "@/controllers/stores/agentTaskStore";
import {
  taskMatchesFilter,
  type AgentTaskDetail,
} from "@/models/agentTaskContracts";

function pendingCount(detail: AgentTaskDetail | undefined) {
  if (!detail) {
    return 0;
  }
  return detail.actions.filter((action) => {
    if (!action || typeof action !== "object" || !("status" in action)) {
      return false;
    }
    return (action as { status?: unknown }).status === "pending";
  }).length;
}

export default function AgentTaskListPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const taskEffect = useAgentTaskEffect();
  const agentEffect = useAgentEffect();
  const tasks = useAgentTaskStore((state) => state.tasks);
  const detailsById = useAgentTaskStore((state) => state.detailsById);
  const filter = useAgentTaskStore((state) => state.filter);
  const setFilter = useAgentTaskStore((state) => state.setFilter);
  const listPhase = useAgentTaskStore((state) => state.listPhase);
  const error = useAgentTaskStore((state) => state.error);
  const [showCreate, setShowCreate] = useState(
    searchParams.get("new") === "task",
  );
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (searchParams.get("new") === "task") {
      setShowCreate(true);
    }
  }, [searchParams]);

  const filteredTasks = useMemo(
    () => tasks.filter((task) => taskMatchesFilter(task, filter)),
    [tasks, filter],
  );
  const pendingCounts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(detailsById).map(([taskId, detail]) => [
          taskId,
          pendingCount(detail),
        ]),
      ),
    [detailsById],
  );

  const createTask = async () => {
    if (submitting || !title.trim() || !goal.trim()) {
      return;
    }
    setSubmitting(true);
    try {
      const [task, createError] = await taskEffect.createTask({
        title: title.trim(),
        goal: goal.trim(),
      });
      if (!createError && task) {
        setTitle("");
        setGoal("");
        setShowCreate(false);
        setSearchParams({});
        navigate(`/agent/tasks/${task.id}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const createConversation = async () => {
    const [created, createError] = await agentEffect.createSession();
    if (!createError && created) {
      navigate(`/agent/${created.session.id}`);
    }
  };

  return (
    <section className="h-full min-h-0 overflow-y-auto bg-background">
      <div className="mx-auto min-w-0 max-w-[980px] px-4 py-5 min-[768px]:px-6">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-brandSoft text-brand">
                <ListTodo aria-hidden="true" size={16} />
              </span>
              <h1 className="text-lg font-semibold text-textPrimary">
                我的 Agent
              </h1>
            </div>
            <p className="mt-1.5 text-sm leading-6 text-textSecondary">
              持续任务会保留目标、计划、进度与执行记录。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => setShowCreate((current) => !current)}
            >
              <Plus aria-hidden="true" size={15} />
              新建任务
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void createConversation()}
            >
              <MessageSquarePlus aria-hidden="true" size={15} />
              新建对话
            </Button>
          </div>
        </div>

        {showCreate && (
          <form
            aria-label="新建任务"
            className="mt-4 min-w-0 space-y-3 rounded-2xl border border-border bg-surface p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void createTask();
            }}
          >
            <div>
              <label
                htmlFor="new-task-title"
                className="block text-xs font-medium text-textSecondary"
              >
                标题
              </label>
              <input
                id="new-task-title"
                autoFocus
                value={title}
                maxLength={200}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="例如：准备下周项目评审"
                className="mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand"
              />
            </div>
            <div>
              <label
                htmlFor="new-task-goal"
                className="block text-xs font-medium text-textSecondary"
              >
                目标
              </label>
              <textarea
                id="new-task-goal"
                value={goal}
                maxLength={4000}
                rows={3}
                onChange={(event) => setGoal(event.target.value)}
                placeholder="描述希望 Agent 帮你完成的结果"
                className="mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm leading-6 text-textPrimary outline-none placeholder:text-textSecondary focus-visible:ring-2 focus-visible:ring-brand"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setShowCreate(false);
                  setSearchParams({});
                }}
              >
                取消
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={submitting || !title.trim() || !goal.trim()}
              >
                {submitting ? "创建中…" : "创建任务"}
              </Button>
            </div>
          </form>
        )}

        {error && (
          <div className="mt-4">
            <AgentErrorBanner
              error={error}
              onRetry={() => void taskEffect.loadTasks(filter, { force: true })}
            />
          </div>
        )}

        <div className="mt-5">
          {listPhase === "loading" && tasks.length === 0 ? (
            <p className="text-sm text-textSecondary">正在加载任务…</p>
          ) : (
            <AgentTaskList
              tasks={filteredTasks}
              filter={filter}
              onFilterChange={setFilter}
              pendingCounts={pendingCounts}
            />
          )}
        </div>
      </div>
    </section>
  );
}
