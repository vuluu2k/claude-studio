import { describe, expect, it, vi } from 'vitest';

import { Emitter, once } from './events.js';

describe('Emitter', () => {
  it('delivers values to every subscriber', () => {
    const emitter = new Emitter<number>();
    const a = vi.fn();
    const b = vi.fn();
    emitter.event(a);
    emitter.event(b);

    emitter.fire(7);

    expect(a).toHaveBeenCalledWith(7);
    expect(b).toHaveBeenCalledWith(7);
  });

  it('stops delivering after unsubscribe', () => {
    const emitter = new Emitter<number>();
    const listener = vi.fn();
    const subscription = emitter.event(listener);

    subscription.dispose();
    emitter.fire(1);

    expect(listener).not.toHaveBeenCalled();
    expect(emitter.listenerCount).toBe(0);
  });

  it('survives a listener unsubscribing during dispatch', () => {
    const emitter = new Emitter<number>();
    const second = vi.fn();
    const first = emitter.event(() => {
      first.dispose();
    });
    emitter.event(second);

    expect(() => {
      emitter.fire(1);
    }).not.toThrow();
    expect(second).toHaveBeenCalledWith(1);
  });

  it('routes listener errors to onListenerError instead of breaking fan-out', () => {
    const onListenerError = vi.fn();
    const emitter = new Emitter<number>({ onListenerError });
    const survivor = vi.fn();
    emitter.event(() => {
      throw new Error('bad listener');
    });
    emitter.event(survivor);

    emitter.fire(1);

    expect(onListenerError).toHaveBeenCalledOnce();
    expect(survivor).toHaveBeenCalledWith(1);
  });

  it('rethrows listener errors when no handler is configured', () => {
    const emitter = new Emitter<number>();
    emitter.event(() => {
      throw new Error('bad listener');
    });

    expect(() => {
      emitter.fire(1);
    }).toThrow('bad listener');
  });

  it('drops listeners and ignores fires once disposed', () => {
    const emitter = new Emitter<number>();
    const listener = vi.fn();
    emitter.event(listener);

    emitter.dispose();
    emitter.fire(1);

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('once', () => {
  it('resolves with the first emitted value', async () => {
    const emitter = new Emitter<string>();
    const promise = once(emitter.event);

    emitter.fire('hello');

    await expect(promise).resolves.toBe('hello');
    expect(emitter.listenerCount).toBe(0);
  });

  it('rejects when the signal aborts first', async () => {
    const emitter = new Emitter<string>();
    const controller = new AbortController();
    const promise = once(emitter.event, controller.signal);

    controller.abort(new Error('cancelled'));

    await expect(promise).rejects.toThrow('cancelled');
    expect(emitter.listenerCount).toBe(0);
  });

  it('rejects immediately for an already-aborted signal', async () => {
    const emitter = new Emitter<string>();
    await expect(once(emitter.event, AbortSignal.abort(new Error('gone')))).rejects.toThrow('gone');
  });
});
