import { RunJournal } from "./journal";

export type GatewayRun = {
  runId: string;
  sessionId: string;
  abortController: AbortController;
  journal: RunJournal;
  assistantText: string;
  reasoningText: string;
  cancelledExplicitly: boolean;
};

export class RunManager {
  private readonly runs = new Map<string, GatewayRun>();
  private readonly runningBySession = new Map<string, string>();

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
    this.runs.set(run.runId, run);
    this.runningBySession.set(run.sessionId, run.runId);
    return run;
  }

  get(runId: string): GatewayRun | undefined {
    return this.runs.get(runId);
  }

  activeForSession(sessionId: string): GatewayRun | undefined {
    const runId = this.runningBySession.get(sessionId);
    return runId ? this.runs.get(runId) : undefined;
  }

  cancel(sessionId: string, runId: string): boolean {
    const run = this.runs.get(runId);
    if (!run || run.sessionId !== sessionId) {
      return false;
    }
    run.cancelledExplicitly = true;
    run.abortController.abort();
    return true;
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
      // The main response remains authoritative; journal failures stay local.
    } finally {
      reader.releaseLock();
    }
  }
}
