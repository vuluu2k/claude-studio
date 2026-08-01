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

export interface DiffHunkPayload {
  /** Zero-based line in the original file where the hunk starts. */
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
