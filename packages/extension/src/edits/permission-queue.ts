/**
 * Turns a blocked write into a question, and an answer back into a decision.
 *
 * The CLI stops until this resolves, so the hard requirement is not the diff —
 * it is that every request is answered exactly once, including the ones nobody
 * ever looks at. A prompt whose sidebar was closed, a run the user cancelled
 * and a request for a tool this extension cannot draw all have to end in a
 * reply, or the run hangs until the idle timeout and looks like the model died.
 *
 * Deliberately independent of `Composer`'s review flow. That one describes
 * edits that have already landed and can be ignored; this one is a gate.
 */

import { type PermissionDecision, type PermissionRequest } from '@claude-studio/core';
import { computeHunks } from '@claude-studio/diff';
import { toProposedEdit } from '@claude-studio/diff';
import { isInsideWorkspace } from '@claude-studio/diff';
import {
  type IDisposable,
  type ILogger,
  type PermissionDecisionId,
  type PermissionPromptPayload,
  nullLogger,
} from '@claude-studio/shared';

export interface PermissionQueueDeps {
  /** Shows the prompt. The webview renders at most one at a time. */
  readonly publish: (prompt: PermissionPromptPayload) => void;
  /** Takes the prompt down, however it ended. */
  readonly withdraw: (requestId: string) => void;
  /** Absolute path of the workspace root, for scoping and for shorter headings. */
  readonly workspaceRoot?: string;
  readonly logger?: ILogger;
}

interface Pending {
  readonly requestId: string;
  readonly resolve: (decision: PermissionDecision) => void;
}

/** What the model is told when the user says no. Phrased as a person's choice. */
const REJECTED = 'The user reviewed this change and chose not to apply it.';

const OUTSIDE_WORKSPACE =
  'This path is outside the workspace, and Claude Studio does not allow writes there.';

export class PermissionQueue implements IDisposable {
  readonly #deps: PermissionQueueDeps;
  readonly #logger: ILogger;
  #pending: Pending | undefined;
  #disposed = false;

  constructor(deps: PermissionQueueDeps) {
    this.#deps = deps;
    this.#logger = (deps.logger ?? nullLogger).child('permission');
  }

  /** True while a prompt is on screen, so the UI can suppress the composer. */
  get isWaiting(): boolean {
    return this.#pending !== undefined;
  }

  async ask(request: PermissionRequest): Promise<PermissionDecision> {
    if (this.#disposed) {
      return { behavior: 'deny', message: 'Claude Studio is shutting down.' };
    }

    const path = typeof request.input['file_path'] === 'string' ? request.input['file_path'] : '';

    // Refused before the user is ever asked. A write outside the workspace is
    // not a judgement call that should be delegated to someone reading a diff
    // in a hurry, and V7 showed the model handles a denial gracefully.
    if (path !== '' && !isInsideWorkspace(this.#deps.workspaceRoot, path)) {
      this.#logger.warn('refused a write outside the workspace', { path });
      return { behavior: 'deny', message: OUTSIDE_WORKSPACE };
    }

    // Answering the previous one first: probe V7 saw requests arrive strictly
    // one at a time, so a second arriving means the first is abandoned. Leaving
    // it unresolved would leak a promise the CLI is no longer waiting on.
    this.#settle({ behavior: 'deny', message: REJECTED });

    return new Promise<PermissionDecision>((resolve) => {
      this.#pending = { requestId: request.requestId, resolve };
      this.#deps.publish(this.#toPrompt(request, path));
    });
  }

  /** Applies the user's answer. A stale id is ignored, not guessed at. */
  decide(requestId: string, decision: PermissionDecisionId): void {
    if (this.#pending?.requestId !== requestId) {
      this.#logger.debug('ignored a decision for a request that is no longer pending', {
        requestId,
      });
      return;
    }
    this.#settle(
      decision === 'accept' ? { behavior: 'allow' } : { behavior: 'deny', message: REJECTED },
    );
  }

  /**
   * Ends a pending prompt because the run did, not because the user answered.
   *
   * The reply still goes out: the CLI may already be gone, in which case the
   * write is harmless, but if it is not then silence is what hangs it.
   */
  abandon(reason: string): void {
    this.#settle({ behavior: 'deny', message: reason });
  }

  dispose(): void {
    this.#disposed = true;
    this.abandon('Claude Studio is shutting down.');
  }

  #settle(decision: PermissionDecision): void {
    const pending = this.#pending;
    if (pending === undefined) {
      return;
    }
    this.#pending = undefined;
    this.#deps.withdraw(pending.requestId);
    pending.resolve(decision);
  }

  #toPrompt(request: PermissionRequest, path: string): PermissionPromptPayload {
    const proposed = toProposedEdit(request.requestId, request.toolName, request.input);
    const relative = this.#relativise(path);

    if (proposed === undefined) {
      // Not a shape we can draw. The user still has to be able to answer, so
      // they get the tool name and the target rather than an empty panel.
      return {
        requestId: request.requestId,
        toolName: request.toolName,
        path: relative,
        hunks: [],
        wholeFile: false,
        undisplayable: true,
      };
    }

    return {
      requestId: request.requestId,
      toolName: request.toolName,
      path: relative,
      hunks: computeHunks(proposed.oldText, proposed.newText).map((hunk) => ({
        startLine: hunk.startLine,
        removed: hunk.removed,
        added: hunk.added,
      })),
      wholeFile: proposed.tool === 'Write',
    };
  }

  /** A full path in a narrow sidebar pushes the filename off the end. */
  #relativise(path: string): string {
    const root = this.#deps.workspaceRoot;
    if (root === undefined || path === '' || !path.startsWith(root)) {
      return path;
    }
    return path.slice(root.length).replace(/^\//, '');
  }
}
