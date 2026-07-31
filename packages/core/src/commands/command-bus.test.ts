import { describe, expect, it, vi } from 'vitest';

import { CommandBus, defineCommand } from './command-bus.js';

const Ping = defineCommand<{ value: number }, string>('test.ping', 'Ping');
const Noop = defineCommand('test.noop', 'Noop');

describe('CommandBus', () => {
  it('routes a payload to the registered handler and returns its result', async () => {
    const bus = new CommandBus();
    bus.register(Ping, ({ value }) => `pong:${String(value)}`);

    await expect(bus.execute(Ping, { value: 3 })).resolves.toBe('pong:3');
  });

  it('awaits async handlers', async () => {
    const bus = new CommandBus();
    bus.register(Ping, ({ value }) => Promise.resolve(`async:${String(value)}`));

    await expect(bus.execute(Ping, { value: 1 })).resolves.toBe('async:1');
  });

  it('throws for an unregistered command instead of failing silently', async () => {
    await expect(new CommandBus().execute(Ping, { value: 1 })).rejects.toThrow(/not registered/);
  });

  it('rejects duplicate registration so a command cannot be shadowed', () => {
    const bus = new CommandBus();
    bus.register(Noop, () => undefined);

    expect(() => bus.register(Noop, () => undefined)).toThrow(/already registered/);
  });

  it('unregisters on dispose of the registration handle', () => {
    const bus = new CommandBus();
    const registration = bus.register(Noop, () => undefined);

    expect(bus.has(Noop.id)).toBe(true);
    registration.dispose();
    expect(bus.has(Noop.id)).toBe(false);
  });

  it('emits an execution event on success', async () => {
    let tick = 0;
    const bus = new CommandBus({ now: () => (tick += 5) });
    const observer = vi.fn();
    bus.onDidExecute(observer);
    bus.register(Noop, () => undefined);

    await bus.execute(Noop, undefined);

    expect(observer).toHaveBeenCalledWith({ commandId: 'test.noop', durationMs: 5, failed: false });
  });

  it('reports failure and rethrows so the caller can surface it', async () => {
    const bus = new CommandBus();
    const observer = vi.fn();
    bus.onDidExecute(observer);
    bus.register(Noop, () => {
      throw new Error('handler exploded');
    });

    await expect(bus.execute(Noop, undefined)).rejects.toThrow('handler exploded');
    expect(observer).toHaveBeenCalledWith(expect.objectContaining({ failed: true }));
  });

  it('exposes registered descriptors for the command palette', () => {
    const bus = new CommandBus();
    bus.register(Ping, () => 'x');

    expect(bus.registered).toEqual([Ping]);
  });

  it('executeById is the untyped entry point used by the webview', async () => {
    const bus = new CommandBus();
    bus.register(Ping, ({ value }) => `pong:${String(value)}`);

    await expect(bus.executeById('test.ping', { value: 9 })).resolves.toBe('pong:9');
  });
});
