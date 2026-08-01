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

describe('user-chosen references', () => {
  it('outranks every kind the machine noticed, even at lower confidence', () => {
    const ranked = rankContextItems([item('sel', 'selection', 1), item('ref', 'reference', 0.8)]);

    expect(ranked[0]?.item.id).toBe('ref');
  });

  it('keeps priority until its confidence falls below half', () => {
    const above = rankContextItems([item('sel', 'selection', 1), item('ref', 'reference', 0.6)]);
    const below = rankContextItems([item('sel', 'selection', 1), item('ref', 'reference', 0.4)]);

    expect(above[0]?.item.id).toBe('ref');
    expect(below[0]?.item.id).toBe('sel');
  });

  it('has the highest default weight of any kind', () => {
    const weights = Object.values(DEFAULT_KIND_WEIGHTS);

    expect(DEFAULT_KIND_WEIGHTS.reference).toBe(Math.max(...weights));
  });
});
