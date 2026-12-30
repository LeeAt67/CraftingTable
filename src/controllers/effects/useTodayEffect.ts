import { useEffect, useMemo } from "react";
import { toast } from "sonner";
import { useTodayStore } from "@/controllers/stores/todayStore";
import type {
  CreateItemInput,
  TodayLoadOptions,
  TodayModel,
} from "@/models/contracts";
import { todayModel } from "@/models/todayModel";

type Notifier = {
  success: (message: string) => void;
  error: (message: string) => void;
};

const defaultNotifier: Notifier = {
  success: (message) => toast.success(message),
  error: (message) => toast.error(message),
};

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : "操作失败，请重试";
}

export function createTodayEffect(
  model: TodayModel,
  notify: Notifier = defaultNotifier,
) {
  let latestRequestId = 0;

  const loadToday = async (options?: TodayLoadOptions) => {
    const requestId = ++latestRequestId;
    useTodayStore.getState().setLoading();
    try {
      const [items, categories] = await Promise.all([
        model.listToday(options),
        model.listCategories(),
      ]);
      if (requestId !== latestRequestId) return;
      useTodayStore.getState().setReady(items, categories);
    } catch (error) {
      if (requestId !== latestRequestId) return;
      const message = messageOf(error);
      useTodayStore.getState().setError(message);
      notify.error(message);
    }
  };

  const invalidateToday = () => {
    latestRequestId += 1;
  };

  const createItem = async (input: CreateItemInput) => {
    try {
      const item = await model.createItem(input);
      useTodayStore.getState().addItem(item);
      notify.success("已加入今日");
      return item;
    } catch (error) {
      notify.error(messageOf(error));
      throw error;
    }
  };

  const completeItem = async (id: string) => {
    try {
      const item = await model.completeItem(id);
      useTodayStore.getState().replaceItem(item);
      notify.success("已完成");
    } catch (error) {
      notify.error(messageOf(error));
      throw error;
    }
  };

  const uncompleteItem = async (id: string) => {
    try {
      const item = await model.uncompleteItem(id);
      useTodayStore.getState().replaceItem(item);
      notify.success("已恢复");
    } catch (error) {
      notify.error(messageOf(error));
      throw error;
    }
  };

  return {
    loadToday,
    retryToday: loadToday,
    invalidateToday,
    createItem,
    completeItem,
    uncompleteItem,
  };
}

export function useTodayEffect(
  model: TodayModel = todayModel,
  options: TodayLoadOptions = {},
) {
  const effect = useMemo(() => createTodayEffect(model), [model]);
  const date = options.date;
  const timezone = options.timezone;
  const loadOptions = useMemo<TodayLoadOptions>(
    () => ({
      ...(date ? { date } : {}),
      ...(timezone ? { timezone } : {}),
    }),
    [date, timezone],
  );

  useEffect(() => {
    void effect.loadToday(loadOptions);
    return () => effect.invalidateToday();
  }, [effect, loadOptions]);

  return useMemo(
    () => ({
      ...effect,
      retryToday: () => effect.loadToday(loadOptions),
    }),
    [effect, loadOptions],
  );
}
