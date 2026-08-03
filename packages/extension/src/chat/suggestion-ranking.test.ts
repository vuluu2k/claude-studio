import { type ContextSuggestion } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { dedupeSuggestions, rankSuggestions } from './suggestion-ranking.js';

const file = (value: string): ContextSuggestion => ({
  value,
  label: value.split('/').at(-1) ?? value,
  kind: 'file',
});

const symbol = (path: string, name: string): ContextSuggestion => ({
  value: `${path}#${name}`,
  label: name,
  kind: 'function',
  detail: path,
});

const context = (overrides: Partial<Parameters<typeof rankSuggestions>[1]> = {}) => ({
  openPaths: [],
  query: '',
  ...overrides,
});

describe('rankSuggestions', () => {
  it('puts the file in front of the user first', () => {
    const ranked = rankSuggestions(
      [file('src/z.ts'), file('src/a.ts')],
      context({ activePath: 'src/z.ts' }),
    );

    expect(ranked[0]?.value).toBe('src/z.ts');
  });

  it('puts open editors above everything else', () => {
    const ranked = rankSuggestions(
      [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')],
      context({ openPaths: ['src/c.ts'] }),
    );

    expect(ranked[0]?.value).toBe('src/c.ts');
  });

  /**
   * The old menu matched paths only, so typing a function name returned
   * nothing at all. Symbols are the point of the change.
   */
  it('finds a symbol by its own name', () => {
    const ranked = rankSuggestions(
      [file('src/unrelated.ts'), symbol('src/user.ts', 'getUser')],
      context({ query: 'getuser' }),
    );

    expect(ranked[0]?.value).toBe('src/user.ts#getUser');
  });

  it('prefers a symbol over a file when both match as well', () => {
    const ranked = rankSuggestions(
      [file('src/getUser.ts'), symbol('src/user.ts', 'getUser')],
      context({ query: 'getuser' }),
    );

    expect(ranked[0]?.kind).toBe('function');
  });

  it('matches a basename without the directory', () => {
    const ranked = rankSuggestions(
      [file('src/deeply/nested/other.ts'), file('src/deeply/nested/store.ts')],
      context({ query: 'store' }),
    );

    expect(ranked[0]?.value).toBe('src/deeply/nested/store.ts');
  });

  it('ranks an exact name above a mere prefix', () => {
    const ranked = rankSuggestions(
      [symbol('a.ts', 'storeThings'), symbol('b.ts', 'store')],
      context({ query: 'store' }),
    );

    expect(ranked[0]?.label).toBe('store');
  });

  it('keeps attention above closeness', () => {
    // `store.ts` matches better, but the open file is what the user is in.
    const ranked = rankSuggestions(
      [file('src/store.ts'), file('src/storefront-helpers.ts')],
      context({ query: 'store', openPaths: ['src/storefront-helpers.ts'] }),
    );

    expect(ranked[0]?.value).toBe('src/storefront-helpers.ts');
  });

  it('is deterministic for results it cannot separate', () => {
    const input = [file('src/a.ts'), file('src/b.ts')];

    expect(rankSuggestions(input, context())).toEqual(rankSuggestions(input, context()));
  });

  it('caps the list', () => {
    const many = Array.from({ length: 40 }, (_value, index) => file(`src/f${String(index)}.ts`));

    expect(rankSuggestions(many, context())).toHaveLength(12);
  });
});

describe('dedupeSuggestions', () => {
  it('keeps the first of a repeated value', () => {
    const kept = dedupeSuggestions([file('src/a.ts'), file('src/a.ts'), file('src/b.ts')]);

    expect(kept.map((suggestion) => suggestion.value)).toEqual(['src/a.ts', 'src/b.ts']);
  });
});
