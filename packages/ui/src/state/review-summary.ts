/**
 * What the review bar says, worked out away from how it looks.
 *
 * The bar itself is a few elements and a click handler; everything that could
 * be wrong about it — the counts, which line a file jumps to, which of two
 * `index.ts` you are looking at — is decided here, where a test can reach it
 * without a DOM.
 */

import { type ReviewDecisionId, type ReviewFilePayload } from '@claude-studio/shared';

export interface ReviewChip {
  readonly path: string;
  /** What the chip reads, shortened until it stops being ambiguous. */
  readonly label: string;
  readonly decision: ReviewDecisionId;
  readonly hunks: number;
  /** Zero-based line of the first change in the file. */
  readonly line: number;
}

export interface ReviewSummary {
  readonly files: number;
  readonly pending: number;
  /** One line, already phrased. The bar renders it; it does not compose it. */
  readonly headline: string;
  readonly chips: readonly ReviewChip[];
}

/**
 * The last segment, plus as much of the path as it takes to be unique.
 *
 * A column of `index.ts`, `index.ts`, `index.ts` is not a list of files, it is
 * a list of one file three times. Growing only the labels that collide keeps
 * the common case short without lying about the uncommon one.
 */
export function shortenPaths(paths: readonly string[]): readonly string[] {
  const segmentsOf = (path: string): string[] => path.split('/').filter((part) => part !== '');

  const counts = new Map<string, number>();
  for (const path of paths) {
    const last = segmentsOf(path).at(-1) ?? path;
    counts.set(last, (counts.get(last) ?? 0) + 1);
  }

  return paths.map((path) => {
    const segments = segmentsOf(path);
    const last = segments.at(-1) ?? path;
    if ((counts.get(last) ?? 0) < 2) {
      return last;
    }
    // One level of parent is enough for the collisions that actually happen —
    // `src/index.ts` against `test/index.ts`. Beyond that the chip would be
    // wider than the sidebar, and the full path is on the tooltip anyway.
    return segments.slice(-2).join('/');
  });
}

export function reviewSummary(files: readonly ReviewFilePayload[]): ReviewSummary {
  const labels = shortenPaths(files.map((file) => file.path));
  const pending = files.filter((file) => file.decision === 'pending').length;

  const chips = files.map((file, index) => ({
    path: file.path,
    label: labels[index] ?? file.path,
    decision: file.decision,
    hunks: file.hunks.length,
    // Zero rather than a guess when a file has no hunks left: the file still
    // opens, at the top, which is the honest answer to "where is the change"
    // once there is not one.
    line: file.hunks[0]?.startLine ?? 0,
  }));

  return {
    files: files.length,
    pending,
    headline:
      pending > 0
        ? `${String(pending)} of ${String(files.length)} awaiting you`
        : `${String(files.length)} file${files.length === 1 ? '' : 's'} · all decided`,
    chips,
  };
}
