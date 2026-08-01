/**
 * Concurrency safety for mechanism (iv).
 *
 * Milestone 6 asks whether running more than one agent at a time is safe now
 * that every write goes through review. The scheduling half is already covered
 * by TaskQueue's own tests; this is the half that decides whether someone's
 * file survives — what happens when two runs propose edits to the same file and
 * both proposals are accepted.
 */

import { describe, expect, it } from 'vitest';

import { applyEditToText } from './apply.js';
import { type ProposedEdit } from './types.js';

function edit(oldText: string, newText: string, id: string): ProposedEdit {
  return {
    toolUseId: id,
    tool: 'Edit',
    path: '/repo/shared.ts',
    oldText,
    newText,
    replaceAll: false,
  };
}

const ORIGINAL = 'const a = 1;\nconst b = 2;\n';

describe('two runs editing the same file', () => {
  it('applies both when they touch different regions', () => {
    const first = applyEditToText(ORIGINAL, edit('const a = 1;', 'const a = 10;', 'run_1'));
    const second = applyEditToText(first ?? '', edit('const b = 2;', 'const b = 20;', 'run_2'));

    expect(second).toBe('const a = 10;\nconst b = 20;\n');
  });

  it('refuses the second when the first already rewrote that region', () => {
    const first = applyEditToText(ORIGINAL, edit('const a = 1;', 'const a = 10;', 'run_1'));

    // run_2 proposed against the original text and no longer matches. Refusing
    // is the safety property: applying it would either duplicate the change or
    // clobber run_1's work.
    expect(
      applyEditToText(first ?? '', edit('const a = 1;', 'const a = 99;', 'run_2')),
    ).toBeUndefined();
  });

  it('leaves the file untouched when a proposal is refused', () => {
    const stale = edit('const a = 1;', 'const a = 99;', 'run_2');
    const rewritten = 'const a = 10;\nconst b = 2;\n';

    expect(applyEditToText(rewritten, stale)).toBeUndefined();
    // The caller has nothing to write, so nothing is written. No partial apply,
    // no closest-match fallback.
    expect(rewritten).toBe('const a = 10;\nconst b = 2;\n');
  });

  it('is order-independent: whichever lands first, the other is refused', () => {
    const a = edit('const a = 1;', 'const a = 10;', 'run_1');
    const b = edit('const a = 1;', 'const a = 99;', 'run_2');

    const aFirst = applyEditToText(applyEditToText(ORIGINAL, a) ?? '', b);
    const bFirst = applyEditToText(applyEditToText(ORIGINAL, b) ?? '', a);

    expect(aFirst).toBeUndefined();
    expect(bFirst).toBeUndefined();
  });
});
