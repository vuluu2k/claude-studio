import { describe, expect, it, vi } from 'vitest';

import { Disposable, DisposableStore, DisposeError, toDisposable } from './disposable.js';

describe('DisposableStore', () => {
  it('disposes in reverse registration order', () => {
    const order: string[] = [];
    const store = new DisposableStore();
    store.add(toDisposable(() => order.push('first')));
    store.add(toDisposable(() => order.push('second')));

    store.dispose();

    expect(order).toEqual(['second', 'first']);
  });

  it('disposes items registered after teardown immediately, so late async work cannot leak', () => {
    const store = new DisposableStore();
    store.dispose();
    const late = vi.fn();

    store.add(toDisposable(late));

    expect(late).toHaveBeenCalledOnce();
    expect(store.size).toBe(0);
  });

  it('disposes every item even when one throws, then reports the failures', () => {
    const store = new DisposableStore();
    const survivor = vi.fn();
    store.add(toDisposable(survivor));
    store.add(
      toDisposable(() => {
        throw new Error('boom');
      }),
    );

    expect(() => {
      store.dispose();
    }).toThrow(DisposeError);
    expect(survivor).toHaveBeenCalledOnce();
  });

  it('is idempotent', () => {
    const fn = vi.fn();
    const store = new DisposableStore();
    store.add(toDisposable(fn));

    store.dispose();
    store.dispose();

    expect(fn).toHaveBeenCalledOnce();
  });

  it('detach transfers ownership without disposing', () => {
    const fn = vi.fn();
    const store = new DisposableStore();
    const item = store.add(toDisposable(fn));

    store.detach(item);
    store.dispose();

    expect(fn).not.toHaveBeenCalled();
  });
});

describe('Disposable base class', () => {
  it('tears down registered children', () => {
    const child = vi.fn();
    class Service extends Disposable {
      constructor() {
        super();
        this._register(toDisposable(child));
      }
    }

    new Service().dispose();

    expect(child).toHaveBeenCalledOnce();
  });
});

describe('toDisposable', () => {
  it('runs the callback at most once', () => {
    const fn = vi.fn();
    const disposable = toDisposable(fn);

    disposable.dispose();
    disposable.dispose();

    expect(fn).toHaveBeenCalledOnce();
  });
});
