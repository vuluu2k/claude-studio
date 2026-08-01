/**
 * Every step a run takes, bounded.
 *
 * A long session streams tens of thousands of events. Without a cap the
 * extension host heap grows for as long as the window is open, so the store
 * evicts oldest-first — the full history lives in the Claude Code session and
 * is reachable by resume.
 *
 * Sequence numbers are assigned once and never reused. Eviction removes entries
 * but does not renumber them: a UI holding `seq` 4 must not find it pointing at
 * a different event after a trim.
 */

import { Emitter, type Clock, type EngineEvent, type IDisposable } from '@claude-studio/shared';

export interface TimelineEntry {
  readonly seq: number;
  readonly taskId: string;
  readonly runId: string;
  readonly timestamp: number;
  readonly event: EngineEvent;
}

export interface TimelineFilter {
  readonly taskId?: string;
  readonly kinds?: readonly EngineEvent['kind'][];
}

export interface TimelineStoreOptions {
  readonly clock: Clock;
  /** Maximum retained entries. Older ones are evicted first. */
  readonly retention: number;
}

export class TimelineStore implements IDisposable {
  readonly #entries: TimelineEntry[] = [];
  readonly #emitter = new Emitter<TimelineEntry>();
  readonly #options: TimelineStoreOptions;
  #nextSeq = 0;

  constructor(options: TimelineStoreOptions) {
    this.#options = options;
  }

  readonly onDidRecord = (listener: (entry: TimelineEntry) => void): IDisposable =>
    this.#emitter.event(listener);

  record(taskId: string, runId: string, event: EngineEvent): TimelineEntry {
    const entry: TimelineEntry = {
      seq: this.#nextSeq,
      taskId,
      runId,
      timestamp: this.#options.clock.now(),
      event,
    };
    this.#nextSeq += 1;

    this.#entries.push(entry);
    if (this.#entries.length > this.#options.retention) {
      this.#entries.splice(0, this.#entries.length - this.#options.retention);
    }

    this.#emitter.fire(entry);
    return entry;
  }

  entries(filter: TimelineFilter = {}): readonly TimelineEntry[] {
    const kinds = filter.kinds === undefined ? undefined : new Set(filter.kinds);
    return this.#entries.filter(
      (entry) =>
        (filter.taskId === undefined || entry.taskId === filter.taskId) &&
        (kinds === undefined || kinds.has(entry.event.kind)),
    );
  }

  clear(): void {
    this.#entries.length = 0;
  }

  dispose(): void {
    this.#emitter.dispose();
    this.clear();
  }
}
