import { describe, expect, it } from 'vitest';

import { computeHunks } from './hunks.js';

describe('computeHunks', () => {
  it('reports no hunks when the text is unchanged', () => {
    expect(computeHunks('a\nb\nc', 'a\nb\nc')).toEqual([]);
  });

  it('reports one hunk for one changed line', () => {
    const hunks = computeHunks('a\nb\nc', 'a\nB\nc');

    expect(hunks).toHaveLength(1);
    expect(hunks[0]).toMatchObject({ startLine: 1, removed: ['b'], added: ['B'] });
  });

  it('reports an insertion as a hunk with nothing removed', () => {
    const hunks = computeHunks('a\nc', 'a\nb\nc');

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.removed).toEqual([]);
    expect(hunks[0]?.added).toEqual(['b']);
  });

  it('reports a deletion as a hunk with nothing added', () => {
    const hunks = computeHunks('a\nb\nc', 'a\nc');

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.removed).toEqual(['b']);
    expect(hunks[0]?.added).toEqual([]);
  });

  it('separates two edits that are far apart', () => {
    const hunks = computeHunks('a\nb\nc\nd\ne', 'A\nb\nc\nd\nE');

    expect(hunks).toHaveLength(2);
    expect(hunks[0]?.startLine).toBe(0);
    expect(hunks[1]?.startLine).toBe(4);
  });

  it('handles an empty original, which is what a Write of a new file looks like', () => {
    const hunks = computeHunks('', 'a\nb');

    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.added).toEqual(['a', 'b']);
  });
});
