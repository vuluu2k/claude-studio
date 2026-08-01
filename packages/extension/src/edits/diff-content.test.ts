import { describe, expect, it } from 'vitest';

import { DiffContentRegistry, diffKey } from './diff-content.js';

describe('diffKey', () => {
  it('distinguishes the two sides of the same proposal', () => {
    expect(diffKey('p1', 'before')).not.toBe(diffKey('p1', 'after'));
  });

  it('distinguishes the same side of different proposals', () => {
    expect(diffKey('p1', 'before')).not.toBe(diffKey('p2', 'before'));
  });
});

describe('DiffContentRegistry', () => {
  it('serves both sides of a registered proposal', () => {
    const registry = new DiffContentRegistry();

    registry.register('p1', 'old text', 'new text');

    expect(registry.get(diffKey('p1', 'before'))).toBe('old text');
    expect(registry.get(diffKey('p1', 'after'))).toBe('new text');
  });

  it('returns undefined for a proposal it never saw', () => {
    expect(new DiffContentRegistry().get(diffKey('nope', 'before'))).toBeUndefined();
  });

  it('serves empty content rather than treating it as missing', () => {
    const registry = new DiffContentRegistry();

    // A new file has an empty "before". That is content, not absence.
    registry.register('p1', '', 'new file');

    expect(registry.get(diffKey('p1', 'before'))).toBe('');
  });

  it('releases both sides together', () => {
    const registry = new DiffContentRegistry();
    registry.register('p1', 'a', 'b');

    registry.release('p1');

    expect(registry.size).toBe(0);
  });

  it('leaves other proposals alone when one is released', () => {
    const registry = new DiffContentRegistry();
    registry.register('p1', 'a', 'b');
    registry.register('p2', 'c', 'd');

    registry.release('p1');

    expect(registry.get(diffKey('p2', 'after'))).toBe('d');
  });

  it('is safe to release something never registered', () => {
    const registry = new DiffContentRegistry();

    expect(() => {
      registry.release('nope');
    }).not.toThrow();
  });

  it('drops everything on clear, so a window reload starts empty', () => {
    const registry = new DiffContentRegistry();
    registry.register('p1', 'a', 'b');
    registry.register('p2', 'c', 'd');

    registry.clear();

    expect(registry.size).toBe(0);
  });
});
