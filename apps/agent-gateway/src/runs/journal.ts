export type JournalEntry = {
  sequence: number;
  sse: string;
};

export class RunJournal {
  private readonly entries: JournalEntry[] = [];
  private readonly listeners = new Set<(entry: JournalEntry) => void>();
  private readonly closeListeners = new Set<() => void>();
  private nextSequence = 1;
  private closed = false;

  get isClosed(): boolean {
    return this.closed;
  }

  append(sse: string): JournalEntry {
    if (this.closed) {
      throw new Error("Cannot append to a closed Run journal");
    }
    const entry = { sequence: this.nextSequence++, sse };
    this.entries.push(entry);
    for (const listener of this.listeners) {
      listener(entry);
    }
    return entry;
  }

  replay(): readonly JournalEntry[] {
    return [...this.entries];
  }

  subscribe(listener: (entry: JournalEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeClose(listener: () => void): () => void {
    if (this.closed) {
      listener();
      return () => undefined;
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.listeners.clear();
    for (const listener of this.closeListeners) {
      listener();
    }
    this.closeListeners.clear();
  }
}
