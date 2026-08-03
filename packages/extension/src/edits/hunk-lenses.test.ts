import { describe, expect, it } from 'vitest';

import {
  hunkAtLine,
  lensSpecs,
  placeHunks,
  REVIEW_COMMANDS,
  type PlaceableHunk,
} from './hunk-lenses.js';

const hunk = (startLine: number, addedLines: number): PlaceableHunk => ({
  startLine,
  added: Array.from({ length: addedLines }, (_value, index) => `line ${String(index)}`),
});

describe('placeHunks', () => {
  it('spans the lines a hunk added', () => {
    const [placement] = placeHunks([hunk(10, 3)], new Set(), 100);

    expect(placement).toMatchObject({ index: 0, startLine: 10, endLine: 12, rejected: false });
  });

  it('gives a pure deletion a line to hang its decision on', () => {
    // No added lines: without a floor the range would end before it started,
    // and there would be nowhere to put the lens.
    const [placement] = placeHunks([hunk(4, 0)], new Set(), 100);

    expect(placement).toMatchObject({ startLine: 4, endLine: 4 });
  });

  it('clamps a hunk that starts past the end of the document', () => {
    // Rejecting an earlier hunk shortens the file, and the diff is re-placed
    // against the shorter document before it is recomputed.
    const [placement] = placeHunks([hunk(80, 5)], new Set(), 12);

    expect(placement).toMatchObject({ startLine: 11, endLine: 11 });
  });

  it('reports which hunks are turned down', () => {
    const placements = placeHunks([hunk(0, 1), hunk(5, 1), hunk(9, 1)], new Set([1]), 40);

    expect(placements.map((placement) => placement.rejected)).toEqual([false, true, false]);
  });
});

describe('hunkAtLine', () => {
  const placements = placeHunks([hunk(10, 3), hunk(30, 1)], new Set(), 100);

  it('finds the hunk the caret is inside', () => {
    expect(hunkAtLine(placements, 11)).toBe(0);
    expect(hunkAtLine(placements, 30)).toBe(1);
  });

  it('includes both ends of the span', () => {
    expect(hunkAtLine(placements, 10)).toBe(0);
    expect(hunkAtLine(placements, 12)).toBe(0);
  });

  it('reaches for nothing when the caret is between changes', () => {
    // The alternative — snapping to the nearest hunk — eventually rejects a
    // change the user was not looking at.
    expect(hunkAtLine(placements, 13)).toBeUndefined();
    expect(hunkAtLine(placements, 0)).toBeUndefined();
  });
});

describe('lensSpecs', () => {
  it('offers accept and reject on a live hunk', () => {
    const specs = lensSpecs('src/a.ts', placeHunks([hunk(3, 2)], new Set(), 50));

    expect(specs.map((spec) => spec.command)).toEqual([
      REVIEW_COMMANDS.acceptHunk,
      REVIEW_COMMANDS.rejectHunk,
    ]);
    expect(specs.every((spec) => spec.line === 3)).toBe(true);
  });

  it('offers only the undo on a hunk already turned down', () => {
    const specs = lensSpecs('src/a.ts', placeHunks([hunk(3, 2)], new Set([0]), 50));

    expect(specs).toHaveLength(1);
    expect(specs[0]).toMatchObject({
      title: '$(discard) Put back',
      command: REVIEW_COMMANDS.rejectHunk,
      arguments: ['src/a.ts', 0, false],
    });
  });

  it('adds file-level actions to the first hunk when there is more than one', () => {
    const specs = lensSpecs('src/a.ts', placeHunks([hunk(1, 1), hunk(8, 1)], new Set(), 50));

    const fileLevel = specs.filter(
      (spec) =>
        spec.command === REVIEW_COMMANDS.acceptFile || spec.command === REVIEW_COMMANDS.rejectFile,
    );
    expect(fileLevel).toHaveLength(2);
    expect(fileLevel.every((spec) => spec.line === 1)).toBe(true);
    expect(fileLevel[0]?.title).toContain('(2)');
  });

  it('leaves file-level actions off a single-hunk file', () => {
    // "Accept file" and "Accept" would do the same thing, and offering both
    // asks the user to tell apart two words for one outcome.
    const specs = lensSpecs('src/a.ts', placeHunks([hunk(1, 1)], new Set(), 50));

    expect(specs.map((spec) => spec.command)).not.toContain(REVIEW_COMMANDS.acceptFile);
  });

  it('carries the path and index every command needs', () => {
    const specs = lensSpecs('src/deep/b.ts', placeHunks([hunk(0, 1), hunk(4, 1)], new Set(), 50));
    const reject = specs.find(
      (spec) => spec.command === REVIEW_COMMANDS.rejectHunk && spec.line === 4,
    );

    expect(reject?.arguments).toEqual(['src/deep/b.ts', 1, true]);
  });
});
