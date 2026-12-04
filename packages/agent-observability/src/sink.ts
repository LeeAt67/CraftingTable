import { redactTraceValue } from "./redact";
import type { TraceEvent, TraceSink } from "./types";

const DEFAULT_CAPACITY = 1_000;
const DEFAULT_MAX_BYTES = 16 * 1024;

export interface InMemoryTraceSinkOptions {
  capacity?: number;
  maxBytes?: number;
}

function assertIntegerAtLeast(
  value: number,
  label: string,
  minimum: number,
): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${label} must be an integer >= ${minimum}`);
  }
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const entry of Object.values(value)) {
    deepFreeze(entry);
  }
  return Object.freeze(value);
}

export class InMemoryTraceSink implements TraceSink {
  readonly #capacity: number;
  readonly #maxBytes: number;
  #events: readonly TraceEvent[] = Object.freeze([]);

  constructor(options: InMemoryTraceSinkOptions = {}) {
    this.#capacity = options.capacity ?? DEFAULT_CAPACITY;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    assertIntegerAtLeast(this.#capacity, "capacity", 1);
    assertIntegerAtLeast(this.#maxBytes, "maxBytes", 0);
  }

  get events(): readonly TraceEvent[] {
    return this.#events;
  }

  record(event: TraceEvent): void {
    const redacted = redactTraceValue(event, this.#maxBytes) as TraceEvent;
    const next = [...this.#events, deepFreeze(redacted)];
    if (next.length > this.#capacity) {
      next.splice(0, next.length - this.#capacity);
    }
    this.#events = Object.freeze(next);
  }

  clear(): void {
    this.#events = Object.freeze([]);
  }
}

