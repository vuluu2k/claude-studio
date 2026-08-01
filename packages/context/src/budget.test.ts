import { describe, expect, it } from 'vitest';

import { applyBudget } from './budget.js';
import { type RankedItem } from './ranker.js';
import { createContextItem } from './types.js';

function ranked(id: string, tokens: number, score: number): RankedItem {
  return {
    item: createContextItem({
      id,
      kind: 'open-editor',
      label: id,
      content: 'x'.repeat(tokens * 4),
      baseScore: 1,
    }),
    score,
  };
}

describe('applyBudget', () => {
  it('includes everything when it all fits', () => {
    const result = applyBudget([ranked('a', 10, 1), ranked('b', 10, 0.5)], 100);

    expect(result.included).toHaveLength(2);
    expect(result.dropped).toHaveLength(0);
    expect(result.tokensUsed).toBe(20);
  });

  it('drops the lowest-scoring items first', () => {
    const result = applyBudget([ranked('keep', 10, 1), ranked('drop', 10, 0.1)], 10);

    expect(result.included.map((entry) => entry.item.id)).toEqual(['keep']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['drop']);
  });

  it('keeps filling with smaller items after skipping one that does not fit', () => {
    const result = applyBudget([ranked('huge', 100, 1), ranked('small', 5, 0.9)], 10);

    expect(result.included.map((entry) => entry.item.id)).toEqual(['small']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['huge']);
  });

  it('drops everything when the budget is zero', () => {
    const result = applyBudget([ranked('a', 1, 1)], 0);

    expect(result.included).toHaveLength(0);
    expect(result.tokensUsed).toBe(0);
  });

  it('handles an empty input', () => {
    expect(applyBudget([], 100)).toEqual({ included: [], dropped: [], tokensUsed: 0 });
  });
});
