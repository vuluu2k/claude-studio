/**
 * Line-level diff.
 *
 * A longest-common-subsequence table rather than a heuristic: the output drives
 * what the user sees before accepting a change to their file, so "close enough"
 * is not good enough. Inputs are a single edit's before/after text, which is
 * small — the O(n*m) table is fine here and would not be for whole repositories.
 *
 * The table is a flat `Int32Array` read through a small accessor, which keeps
 * the routine free of the non-null assertions the repo bans.
 */

import { type DiffHunk } from './types.js';

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

export function computeHunks(oldText: string, newText: string): DiffHunk[] {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const width = newLines.length + 1;
  const table = new Int32Array((oldLines.length + 1) * width);

  /**
   * Length of the LCS of `oldLines[i..]` and `newLines[j..]`.
   *
   * The `?? 0` is the table's real boundary value, not a swallowed error: the
   * LCS of anything with an empty suffix is zero. `noUncheckedIndexedAccess`
   * types the read as possibly undefined even on a typed array.
   */
  const lcs = (i: number, j: number): number => table[i * width + j] ?? 0;

  for (let i = oldLines.length - 1; i >= 0; i -= 1) {
    for (let j = newLines.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        oldLines[i] === newLines[j]
          ? lcs(i + 1, j + 1) + 1
          : Math.max(lcs(i + 1, j), lcs(i, j + 1));
    }
  }

  const hunks: DiffHunk[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  let hunkStart = 0;

  const flush = (): void => {
    if (removed.length > 0 || added.length > 0) {
      hunks.push({ startLine: hunkStart, removed, added });
      removed = [];
      added = [];
    }
  };

  let i = 0;
  let j = 0;
  while (i < oldLines.length && j < newLines.length) {
    const oldLine = oldLines[i];
    const newLine = newLines[j];
    if (oldLine === undefined || newLine === undefined) {
      // Unreachable given the loop bounds; stated rather than asserted away.
      break;
    }

    if (oldLine === newLine) {
      // A matching line closes any run of changes before it, which is what
      // makes two distant edits two hunks instead of one enormous one.
      flush();
      i += 1;
      j += 1;
      hunkStart = i;
      continue;
    }

    if (removed.length === 0 && added.length === 0) {
      hunkStart = i;
    }
    if (lcs(i + 1, j) >= lcs(i, j + 1)) {
      removed.push(oldLine);
      i += 1;
    } else {
      added.push(newLine);
      j += 1;
    }
  }

  if (i < oldLines.length || j < newLines.length) {
    if (removed.length === 0 && added.length === 0) {
      hunkStart = i;
    }
    removed.push(...oldLines.slice(i));
    added.push(...newLines.slice(j));
  }
  flush();

  return hunks;
}
