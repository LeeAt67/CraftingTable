import type { AgentEvent } from "@craftingtable/agent-protocol";

export type AgentEventEnvelope = {
  sessionId: string;
  runId: string;
  traceId?: string;
};

export type AgentEventFactoryOptions = AgentEventEnvelope & {
  now(): Date;
  idFactory(prefix: string): string;
};

export class AgentEventFactory {
  #sequence = 0;
  readonly #options: AgentEventFactoryOptions;

  constructor(options: AgentEventFactoryOptions) {
    this.#options = options;
  }

  get lastSequence(): number {
    return this.#sequence;
  }

  create(
    type: AgentEvent["type"],
    data: unknown,
    options: { stepId?: string; traceId?: string } = {},
  ): AgentEvent {
    this.#sequence += 1;
    return {
      version: 1,
      id: this.#options.idFactory(`event-${this.#sequence}`),
      seq: this.#sequence,
      type,
      sessionId: this.#options.sessionId,
      runId: this.#options.runId,
      ...(options.traceId === undefined && this.#options.traceId === undefined
        ? {}
        : { traceId: options.traceId ?? this.#options.traceId }),
      ...(options.stepId === undefined ? {} : { stepId: options.stepId }),
      timestamp: this.#options.now().toISOString(),
      data,
    } as AgentEvent;
  }
}

