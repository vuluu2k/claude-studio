/**
 * Injectable time. Timeline entries, task durations and retry backoff all read
 * the clock; tests need those deterministic, so nothing calls `Date.now()`
 * directly (enforced by the `no-restricted-syntax` ESLint rule).
 */

import { type IDisposable, toDisposable } from './disposable.js';

export interface Clock {
  /** Wall-clock epoch milliseconds — for timestamps shown to the user. */
  now(): number;
  /** Monotonic milliseconds — for measuring elapsed time. Never goes backwards. */
  monotonicNow(): number;
  setTimeout(handler: () => void, delayMs: number): IDisposable;
  setInterval(handler: () => void, intervalMs: number): IDisposable;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  monotonicNow: () => performance.now(),
  setTimeout(handler, delayMs) {
    const handle = setTimeout(handler, delayMs);
    return toDisposable(() => {
      clearTimeout(handle);
    });
  },
  setInterval(handler, intervalMs) {
    const handle = setInterval(handler, intervalMs);
    return toDisposable(() => {
      clearInterval(handle);
    });
  },
};

/** Manually advanced clock for tests. */
export class FakeClock implements Clock {
  #now: number;
  #seq = 0;
  readonly #timers = new Map<number, { at: number; handler: () => void; intervalMs?: number }>();

  constructor(startEpochMs = 0) {
    this.#now = startEpochMs;
  }

  now(): number {
    return this.#now;
  }

  monotonicNow(): number {
    return this.#now;
  }

  setTimeout(handler: () => void, delayMs: number): IDisposable {
    const id = this.#seq++;
    this.#timers.set(id, { at: this.#now + delayMs, handler });
    return toDisposable(() => this.#timers.delete(id));
  }

  setInterval(handler: () => void, intervalMs: number): IDisposable {
    const id = this.#seq++;
    this.#timers.set(id, { at: this.#now + intervalMs, handler, intervalMs });
    return toDisposable(() => this.#timers.delete(id));
  }

  /** Advances time and runs every timer that comes due, in chronological order. */
  advance(ms: number): void {
    const target = this.#now + ms;
    for (;;) {
      const due = [...this.#timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at);
      const next = due[0];
      if (!next) {
        break;
      }
      const [id, timer] = next;
      this.#now = timer.at;
      if (timer.intervalMs === undefined) {
        this.#timers.delete(id);
      } else {
        this.#timers.set(id, { ...timer, at: timer.at + timer.intervalMs });
      }
      timer.handler();
    }
    this.#now = target;
  }
}
