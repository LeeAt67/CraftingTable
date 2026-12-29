import { create } from "zustand";
import type { AgentError } from "@/models/agentContracts";
import type {
  AgentTask,
  AgentTaskDetail,
  AgentTaskFilter,
} from "@/models/agentTaskContracts";

export type AgentTaskLoadPhase = "idle" | "loading" | "ready" | "error";

type AgentTaskState = {
  tasks: AgentTask[];
  detailsById: Record<string, AgentTaskDetail>;
  filter: AgentTaskFilter;
  listPhase: AgentTaskLoadPhase;
  detailPhasesById: Record<string, AgentTaskLoadPhase>;
  error: AgentError | null;
};

type AgentTaskActions = {
  setTasks: (tasks: AgentTask[]) => void;
  upsertTask: (task: AgentTask) => void;
  upsertDetail: (detail: AgentTaskDetail) => void;
  setFilter: (filter: AgentTaskFilter) => void;
  setListPhase: (phase: AgentTaskLoadPhase) => void;
  setDetailPhase: (taskId: string, phase: AgentTaskLoadPhase) => void;
  setError: (error: AgentError | null) => void;
};

export const initialAgentTaskState: AgentTaskState = {
  tasks: [],
  detailsById: {},
  filter: "active",
  listPhase: "idle",
  detailPhasesById: {},
  error: null,
};

function sortTasks(tasks: AgentTask[]) {
  return [...tasks].sort((left, right) => {
    const updated = right.updatedAt.localeCompare(left.updatedAt);
    return updated !== 0 ? updated : right.id.localeCompare(left.id);
  });
}

function upsertInList(tasks: AgentTask[], task: AgentTask) {
  const exists = tasks.some((current) => current.id === task.id);
  return sortTasks(
    exists
      ? tasks.map((current) => (current.id === task.id ? task : current))
      : [task, ...tasks],
  );
}

export const useAgentTaskStore = create<AgentTaskState & AgentTaskActions>()(
  (set) => ({
    ...initialAgentTaskState,
    setTasks: (tasks) => set({ tasks: sortTasks(tasks) }),
    upsertTask: (task) =>
      set((state) => {
        const currentDetail = state.detailsById[task.id];
        return {
          tasks: upsertInList(state.tasks, task),
          detailsById: currentDetail
            ? {
                ...state.detailsById,
                [task.id]: { ...currentDetail, task },
              }
            : state.detailsById,
        };
      }),
    upsertDetail: (detail) =>
      set((state) => ({
        tasks: upsertInList(state.tasks, detail.task),
        detailsById: {
          ...state.detailsById,
          [detail.task.id]: detail,
        },
      })),
    setFilter: (filter) => set({ filter }),
    setListPhase: (listPhase) => set({ listPhase }),
    setDetailPhase: (taskId, phase) =>
      set((state) => ({
        detailPhasesById: {
          ...state.detailPhasesById,
          [taskId]: phase,
        },
      })),
    setError: (error) => set({ error }),
  }),
);

export function resetAgentTaskStore() {
  useAgentTaskStore.setState(initialAgentTaskState);
}
