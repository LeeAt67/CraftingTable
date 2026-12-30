import type { AgentAction } from "@craftingtable/agent-protocol";

export type ActionWaitInput = {
  actionId: string;
  sessionId: string;
  runId: string;
  invocationId: string;
};

type Waiter = ActionWaitInput & {
  state: "pending" | "resolved";
  resolve: (action: AgentAction) => void;
  reject: (error: unknown) => void;
  signal: AbortSignal;
  onAbort: () => void;
};

type SettledAction = {
  runId: string;
  action: AgentAction;
};

export class ActionBroker {
  readonly #waiters = new Map<string, Waiter>();
  readonly #settled = new Map<string, SettledAction>();

  wait(input: ActionWaitInput, signal: AbortSignal): Promise<AgentAction> {
    if (signal.aborted) {
      return Promise.reject(
        signal.reason ?? new DOMException("Run ended", "AbortError"),
      );
    }
    const settled = this.#settled.get(input.actionId);
    if (settled) {
      this.#settled.delete(input.actionId);
      return Promise.resolve(settled.action);
    }
    if (this.#waiters.has(input.invocationId)) {
      return Promise.reject(
        new Error(`Action ${input.invocationId} is already registered`),
      );
    }

    return new Promise<AgentAction>((resolve, reject) => {
      const waiter = {} as Waiter;
      const onAbort = () => {
        if (waiter.state !== "pending") {
          return;
        }
        this.#waiters.delete(input.invocationId);
        reject(
          signal.reason ?? new DOMException("Run ended", "AbortError"),
        );
      };
      Object.assign(waiter, input, {
        state: "pending" as const,
        resolve,
        reject,
        signal,
        onAbort,
      });
      signal.addEventListener("abort", onAbort, { once: true });
      this.#waiters.set(input.invocationId, waiter);
    });
  }

  resolve(action: AgentAction): boolean {
    let matched = false;
    for (const [invocationId, waiter] of this.#waiters) {
      if (waiter.actionId !== action.id || waiter.state !== "pending") {
        continue;
      }
      waiter.state = "resolved";
      waiter.signal.removeEventListener("abort", waiter.onAbort);
      this.#waiters.delete(invocationId);
      waiter.resolve(action);
      matched = true;
    }
    if (!matched && action.runId && !this.#settled.has(action.id)) {
      this.#settled.set(action.id, { runId: action.runId, action });
    }
    return matched;
  }

  clearRun(runId: string): void {
    for (const [invocationId, waiter] of this.#waiters) {
      if (waiter.runId !== runId) {
        continue;
      }
      if (waiter.state === "pending") {
        waiter.signal.removeEventListener("abort", waiter.onAbort);
        waiter.reject(new DOMException("Run ended", "AbortError"));
      }
      this.#waiters.delete(invocationId);
    }
    for (const [actionId, settled] of this.#settled) {
      if (settled.runId === runId) {
        this.#settled.delete(actionId);
      }
    }
  }
}
