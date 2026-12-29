import type { AgentEvent } from "@craftingtable/agent-protocol";
import { encodeSseMessage } from "@craftingtable/agent-sse";
import { RunJournal } from "./journal";

type UnsequencedAgentEvent = AgentEvent extends infer Event
  ? Event extends AgentEvent
    ? Omit<Event, "seq">
    : never
  : never;

const textDecoder = new TextDecoder();

export type GatewayRun = {
  runId: string;
  sessionId: string;
  abortController: AbortController;
  journal: RunJournal;
  assistantText: string;
  reasoningText: string;
  cancelledExplicitly: boolean;
};

export type CancelRunResult = {
  runId: string;
  pending: boolean;
};

export class RunManager {
  private readonly runs = new Map<string, GatewayRun>();
  private readonly runningBySession = new Map<string, string>();
  private readonly pendingCancellations = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  begin(input: { runId: string; sessionId: string }): GatewayRun {
    const activeRunID = this.runningBySession.get(input.sessionId);
    if (activeRunID) {
      throw new Error(`Session ${input.sessionId} already has Run ${activeRunID}`);
    }
    const run: GatewayRun = {
      ...input,
      abortController: new AbortController(),
      journal: new RunJournal(),
      assistantText: "",
      reasoningText: "",
      cancelledExplicitly: false,
    };
    const pendingCancellation = this.pendingCancellations.get(input.sessionId);
    if (pendingCancellation) {
      clearTimeout(pendingCancellation);
      this.pendingCancellations.delete(input.sessionId);
      run.cancelledExplicitly = true;
      run.abortController.abort();
    }
    this.runs.set(run.runId, run);
    this.runningBySession.set(run.sessionId, run.runId);
    return run;
  }

  get(runId: string): GatewayRun | undefined {
    return this.runs.get(runId);
  }

  publishEvent(
    runId: string,
    event: UnsequencedAgentEvent,
  ): AgentEvent | undefined {
    const run = this.runs.get(runId);
    if (!run || run.journal.isClosed) {
      return undefined;
    }
    let published: AgentEvent | undefined;
    run.journal.appendWithSequence((sequence) => {
      const next = { ...event, seq: sequence } as AgentEvent;
      published = next;
      return textDecoder.decode(
        encodeSseMessage({
          event: next.type,
          id: String(sequence),
          data: JSON.stringify(next),
        }),
      );
    });
    return published;
  }

  finishEvents(runId: string, error?: unknown): void {
    this.runs.get(runId)?.journal.close(error);
  }

  activeForSession(sessionId: string): GatewayRun | undefined {
    const runId = this.runningBySession.get(sessionId);
    return runId ? this.runs.get(runId) : undefined;
  }

  cancel(input: { sessionId: string; runId?: string }): CancelRunResult | null {
    const run = input.runId
      ? this.runs.get(input.runId)
      : this.activeForSession(input.sessionId);
    if (input.runId && (!run || run.sessionId !== input.sessionId)) {
      return null;
    }
    if (!run) {
      const previous = this.pendingCancellations.get(input.sessionId);
      if (previous) {
        clearTimeout(previous);
      }
      this.pendingCancellations.set(
        input.sessionId,
        setTimeout(() => {
          this.pendingCancellations.delete(input.sessionId);
        }, 30_000),
      );
      return { runId: input.runId ?? "", pending: true };
    }
    run.cancelledExplicitly = true;
    run.abortController.abort();
    return { runId: run.runId, pending: false };
  }

  complete(runId: string): void {
    const run = this.runs.get(runId);
    if (!run) {
      return;
    }
    this.runs.delete(runId);
    if (this.runningBySession.get(run.sessionId) === runId) {
      this.runningBySession.delete(run.sessionId);
    }
  }

  async consumeSseStream(runId: string, stream: ReadableStream<string>) {
    const run = this.runs.get(runId);
    if (!run) {
      await stream.cancel();
      return;
    }
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        run.journal.append(value);
      }
    } catch {
      // 主响应是权威结果；日志写入失败只留在本地处理。
    } finally {
      run.journal.close();
      reader.releaseLock();
    }
  }
}
