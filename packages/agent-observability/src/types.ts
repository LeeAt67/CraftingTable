export type TraceStatus = "ok" | "error" | "cancelled";

export interface TraceEvent {
  id: string;
  type: string;
  name: string;
  timestamp: string;
  sessionId?: string;
  runId?: string;
  traceId?: string;
  spanId?: string;
  stepId?: string;
  status?: TraceStatus;
  durationMs?: number;
  attributes?: unknown;
}

export interface TraceSpan {
  id: string;
  traceId: string;
  parentSpanId?: string;
  name: string;
  startedAt: string;
  endedAt?: string;
  status?: TraceStatus;
  attributes?: unknown;
}

export interface TraceMetric {
  name: string;
  value: number;
  unit: "count" | "ms" | "bytes" | "tokens" | "usd";
  timestamp: string;
  attributes?: unknown;
}

export interface TraceSink {
  record(event: TraceEvent): void;
}

