import { describe, expect, it } from 'vitest';

import { computeHunks } from './hunks.js';
import { allLineKeys, applyWithRejections, lineKey } from './selective.js';

const OLD = ['one', 'two', 'three', 'four'].join('\n');
const NEW = ['one', 'TWO', 'three', 'four', 'five'].join('\n');

describe('applyWithRejections', () => {
  /**
   * The invariant the whole mechanism rests on: with nothing rejected, a
   * reconstruction must be indistinguishable from what the run actually wrote.
   * If this drifts, accepting everything would silently alter the file.
   */
  it('reproduces the new text exactly when nothing is rejected', () => {
    expect(applyWithRejections(OLD, computeHunks(OLD, NEW), new Set())).toBe(NEW);
  });

  it('reproduces the original when everything is rejected', () => {
    const hunks = computeHunks(OLD, NEW);

    expect(applyWithRejections(OLD, hunks, new Set(allLineKeys(hunks)))).toBe(OLD);
  });

  it('drops an added line that was rejected', () => {
    const oldText = 'a\nb';
    const newText = 'a\nINSERTED\nb';
    const hunks = computeHunks(oldText, newText);

    const rejectAllAdded = new Set(
      hunks.flatMap((hunk, hunkIndex) =>
        hunk.added.map((_line, lineIndex) => lineKey({ hunkIndex, side: 'added', lineIndex })),
      ),
    );

    expect(applyWithRejections(oldText, hunks, rejectAllAdded)).toBe(oldText);
  });

  /**
   * Asymmetric on purpose: rejecting a deletion means the line survives, which
   * is the opposite of what rejecting an addition does.
   */
  it('keeps a removed line whose deletion was rejected', () => {
    const oldText = 'keep\ndoomed\ntail';
    const newText = 'keep\ntail';
    const hunks = computeHunks(oldText, newText);

    const rejectDeletion = new Set(
      hunks.flatMap((hunk, hunkIndex) =>
        hunk.removed.map((_line, lineIndex) => lineKey({ hunkIndex, side: 'removed', lineIndex })),
      ),
    );

    expect(applyWithRejections(oldText, hunks, rejectDeletion)).toBe(oldText);
  });

  it('takes one side of a replacement and leaves the other', () => {
    const oldText = 'before';
    const newText = 'after';
    const hunks = computeHunks(oldText, newText);

    // Reject only the deletion: the old line survives and the new one lands too.
    const rejected = new Set([lineKey({ hunkIndex: 0, side: 'removed', lineIndex: 0 })]);

    expect(applyWithRejections(oldText, hunks, rejected)).toBe('before\nafter');
  });

  it('mixes decisions across separate hunks', () => {
    const oldText = ['a', 'b', 'c', 'd', 'e'].join('\n');
    const newText = ['A', 'b', 'c', 'd', 'E'].join('\n');
    const hunks = computeHunks(oldText, newText);

    expect(hunks).toHaveLength(2);

    // Keep the first change, turn down the second.
    const rejected = new Set([
      lineKey({ hunkIndex: 1, side: 'added', lineIndex: 0 }),
      lineKey({ hunkIndex: 1, side: 'removed', lineIndex: 0 }),
    ]);

    expect(applyWithRejections(oldText, hunks, rejected)).toBe(
      ['A', 'b', 'c', 'd', 'e'].join('\n'),
    );
  });

  it('handles a file created from nothing', () => {
    const hunks = computeHunks('', 'fresh\ncontent');

    expect(applyWithRejections('', hunks, new Set())).toBe('fresh\ncontent');
    expect(applyWithRejections('', hunks, new Set(allLineKeys(hunks)))).toBe('');
  });

  it('preserves a trailing blank line', () => {
    const oldText = 'a\n';
    const newText = 'b\n';

    expect(applyWithRejections(oldText, computeHunks(oldText, newText), new Set())).toBe(newText);
  });

  it('ignores a hunk that overlaps one already consumed', () => {
    // Not produced by computeHunks, but the reconstruction must not duplicate
    // lines if a caller ever hands over an unsorted or overlapping set.
    const hunks = [
      { startLine: 0, removed: ['a'], added: ['A'] },
      { startLine: 0, removed: ['a'], added: ['DUPLICATE'] },
    ];

    expect(applyWithRejections('a\nb', hunks, new Set())).toBe('A\nb');
  });
});

describe('allLineKeys', () => {
  it('covers both sides of every hunk', () => {
    const hunks = [{ startLine: 0, removed: ['x'], added: ['y', 'z'] }];

    expect(allLineKeys(hunks)).toEqual(['0:added:0', '0:added:1', '0:removed:0']);
  });
});
