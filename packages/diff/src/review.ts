/**
 * Composer review state.
 *
 * Composer runs under mechanism (ii): the writes have already landed, and a
 * `git stash create` checkpoint was taken before they did. Review is therefore
 * a decision about what to *keep*, not what to apply.
 *
 * Kept pure and out of the webview so the rule that matters is testable: only
 * an explicit rejection is reverted. A file the user has not ruled on stays as
 * it is — reverting a pending file would throw away work nobody looked at.
 */

import { type ProposedEdit } from './types.js';

export type ReviewDecision = 'pending' | 'accepted' | 'rejected';

export interface FileReview {
  readonly path: string;
  readonly edits: readonly ProposedEdit[];
  readonly decision: ReviewDecision;
}

export class ReviewSession {
  /** Insertion-ordered, so the panel lists files as the run touched them. */
  readonly #files = new Map<string, { edits: ProposedEdit[]; decision: ReviewDecision }>();

  constructor(edits: readonly ProposedEdit[]) {
    for (const edit of edits) {
      const existing = this.#files.get(edit.path);
      if (existing) {
        existing.edits.push(edit);
      } else {
        this.#files.set(edit.path, { edits: [edit], decision: 'pending' });
      }
    }
  }

  files(): readonly FileReview[] {
    return [...this.#files.entries()].map(([path, entry]) => ({
      path,
      edits: entry.edits,
      decision: entry.decision,
    }));
  }

  /** A path the run never touched is ignored rather than invented. */
  decide(path: string, decision: ReviewDecision): void {
    const entry = this.#files.get(path);
    if (entry) {
      entry.decision = decision;
    }
  }

  decideAll(decision: ReviewDecision): void {
    for (const entry of this.#files.values()) {
      entry.decision = decision;
    }
  }

  get pendingCount(): number {
    return [...this.#files.values()].filter((entry) => entry.decision === 'pending').length;
  }

  /**
   * What must be restored from the checkpoint.
   *
   * Explicit rejections only. Pending is not a rejection — the user has not
   * ruled on it, and discarding it would destroy work they never saw.
   */
  get rejectedPaths(): readonly string[] {
    return [...this.#files.entries()]
      .filter(([, entry]) => entry.decision === 'rejected')
      .map(([path]) => path);
  }

  get isComplete(): boolean {
    return this.pendingCount === 0;
  }
}
