/**
 * Lifecycle primitives.
 *
 * Rule for the whole codebase: anything that subscribes, spawns, or allocates
 * returns an {@link IDisposable}, and every owner keeps a {@link DisposableStore}.
 * "Memory leak = bug" is only enforceable if disposal is uniform.
 */

export interface IDisposable {
  dispose(): void;
}

export function toDisposable(fn: () => void): IDisposable {
  let disposed = false;
  return {
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      fn();
    },
  };
}

/** Aggregated error thrown when several disposables fail during teardown. */
export class DisposeError extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super(`${String(errors.length)} disposable(s) threw during dispose`);
    this.name = 'DisposeError';
  }
}

/**
 * Owns a set of disposables and tears them down in reverse registration order
 * (mirrors construction order, so dependents die before their dependencies).
 */
export class DisposableStore implements IDisposable {
  readonly #items = new Set<IDisposable>();
  #disposed = false;

  get isDisposed(): boolean {
    return this.#disposed;
  }

  get size(): number {
    return this.#items.size;
  }

  /**
   * Registers `item`. If the store is already disposed, `item` is disposed
   * immediately — this keeps late async registrations from leaking.
   */
  add<T extends IDisposable>(item: T): T {
    if (this.#disposed) {
      item.dispose();
      return item;
    }
    this.#items.add(item);
    return item;
  }

  /** Removes `item` without disposing it (ownership transfer). */
  detach(item: IDisposable): void {
    this.#items.delete(item);
  }

  /** Disposes everything held so far but keeps the store usable. */
  clear(): void {
    const items = [...this.#items].reverse();
    this.#items.clear();
    const errors = disposeAllCollectingErrors(items);
    if (errors.length > 0) {
      throw new DisposeError(errors);
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.clear();
  }
}

/** Base class for services that own disposables. */
export abstract class Disposable implements IDisposable {
  protected readonly _store = new DisposableStore();

  protected _register<T extends IDisposable>(item: T): T {
    return this._store.add(item);
  }

  dispose(): void {
    this._store.dispose();
  }
}

function disposeAllCollectingErrors(items: readonly IDisposable[]): unknown[] {
  const errors: unknown[] = [];
  for (const item of items) {
    try {
      item.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}
