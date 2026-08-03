import type { ReviewDecisionId, ReviewFilePayload } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { reviewSummary, shortenPaths } from './review-summary.js';

const file = (
  path: string,
  decision: ReviewDecisionId = 'pending',
  starts: readonly number[] = [4],
): ReviewFilePayload => ({
  path,
  decision,
  hunks: starts.map((startLine) => ({ startLine, removed: [], added: ['changed'] })),
});

describe('shortenPaths', () => {
  it('keeps the last segment when it is unambiguous', () => {
    expect(shortenPaths(['src/engine/cli-args.ts', 'docs/PROGRESS.md'])).toEqual([
      'cli-args.ts',
      'PROGRESS.md',
    ]);
  });

  it('grows the labels that would otherwise be the same file three times', () => {
    expect(shortenPaths(['packages/core/src/index.ts', 'packages/ui/src/index.ts'])).toEqual([
      'src/index.ts',
      'src/index.ts',
    ]);
  });

  it('leaves a unique label alone even when its neighbours collide', () => {
    expect(shortenPaths(['a/index.ts', 'b/index.ts', 'c/main.ts'])).toEqual([
      'a/index.ts',
      'b/index.ts',
      'main.ts',
    ]);
  });
});

describe('reviewSummary', () => {
  it('counts what is still waiting', () => {
    const summary = reviewSummary([file('a.ts'), file('b.ts', 'accepted'), file('c.ts')]);

    expect(summary.files).toBe(3);
    expect(summary.pending).toBe(2);
    expect(summary.headline).toBe('2 of 3 awaiting you');
  });

  it('says so when every file has been decided', () => {
    const summary = reviewSummary([file('a.ts', 'accepted'), file('b.ts', 'rejected')]);

    expect(summary.pending).toBe(0);
    expect(summary.headline).toBe('2 files · all decided');
  });

  it('does not pluralise a single file', () => {
    expect(reviewSummary([file('a.ts', 'accepted')]).headline).toBe('1 file · all decided');
  });

  it('points each chip at the first change in its file', () => {
    const summary = reviewSummary([file('src/a.ts', 'pending', [17, 40])]);

    expect(summary.chips[0]).toMatchObject({
      path: 'src/a.ts',
      label: 'a.ts',
      line: 17,
      hunks: 2,
      decision: 'pending',
    });
  });

  it('opens a file with nothing left in it at the top rather than nowhere', () => {
    const summary = reviewSummary([{ path: 'src/a.ts', decision: 'rejected', hunks: [] }]);

    expect(summary.chips[0]).toMatchObject({ line: 0, hunks: 0 });
  });
});
