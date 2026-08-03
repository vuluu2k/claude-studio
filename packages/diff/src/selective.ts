/**
 * Rebuilding a file from a partial decision.
 *
 * Whole-file review answers "keep this change or not". Line-level review asks a
 * harder question — keep *these* parts — and the answer cannot be expressed by
 * restoring a path, because the wanted content never existed on disk: it is the
 * original with some of the change applied.
 *
 * So the file is reconstructed. The original comes from the checkpoint, the
 * hunks say what the run did to it, and the rejection set says which of those
 * the user turned down.
 *
 * Two rules, and they are not symmetric because the two sides are not the same
 * kind of thing:
 *
 * - Rejecting an **added** line drops it. The addition does not stand.
 * - Rejecting a **removed** line keeps it. The deletion does not stand.
 *
 * Silence means acceptance, which matches how the rest of Composer works: the
 * change is already on disk, so a line nobody ruled on stays as the run left it.
 *
 * Pure, and given text rather than a path, so the reconstruction rules are
 * testable without a repository.
 */

import { type DiffHunk } from './types.js';

export const HUNK_SIDES = ['added', 'removed'] as const;
export type HunkSide = (typeof HUNK_SIDES)[number];

export interface LineRef {
  readonly hunkIndex: number;
  readonly side: HunkSide;
  readonly lineIndex: number;
}

/**
 * Identifies one line of one hunk.
 *
 * A string key rather than object identity because this set crosses the webview
 * boundary, where structured clone would give the host equal-but-not-identical
 * objects and `Set.has` would miss every one of them.
 */
export function lineKey(ref: LineRef): string {
  return `${String(ref.hunkIndex)}:${ref.side}:${String(ref.lineIndex)}`;
}

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/**
 * The original with the accepted parts of `hunks` applied.
 *
 * `hunks` must be in ascending `startLine` order and non-overlapping, which is
 * what `computeHunks` produces. Anything that starts before the cursor has
 * already been consumed and is skipped rather than allowed to duplicate lines.
 */
export function applyWithRejections(
  oldText: string,
  hunks: readonly DiffHunk[],
  rejected: ReadonlySet<string>,
): string {
  const oldLines = splitLines(oldText);
  const result: string[] = [];
  let cursor = 0;

  for (const [hunkIndex, hunk] of hunks.entries()) {
    if (hunk.startLine < cursor) {
      continue;
    }
    // Untouched lines between the last hunk and this one.
    result.push(...oldLines.slice(cursor, hunk.startLine));

    for (const [lineIndex, line] of hunk.removed.entries()) {
      if (rejected.has(lineKey({ hunkIndex, side: 'removed', lineIndex }))) {
        result.push(line);
      }
    }
    for (const [lineIndex, line] of hunk.added.entries()) {
      if (!rejected.has(lineKey({ hunkIndex, side: 'added', lineIndex }))) {
        result.push(line);
      }
    }

    cursor = hunk.startLine + hunk.removed.length;
  }

  result.push(...oldLines.slice(cursor));
  return result.join('\n');
}

/** Every line of every hunk, so "reject all" can be expressed as a set. */
export function allLineKeys(hunks: readonly DiffHunk[]): readonly string[] {
  const keys: string[] = [];
  for (const [hunkIndex, hunk] of hunks.entries()) {
    for (const side of HUNK_SIDES) {
      for (let lineIndex = 0; lineIndex < hunk[side].length; lineIndex += 1) {
        keys.push(lineKey({ hunkIndex, side, lineIndex }));
      }
    }
  }
  return keys;
}
