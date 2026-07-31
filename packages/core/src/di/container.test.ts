import { describe, expect, it, vi } from 'vitest';

import { ServiceContainer, createServiceId } from './container.js';

interface Greeter {
  greet(): string;
}

const GreeterId = createServiceId<Greeter>('Greeter');
const NameId = createServiceId<string>('Name');

describe('ServiceContainer', () => {
  it('resolves a registered value', () => {
    const container = new ServiceContainer();
    container.registerValue(NameId, 'studio');

    expect(container.get(NameId)).toBe('studio');
  });

  it('constructs singletons lazily and caches them', () => {
    const factory = vi.fn((): Greeter => ({ greet: () => 'hi' }));
    const container = new ServiceContainer();
    container.registerSingleton(GreeterId, factory);

    expect(factory).not.toHaveBeenCalled();
    const first = container.get(GreeterId);
    const second = container.get(GreeterId);

    expect(first).toBe(second);
    expect(factory).toHaveBeenCalledOnce();
  });

  it('constructs transients fresh on every resolve', () => {
    const container = new ServiceContainer();
    container.registerTransient(GreeterId, () => ({ greet: () => 'hi' }));

    expect(container.get(GreeterId)).not.toBe(container.get(GreeterId));
  });

  it('injects dependencies through the resolver', () => {
    const container = new ServiceContainer();
    container.registerValue(NameId, 'studio');
    container.registerSingleton(GreeterId, (resolver) => ({
      greet: () => `hi ${resolver.get(NameId)}`,
    }));

    expect(container.get(GreeterId).greet()).toBe('hi studio');
  });

  it('throws a helpful error for an unregistered service', () => {
    expect(() => new ServiceContainer().get(GreeterId)).toThrow(/No registration for service/);
  });

  it('detects circular dependencies instead of overflowing the stack', () => {
    const A = createServiceId<{ label: string }>('A');
    const B = createServiceId<{ label: string }>('B');
    const container = new ServiceContainer();
    container.registerSingleton(A, (r) => ({ label: r.get(B).label }));
    container.registerSingleton(B, (r) => ({ label: r.get(A).label }));

    expect(() => container.get(A)).toThrow(/Circular service dependency: A → B → A/);
  });

  it('rejects duplicate registration rather than silently shadowing', () => {
    const container = new ServiceContainer();
    container.registerValue(NameId, 'a');

    expect(() => container.registerValue(NameId, 'b')).toThrow(/already registered/);
  });

  it('disposes owned instances in reverse construction order', () => {
    const order: string[] = [];
    const First = createServiceId<{ dispose(): void }>('First');
    const Second = createServiceId<{ dispose(): void }>('Second');
    const container = new ServiceContainer();
    container.registerSingleton(First, () => ({ dispose: () => order.push('first') }));
    container.registerSingleton(Second, (r) => {
      r.get(First);
      return { dispose: () => order.push('second') };
    });

    container.get(Second);
    container.dispose();

    expect(order).toEqual(['second', 'first']);
  });

  it('does not dispose borrowed values', () => {
    const dispose = vi.fn();
    const Borrowed = createServiceId<{ dispose(): void }>('Borrowed');
    const container = new ServiceContainer();
    container.registerValue(Borrowed, { dispose }, { owned: false });

    container.dispose();

    expect(dispose).not.toHaveBeenCalled();
  });

  it('refuses to resolve after disposal', () => {
    const container = new ServiceContainer();
    container.registerValue(NameId, 'x');
    container.dispose();

    expect(() => container.get(NameId)).toThrow(/disposed container/);
  });

  describe('scopes', () => {
    it('inherits parent registrations', () => {
      const parent = new ServiceContainer();
      parent.registerValue(NameId, 'parent');

      expect(parent.createScope().get(NameId)).toBe('parent');
    });

    it('lets a scope override a parent registration', () => {
      const parent = new ServiceContainer();
      parent.registerValue(NameId, 'parent');
      const scope = parent.createScope();
      scope.registerValue(NameId, 'scope');

      expect(scope.get(NameId)).toBe('scope');
      expect(parent.get(NameId)).toBe('parent');
    });

    it('disposing a scope leaves parent services alive', () => {
      const dispose = vi.fn();
      const parent = new ServiceContainer();
      parent.registerSingleton(GreeterId, () => ({ greet: () => 'hi', dispose }));
      parent.get(GreeterId);

      parent.createScope().dispose();

      expect(dispose).not.toHaveBeenCalled();
    });
  });
});
