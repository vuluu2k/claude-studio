/** Async utilities used by streaming, task queues and UI input handling. */

import { type Clock } from './clock.js';
import { type IDisposable, toDisposable } from './disposable.js';

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason: unknown): void;
}

export function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Bridges a push source (process stdout, webview messages) to a pull
 * `AsyncIterable`, with bounded buffering so a fast producer cannot grow the
 * heap without limit.
 *
 * Backpressure policy is explicit rather than implied: when the buffer is full
 * we either drop the oldest item or fail the stream, and the caller chooses.
 */
export class AsyncQueue<T> implements AsyncIterable<T>, IDisposable {
  readonly #buffer: T[] = [];
  readonly #waiters: Deferred<IteratorResult<T>>[] = [];
  readonly #capacity: number;
  readonly #onOverflow: 'drop-oldest' | 'error';
  #closed = false;
  #failure: unknown;
  #droppedCount = 0;

  constructor(options: { capacity?: number; onOverflow?: 'drop-oldest' | 'error' } = {}) {
    this.#capacity = options.capacity ?? 10_000;
    this.#onOverflow = options.onOverflow ?? 'drop-oldest';
  }

  /** Number of items discarded because the buffer was full. */
  get droppedCount(): number {
    return this.#droppedCount;
  }

  get size(): number {
    return this.#buffer.length;
  }

  push(value: T): void {
    if (this.#closed) {
      return;
    }
    const waiter = this.#waiters.shift();
    if (waiter) {
      waiter.resolve({ value, done: false });
      return;
    }
    if (this.#buffer.length >= this.#capacity) {
      if (this.#onOverflow === 'error') {
        this.fail(new Error(`AsyncQueue overflow: capacity ${String(this.#capacity)} exceeded`));
        return;
      }
      this.#buffer.shift();
      this.#droppedCount += 1;
    }
    this.#buffer.push(value);
  }

  /** Ends the stream once buffered items are drained. */
  close(): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) {
      waiter.resolve({ value: undefined, done: true });
    }
  }

  /** Ends the stream with an error once buffered items are drained. */
  fail(error: unknown): void {
    if (this.#closed) {
      return;
    }
    this.#closed = true;
    this.#failure = error;
    for (const waiter of this.#waiters.splice(0)) {
      waiter.reject(error);
    }
  }

  dispose(): void {
    this.#buffer.length = 0;
    this.close();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      const buffered = this.#buffer.shift();
      if (buffered !== undefined) {
        yield buffered;
        continue;
      }
      if (this.#closed) {
        if (this.#failure !== undefined) {
          // Rethrow the producer's failure verbatim; wrapping it would hide the
          // original stack from whoever is consuming the stream.
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw this.#failure;
        }
        return;
      }
      const waiter = createDeferred<IteratorResult<T>>();
      this.#waiters.push(waiter);
      const result = await waiter.promise;
      if (result.done === true) {
        if (this.#failure !== undefined) {
          // Rethrow the producer's failure verbatim; wrapping it would hide the
          // original stack from whoever is consuming the stream.
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw this.#failure;
        }
        return;
      }
      yield result.value;
    }
  }
}

export interface Debounced<TArgs extends readonly unknown[]> extends IDisposable {
  (...args: TArgs): void;
  /** Runs the pending call immediately, if any. */
  flush(): void;
  cancel(): void;
}

/** Trailing-edge debounce. Used for editor-selection driven context refresh. */
export function debounce<TArgs extends readonly unknown[]>(
  fn: (...args: TArgs) => void,
  delayMs: number,
  clock: Clock,
): Debounced<TArgs> {
  let timer: IDisposable | undefined;
  let pending: TArgs | undefined;

  const invoke = (): void => {
    timer = undefined;
    const args = pending;
    pending = undefined;
    if (args) {
      fn(...args);
    }
  };

  const debounced = ((...args: TArgs): void => {
    pending = args;
    timer?.dispose();
    timer = clock.setTimeout(invoke, delayMs);
  }) as Debounced<TArgs>;

  debounced.flush = (): void => {
    if (timer) {
      timer.dispose();
      invoke();
    }
  };
  debounced.cancel = (): void => {
    timer?.dispose();
    timer = undefined;
    pending = undefined;
  };
  debounced.dispose = (): void => {
    debounced.cancel();
  };
  return debounced;
}

/**
 * Leading-edge throttle with a trailing call. Used for streaming token updates
 * so the webview repaints at a bounded rate instead of once per chunk.
 */
export function throttle<TArgs extends readonly unknown[]>(
  fn: (...args: TArgs) => void,
  intervalMs: number,
  clock: Clock,
): Debounced<TArgs> {
  let lastRun = Number.NEGATIVE_INFINITY;
  let timer: IDisposable | undefined;
  let pending: TArgs | undefined;

  const run = (args: TArgs): void => {
    lastRun = clock.monotonicNow();
    fn(...args);
  };

  const throttled = ((...args: TArgs): void => {
    const elapsed = clock.monotonicNow() - lastRun;
    if (elapsed >= intervalMs) {
      run(args);
      return;
    }
    pending = args;
    timer ??= clock.setTimeout(() => {
      timer = undefined;
      const next = pending;
      pending = undefined;
      if (next) {
        run(next);
      }
    }, intervalMs - elapsed);
  }) as Debounced<TArgs>;

  throttled.flush = (): void => {
    const next = pending;
    pending = undefined;
    timer?.dispose();
    timer = undefined;
    if (next) {
      run(next);
    }
  };
  throttled.cancel = (): void => {
    timer?.dispose();
    timer = undefined;
    pending = undefined;
  };
  throttled.dispose = (): void => {
    throttled.cancel();
  };
  return throttled;
}

/** Rejects with `reason` if `signal` aborts before `promise` settles. */
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason as Error);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/** Converts an AbortSignal into a disposable subscription. */
export function onAbort(signal: AbortSignal, handler: () => void): IDisposable {
  if (signal.aborted) {
    handler();
    return toDisposable(() => undefined);
  }
  signal.addEventListener('abort', handler, { once: true });
  return toDisposable(() => {
    signal.removeEventListener('abort', handler);
  });
}
