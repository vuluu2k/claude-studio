/**
 * Review payloads.
 *
 * Deliberately plain data, declared here rather than reusing `packages/diff`'s
 * types directly. The webview is a separate JS realm reached by `postMessage`,
 * so what crosses the boundary must be serialisable — and keeping the shape in
 * `shared` is what stops `ui` growing a dependency on a package that exists to
 * serve the extension host.
 */

export const REVIEW_DECISIONS = ['pending', 'accepted', 'rejected'] as const;
export type ReviewDecisionId = (typeof REVIEW_DECISIONS)[number];

export const HUNK_SIDES = ['added', 'removed'] as const;
export type HunkSideId = (typeof HUNK_SIDES)[number];

export interface DiffHunkPayload {
  /**
   * Zero-based line in the checkpoint's version of the file.
   *
   * A real file line, which it was not always: hunks used to be computed from
   * the `old_string`/`new_string` of a single `Edit` tool call, so this counted
   * lines within that fragment while being drawn as if it named a place in the
   * file. Line-level review needs somewhere true to point at.
   */
  readonly startLine: number;
  readonly removed: readonly string[];
  readonly added: readonly string[];
}

export interface ReviewFilePayload {
  readonly path: string;
  readonly decision: ReviewDecisionId;
  readonly hunks: readonly DiffHunkPayload[];
}

export function isReviewDecisionId(value: unknown): value is ReviewDecisionId {
  return typeof value === 'string' && (REVIEW_DECISIONS as readonly string[]).includes(value);
}
