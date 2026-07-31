import { describe, expect, it, vi } from 'vitest';

import { AsyncQueue, createDeferred, debounce, throttle, withAbort } from './async.js';
import { FakeClock } from './clock.js';

async function collect<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) {
    out.push(item);
  }
  return out;
}

describe('AsyncQueue', () => {
  it('delivers buffered items then completes on close', async () => {
    const queue = new AsyncQueue<number>();
    queue.push(1);
    queue.push(2);
    queue.close();

    await expect(collect(queue)).resolves.toEqual([1, 2]);
  });

  it('delivers items pushed after the consumer started waiting', async () => {
    const queue = new AsyncQueue<number>();
    const collected = collect(queue);

    await Promise.resolve();
    queue.push(42);
    queue.close();

    await expect(collected).resolves.toEqual([42]);
  });

  it('drops the oldest item when capacity is exceeded', async () => {
    const queue = new AsyncQueue<number>({ capacity: 2 });
    queue.push(1);
    queue.push(2);
    queue.push(3);
    queue.close();

    await expect(collect(queue)).resolves.toEqual([2, 3]);
    expect(queue.droppedCount).toBe(1);
  });

  it('fails the stream on overflow when configured to error', async () => {
    const queue = new AsyncQueue<number>({ capacity: 1, onOverflow: 'error' });
    queue.push(1);
    queue.push(2);

    await expect(collect(queue)).rejects.toThrow(/overflow/);
  });

  it('surfaces failures after draining buffered items', async () => {
    const queue = new AsyncQueue<number>();
    queue.push(1);
    queue.fail(new Error('stream broke'));

    const iterator = queue[Symbol.asyncIterator]();
    await expect(iterator.next()).resolves.toEqual({ value: 1, done: false });
    await expect(iterator.next()).rejects.toThrow('stream broke');
  });

  it('ignores pushes after close', async () => {
    const queue = new AsyncQueue<number>();
    queue.close();
    queue.push(1);

    await expect(collect(queue)).resolves.toEqual([]);
  });
});

describe('debounce', () => {
  it('runs once with the latest arguments after the quiet period', () => {
    const clock = new FakeClock();
    const fn = vi.fn();
    const debounced = debounce(fn, 100, clock);

    debounced('a');
    clock.advance(50);
    debounced('b');
    clock.advance(99);
    expect(fn).not.toHaveBeenCalled();

    clock.advance(1);
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith('b');
  });

  it('cancel drops the pending call', () => {
    const clock = new FakeClock();
    const fn = vi.fn();
    const debounced = debounce(fn, 100, clock);

    debounced('a');
    debounced.cancel();
    clock.advance(1000);

    expect(fn).not.toHaveBeenCalled();
  });

  it('flush runs the pending call immediately', () => {
    const clock = new FakeClock();
    const fn = vi.fn();
    const debounced = debounce(fn, 100, clock);

    debounced('a');
    debounced.flush();

    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith('a');
  });
});

describe('throttle', () => {
  it('runs on the leading edge then coalesces into one trailing call', () => {
    const clock = new FakeClock();
    const fn = vi.fn();
    const throttled = throttle(fn, 100, clock);

    throttled('a');
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith('a');

    throttled('b');
    throttled('c');
    expect(fn).toHaveBeenCalledOnce();

    clock.advance(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('c');
  });
});

describe('withAbort', () => {
  it('rejects when the signal aborts before the promise settles', async () => {
    const controller = new AbortController();
    const deferred = createDeferred<string>();

    const guarded = withAbort(deferred.promise, controller.signal);
    controller.abort(new Error('cancelled'));

    await expect(guarded).rejects.toThrow('cancelled');
  });

  it('passes the value through when nothing aborts', async () => {
    const controller = new AbortController();
    await expect(withAbort(Promise.resolve('done'), controller.signal)).resolves.toBe('done');
  });
});
