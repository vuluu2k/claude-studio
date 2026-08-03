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
  applyWithRejections,
  computeHunks,
  lineKey,
  partitionByScope,
  ReviewSession,
  type DiffHunk,
  type ProposedEdit,
} from '@claude-studio/diff';
import { type ILogger, type ReviewDecisionId, type ReviewFilePayload } from '@claude-studio/shared';

import { readFromCheckpoint, restoreFromCheckpoint } from '../runtime/checkpoint.js';

/**
 * Reading and writing the files under review.
 *
 * Injected rather than reaching for `vscode.workspace.fs`, so the decision
 * rules here stay testable without an extension host.
 */
export interface ReviewFileSystem {
  /** Current contents. `undefined` when the path is unreadable or gone. */
  readonly read: (path: string) => Promise<string | undefined>;
  readonly write: (path: string, content: string) => Promise<void>;
}

export interface ComposerDeps {
  readonly processRunner: IProcessRunner;
  readonly cwd: string;
  /** Absolute workspace root. Edits outside it never enter a review. */
  readonly workspaceRoot: string | undefined;
  readonly logger: ILogger;
  readonly fs: ReviewFileSystem;
  /** Called whenever the review changes, so the webview can redraw. */
  readonly publish: (files: readonly ReviewFilePayload[]) => void;
}

/** What a file looked like before the run, and what the run did to it. */
export interface FileDiff {
  readonly originalText: string;
  readonly hunks: readonly DiffHunk[];
}

export class Composer {
  readonly #deps: ComposerDeps;
  #session: ReviewSession | undefined;
  #checkpointSha: string | undefined;
  /** Per path: the checkpoint's text and the whole-file diff against it. */
  readonly #diffs = new Map<string, FileDiff>();
  /** Per path: the line keys the user has turned down. */
  readonly #rejected = new Map<string, Set<string>>();
  /** Fires when the diffs change, so the editor can repaint its decorations. */
  #onChanged: (() => void) | undefined;

  constructor(deps: ComposerDeps) {
    this.#deps = deps;
  }

  /** Subscribes the editor-side review, which draws what `diffs` reports. */
  onChanged(listener: () => void): void {
    this.#onChanged = listener;
  }

  /** The whole-file diff for a path, or `undefined` when it is not under review. */
  diffFor(path: string): FileDiff | undefined {
    return this.#diffs.get(path);
  }

  /** Paths currently under review, in the order the run touched them. */
  get paths(): readonly string[] {
    return [...this.#diffs.keys()];
  }

  /** Hunks of `path` the user has turned down, by index. */
  rejectedHunks(path: string): ReadonlySet<number> {
    const held = this.#rejected.get(path);
    const diff = this.#diffs.get(path);
    if (held === undefined || diff === undefined) {
      return new Set();
    }
    const indices = new Set<number>();
    for (const [index, hunk] of diff.hunks.entries()) {
      // A hunk counts as rejected once its whole change is: a half-rejected
      // hunk is still partly applied, and drawing it as declined would be a lie.
      const keys = hunkKeys(index, hunk);
      if (keys.length > 0 && keys.every((key) => held.has(key))) {
        indices.add(index);
      }
    }
    return indices;
  }

  get hasPending(): boolean {
    return this.#session !== undefined && !this.#session.isComplete;
  }

  /**
   * Starts a review. A checkpoint is required for anything to be revertible;
   * without one the review still renders, but rejection cannot be honoured, so
   * the caller is told rather than the user discovering it at the worst moment.
   */
  async begin(edits: readonly ProposedEdit[], checkpointSha: string | undefined): Promise<boolean> {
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
    await this.#computeDiffs();
    this.#publish();
    return checkpointSha !== undefined;
  }

  /**
   * Diffs each touched file against the checkpoint.
   *
   * Against the checkpoint rather than against a tool call's `old_string`,
   * which is what this did before. A fragment diff numbers its lines from the
   * fragment, so `startLine` named a place inside a string rather than a place
   * in the file — unusable for painting an editor, and no basis for rebuilding
   * a file from part of a change.
   *
   * Without a checkpoint there is nothing to diff against. The review still
   * renders from the fragments, but per-hunk decisions are refused, and `begin`
   * has already told the caller that rejection cannot be honoured.
   */
  async #computeDiffs(): Promise<void> {
    this.#diffs.clear();
    this.#rejected.clear();
    const session = this.#session;
    const sha = this.#checkpointSha;
    if (session === undefined || sha === undefined) {
      return;
    }

    for (const file of session.files()) {
      // Absent means the run created the file: its original is empty, which is
      // exactly what a whole-file diff of a new file should be against.
      const originalText =
        (await readFromCheckpoint(this.#deps.processRunner, this.#deps.cwd, sha, file.path)) ?? '';
      const currentText = await this.#deps.fs.read(file.path);
      if (currentText === undefined) {
        this.#deps.logger.warn('file under review could not be read', { path: file.path });
        continue;
      }
      const hunks = computeHunks(originalText, currentText);
      if (hunks.length === 0) {
        // The file on disk matches the checkpoint, so nothing landed. Under
        // `manual` that is the normal outcome — the CLI announced an edit and
        // its write was refused — and listing it would offer the user a
        // decision about a change that does not exist.
        continue;
      }
      this.#diffs.set(file.path, { originalText, hunks });
    }
    this.#onChanged?.();
  }

  /**
   * Turns one hunk down, or takes that back, and rewrites the file.
   *
   * Refused without a whole-file diff: the reconstruction needs an original,
   * and guessing one would write a file nobody described.
   */
  async decideHunk(path: string, hunkIndex: number, rejected: boolean): Promise<void> {
    const diff = this.#diffs.get(path);
    const hunk = diff?.hunks[hunkIndex];
    if (diff === undefined || hunk === undefined) {
      return;
    }

    const held = new Set(this.#rejected.get(path) ?? []);
    for (const key of hunkKeys(hunkIndex, hunk)) {
      if (rejected) {
        held.add(key);
      } else {
        held.delete(key);
      }
    }
    this.#rejected.set(path, held);

    await this.#deps.fs.write(path, applyWithRejections(diff.originalText, diff.hunks, held));
    this.#onChanged?.();
    this.#publish();
  }

  /** Turns every hunk of a file down, or takes all of it back. */
  async decideFileHunks(path: string, rejected: boolean): Promise<void> {
    const diff = this.#diffs.get(path);
    if (diff === undefined) {
      return;
    }
    for (let index = 0; index < diff.hunks.length; index += 1) {
      await this.decideHunk(path, index, rejected);
    }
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
    this.#diffs.clear();
    this.#rejected.clear();
    this.#onChanged?.();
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
        // The whole-file diff when there is a checkpoint to diff against.
        // Otherwise each tool call's own fragment — worse, because its line
        // numbers are fragment-relative, but truthful about being all there is.
        hunks:
          this.#diffs.get(file.path)?.hunks ??
          file.edits.flatMap((edit) => computeHunks(edit.oldText, edit.newText)),
      })),
    );
  }
}

/** Every line key of one hunk, which is how a hunk-level decision is expressed. */
function hunkKeys(hunkIndex: number, hunk: DiffHunk): readonly string[] {
  return [
    ...hunk.added.map((_line, lineIndex) => lineKey({ hunkIndex, side: 'added', lineIndex })),
    ...hunk.removed.map((_line, lineIndex) => lineKey({ hunkIndex, side: 'removed', lineIndex })),
  ];
}
