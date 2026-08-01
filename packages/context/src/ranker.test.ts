import { describe, expect, it } from 'vitest';

import { DEFAULT_KIND_WEIGHTS, rankContextItems } from './ranker.js';
import { createContextItem, type ContextItem } from './types.js';

function item(id: string, kind: ContextItem['kind'], baseScore: number): ContextItem {
  return createContextItem({ id, kind, label: id, content: 'x'.repeat(40), baseScore });
}

describe('rankContextItems', () => {
  it('ranks the selection above the file it came from', () => {
    const ranked = rankContextItems([item('file', 'active-file', 1), item('sel', 'selection', 1)]);

    expect(ranked.map((entry) => entry.item.id)).toEqual(['sel', 'file']);
  });

  it('multiplies the source confidence by the kind weight', () => {
    const [top] = rankContextItems([item('sel', 'selection', 0.5)]);

    expect(top?.score).toBeCloseTo(0.5 * DEFAULT_KIND_WEIGHTS.selection);
  });

  it('lets a confident low-priority item outrank an unconfident high-priority one', () => {
    const ranked = rankContextItems([
      item('sel', 'selection', 0.1),
      item('diag', 'diagnostics', 1),
    ]);

    expect(ranked[0]?.item.id).toBe('diag');
  });

  it('is deterministic for equal scores, ordering by id', () => {
    const ranked = rankContextItems([item('b', 'selection', 1), item('a', 'selection', 1)]);

    expect(ranked.map((entry) => entry.item.id)).toEqual(['a', 'b']);
  });

  it('accepts custom weights so ranking is configurable, not hardcoded', () => {
    const ranked = rankContextItems([item('sel', 'selection', 1), item('git', 'git-diff', 1)], {
      ...DEFAULT_KIND_WEIGHTS,
      'git-diff': 10,
    });

    expect(ranked[0]?.item.id).toBe('git');
  });

  it('returns an empty array for no input', () => {
    expect(rankContextItems([])).toEqual([]);
  });
});
