import { describe, expect, it } from 'vitest';

import { ReferenceSource } from './reference-source.js';

const signal = new AbortController().signal;

describe('ReferenceSource', () => {
  it('yields one item per readable reference', async () => {
    const source = new ReferenceSource([
      { kind: 'file', id: 'a', path: 'src/a.ts', text: 'A' },
      { kind: 'file', id: 'b', path: 'src/b.ts', text: 'B' },
    ]);

    expect(await source.collect(signal)).toHaveLength(2);
  });

  it('silently skips references it cannot read', async () => {
    const source = new ReferenceSource([
      { kind: 'file', id: 'a', path: 'src/a.ts', text: 'A' },
      { kind: 'unsupported', id: 'b', description: 'opaque' },
    ]);

    const items = await source.collect(signal);

    expect(items).toHaveLength(1);
    expect(items[0]?.path).toBe('src/a.ts');
  });

  it('produces nothing when the user attached nothing', async () => {
    expect(await new ReferenceSource([]).collect(signal)).toEqual([]);
  });

  it('reports the reference kind, so ranking treats it as user-chosen', () => {
    expect(new ReferenceSource([]).kind).toBe('reference');
  });
});
