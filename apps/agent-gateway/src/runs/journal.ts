export type JournalEntry = {
  sequence: number;
  sse: string;
};

export class RunJournal {
  private readonly entries: JournalEntry[] = [];
  private readonly listeners = new Set<(entry: JournalEntry) => void>();
  private nextSequence = 1;

  append(sse: string): JournalEntry {
    const entry = { sequence: this.nextSequence++, sse };
    this.entries.push(entry);
    for (const listener of this.listeners) {
      listener(entry);
    }
    return entry;
  }

  replay(): readonly JournalEntry[] {
    return this.entries;
  }

  subscribe(listener: (entry: JournalEntry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
