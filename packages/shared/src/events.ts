/**
 * Event primitives (VS Code-style `Event<T>`), so extension and core share one
 * subscription shape and one disposal story.
 */

import { type IDisposable, toDisposable } from './disposable.js';

export type Listener<T> = (value: T) => void;

/** Subscribing returns the unsubscribe handle. */
export type Event<T> = (listener: Listener<T>) => IDisposable;

export interface EmitterOptions {
  /** Called when a listener throws, so one bad subscriber cannot break fan-out. */
  readonly onListenerError?: (error: unknown) => void;
}

export class Emitter<T> implements IDisposable {
  /** Array (not Set) so fire() iterates a stable snapshot cheaply. */
  #listeners: Listener<T>[] = [];
  #disposed = false;
  readonly #onListenerError: ((error: unknown) => void) | undefined;

  constructor(options: EmitterOptions = {}) {
    this.#onListenerError = options.onListenerError;
  }

  get listenerCount(): number {
    return this.#listeners.length;
  }

  readonly event: Event<T> = (listener) => {
    if (this.#disposed) {
      return toDisposable(() => undefined);
    }
    this.#listeners.push(listener);
    return toDisposable(() => {
      const index = this.#listeners.indexOf(listener);
      if (index !== -1) {
        this.#listeners.splice(index, 1);
      }
    });
  };

  /**
   * Notifies current subscribers. Iterates a snapshot, so a listener that
   * unsubscribes (or subscribes) during dispatch cannot corrupt the walk.
   */
  fire(value: T): void {
    if (this.#disposed) {
      return;
    }
    for (const listener of [...this.#listeners]) {
      try {
        listener(value);
      } catch (error) {
        if (this.#onListenerError) {
          this.#onListenerError(error);
        } else {
          throw error;
        }
      }
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#listeners = [];
  }
}

/** Resolves on the first `event` emission, or rejects if `signal` aborts first. */
export function once<T>(event: Event<T>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason as Error);
      return;
    }
    const subscription = event((value) => {
      cleanup();
      resolve(value);
    });
    const onAbort = (): void => {
      cleanup();
      reject(signal?.reason as Error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    function cleanup(): void {
      subscription.dispose();
      signal?.removeEventListener('abort', onAbort);
    }
  });
}
