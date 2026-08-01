/**
 * Composer: multi-file review over mechanism (ii).
 *
 * The writes have already landed and a checkpoint was taken before they did, so
 * this decides what to *keep*. Accepting is therefore free — the change is
 * already on disk — and rejecting means restoring that path from the
 * checkpoint.
 *
 * Nothing is restored until every file has been ruled on. A partial revert
 * halfway through a review would leave the tree in a state neither the user nor
 * the model asked for.
 */

import { type IProcessRunner } from '@claude-studio/core';
import {
  computeHunks,
  partitionByScope,
  ReviewSession,
  type ProposedEdit,
} from '@claude-studio/diff';
import { type ILogger, type ReviewDecisionId, type ReviewFilePayload } from '@claude-studio/shared';

import { restoreFromCheckpoint } from '../runtime/checkpoint.js';

export interface ComposerDeps {
  readonly processRunner: IProcessRunner;
  readonly cwd: string;
  /** Absolute workspace root. Edits outside it never enter a review. */
  readonly workspaceRoot: string | undefined;
  readonly logger: ILogger;
  /** Called whenever the review changes, so the webview can redraw. */
  readonly publish: (files: readonly ReviewFilePayload[]) => void;
}

export class Composer {
  readonly #deps: ComposerDeps;
  #session: ReviewSession | undefined;
  #checkpointSha: string | undefined;

  constructor(deps: ComposerDeps) {
    this.#deps = deps;
  }

  get hasPending(): boolean {
    return this.#session !== undefined && !this.#session.isComplete;
  }

  /**
   * Starts a review. A checkpoint is required for anything to be revertible;
   * without one the review still renders, but rejection cannot be honoured, so
   * the caller is told rather than the user discovering it at the worst moment.
   */
  begin(edits: readonly ProposedEdit[], checkpointSha: string | undefined): boolean {
    // Out-of-workspace writes are surfaced and excluded, never silently kept:
    // an edit the user never hears about is indistinguishable from a bug.
    const { inside, outside } = partitionByScope(this.#deps.workspaceRoot, edits);
    if (outside.length > 0) {
      this.#deps.logger.warn('excluded edits outside the workspace root', {
        count: outside.length,
        paths: outside.map((edit) => edit.path),
      });
    }
    edits = inside;

    if (edits.length === 0) {
      this.#clear();
      return true;
    }
    this.#session = new ReviewSession(edits);
    this.#checkpointSha = checkpointSha;
    this.#publish();
    return checkpointSha !== undefined;
  }

  async decide(decision: ReviewDecisionId, path?: string): Promise<void> {
    const session = this.#session;
    if (session === undefined) {
      return;
    }

    if (path === undefined) {
      session.decideAll(decision);
    } else {
      session.decide(path, decision);
    }
    this.#publish();

    if (!session.isComplete) {
      return;
    }

    const rejected = session.rejectedPaths;
    if (rejected.length > 0 && this.#checkpointSha !== undefined) {
      const restored = await restoreFromCheckpoint(
        this.#deps.processRunner,
        this.#deps.cwd,
        this.#checkpointSha,
        rejected,
      );
      this.#deps.logger.info('review complete', { rejected: rejected.length, restored });
    } else if (rejected.length > 0) {
      this.#deps.logger.error('rejected files cannot be restored: no checkpoint was taken', {
        rejected: rejected.length,
      });
    }

    this.#clear();
  }

  #clear(): void {
    this.#session = undefined;
    this.#checkpointSha = undefined;
    this.#deps.publish([]);
  }

  #publish(): void {
    const session = this.#session;
    if (session === undefined) {
      this.#deps.publish([]);
      return;
    }
    this.#deps.publish(
      session.files().map((file) => ({
        path: file.path,
        decision: file.decision,
        // One hunk set per file: consecutive edits to the same file are shown
        // against the text each was proposed against, not merged into a lie.
        hunks: file.edits.flatMap((edit) => computeHunks(edit.oldText, edit.newText)),
      })),
    );
  }
}
