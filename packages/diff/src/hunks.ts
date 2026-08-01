/**
 * Line-level diff.
 *
 * A longest-common-subsequence table rather than a heuristic: the output drives
 * what the user sees before accepting a change to their file, so "close enough"
 * is not good enough. Inputs are a single edit's before/after text, which is
 * small — the O(n*m) table is fine here and would not be for whole repositories.
 */

import { type DiffHunk } from './types.js';

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/** Length of the longest common subsequence for every suffix pair. */
function lcsTable(a: readonly string[], b: readonly string[]): number[][] {
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  return table;
}

export function computeHunks(oldText: string, newText: string): DiffHunk[] {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const table = lcsTable(oldLines, newLines);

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
    if (oldLines[i] === newLines[j]) {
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
    if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      removed.push(oldLines[i]!);
      i += 1;
    } else {
      added.push(newLines[j]!);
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
