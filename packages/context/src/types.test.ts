import { describe, expect, it } from 'vitest';

import { createContextItem, estimateTokens } from './types.js';

describe('estimateTokens', () => {
  it('approximates four characters per token', () => {
    expect(estimateTokens('12345678')).toBe(2);
  });

  it('rounds up so a short string never costs zero budget', () => {
    expect(estimateTokens('a')).toBe(1);
  });

  it('returns zero for empty text', () => {
    expect(estimateTokens('')).toBe(0);
  });
});

describe('createContextItem', () => {
  it('derives the token estimate from the content', () => {
    const item = createContextItem({
      id: 'sel-1',
      kind: 'selection',
      label: 'src/a.ts:1-4',
      content: '12345678',
      baseScore: 1,
    });

    expect(item.tokenEstimate).toBe(2);
  });

  it('omits path entirely when not supplied, rather than setting undefined', () => {
    const item = createContextItem({
      id: 'x',
      kind: 'memory',
      label: 'm',
      content: '',
      baseScore: 1,
    });

    expect(item).not.toHaveProperty('path');
  });
});
