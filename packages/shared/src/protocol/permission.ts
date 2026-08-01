/**
 * A write the CLI is waiting on an answer for.
 *
 * Distinct from `review.ts`, which describes edits that have already landed and
 * are being looked over afterwards. This is the other order: nothing has been
 * written, the run is blocked, and exactly one answer is expected. Reusing the
 * review payload would blur that difference — a pending review can be ignored,
 * a pending permission cannot.
 */

import { type DiffHunkPayload } from './review.js';

export interface PermissionPromptPayload {
  /** Correlates the answer with the CLI request. Opaque to the webview. */
  readonly requestId: string;
  /** `Edit`, `Write`, `NotebookEdit` — what the CLI intends to use. */
  readonly toolName: string;
  /** Workspace-relative where possible, for a heading the user can place. */
  readonly path: string;
  readonly hunks: readonly DiffHunkPayload[];
  /** `Write` replaces a file wholesale, so there is no "before" to compare. */
  readonly wholeFile: boolean;
  /**
   * Set when the request could not be rendered as a diff.
   *
   * A tool this extension does not know how to draw still has to be answerable:
   * refusing to show it would leave the run blocked on a prompt that never
   * appears. The user gets the tool name and the raw target instead.
   */
  readonly undisplayable?: boolean;
}

export const PERMISSION_DECISIONS = ['accept', 'reject'] as const;
export type PermissionDecisionId = (typeof PERMISSION_DECISIONS)[number];

export function isPermissionDecisionId(value: unknown): value is PermissionDecisionId {
  return typeof value === 'string' && (PERMISSION_DECISIONS as readonly string[]).includes(value);
}
