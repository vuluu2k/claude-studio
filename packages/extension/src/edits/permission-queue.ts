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
import { applyWithRejections, computeHunks } from '@claude-studio/diff';
import { toProposedEdit } from '@claude-studio/diff';
import { isInsideWorkspace } from '@claude-studio/diff';
import {
  type EngineRunId,
  type IDisposable,
  type ILogger,
  type PermissionDecisionId,
  type PermissionPromptPayload,
  nullLogger,
} from '@claude-studio/shared';

export interface PermissionQueueDeps {
  /**
   * Shows the prompt, to the chat that owns `runId`.
   *
   * The run has to be named. One broker serves every conversation, so a prompt
   * published without it would go to whichever chat happened to be in front —
   * which is how a user ends up approving a write they never asked for.
   */
  readonly publish: (prompt: PermissionPromptPayload, runId: EngineRunId) => void;
  /** Takes the prompt down, however it ended. */
  readonly withdraw: (requestId: string) => void;
  /** Absolute path of the workspace root, for scoping and for shorter headings. */
  readonly workspaceRoot?: string;
  readonly logger?: ILogger;
}

interface Pending {
  readonly requestId: string;
  readonly runId: EngineRunId;
  readonly resolve: (decision: PermissionDecision) => void;
  /**
   * The request as it arrived, kept so a partial acceptance can be assembled.
   *
   * The user answers about *lines*, but the CLI is waiting for a tool input, so
   * the original has to still be here when the answer comes back.
   */
  readonly request: PermissionRequest;
}

/** What the model is told when the user says no. Phrased as a person's choice. */
const REJECTED = 'The user reviewed this change and chose not to apply it.';

const OUTSIDE_WORKSPACE =
  'This path is outside the workspace, and Claude Studio does not allow writes there.';

export class PermissionQueue implements IDisposable {
  readonly #deps: PermissionQueueDeps;
  readonly #logger: ILogger;
  /**
   * At most one question per run, keyed by run.
   *
   * It used to be a single slot, which was right when there was one
   * conversation: probe V7 saw a run's requests arrive strictly one at a time,
   * so a second meant the first was abandoned. With chats running side by side
   * that reasoning only holds *within* a run — two runs can be blocked at once,
   * and a single slot would answer one chat's question by denying the other's.
   */
  readonly #pending = new Map<EngineRunId, Pending>();
  #disposed = false;

  constructor(deps: PermissionQueueDeps) {
    this.#deps = deps;
    this.#logger = (deps.logger ?? nullLogger).child('permission');
  }

  /** True while any prompt is on screen, so the UI can suppress the composer. */
  get isWaiting(): boolean {
    return this.#pending.size > 0;
  }

  async ask(request: PermissionRequest, runId: EngineRunId): Promise<PermissionDecision> {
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

    // Answering this run's previous question first: within a run requests
    // arrive strictly one at a time (V7), so a second means the first is
    // abandoned. Leaving it unresolved would leak a promise the CLI is no
    // longer waiting on. Other runs are untouched — their questions are still
    // live and belong to a different conversation.
    this.#settleRun(runId, { behavior: 'deny', message: REJECTED });

    return new Promise<PermissionDecision>((resolve) => {
      this.#pending.set(runId, { requestId: request.requestId, runId, resolve, request });
      this.#deps.publish(this.#toPrompt(request, path), runId);
    });
  }

  /**
   * Applies the user's answer. A stale id is ignored, not guessed at.
   *
   * `rejectedLines` narrows an acceptance to part of the write. The tool input
   * is rebuilt so only the kept lines land — V7 proved the host's version is
   * authoritative — and turning down every line is treated as a rejection, so
   * the model is told rather than handed a no-op it believes succeeded.
   */
  decide(
    requestId: string,
    decision: PermissionDecisionId,
    rejectedLines: readonly string[] = [],
  ): void {
    // Looked up by request rather than by run: the answer names the question,
    // and the user may be answering a chat that is not the one in front.
    const pending = [...this.#pending.values()].find(
      (candidate) => candidate.requestId === requestId,
    );
    if (pending === undefined) {
      this.#logger.debug('ignored a decision for a request that is no longer pending', {
        requestId,
      });
      return;
    }
    if (decision !== 'accept') {
      this.#settleRun(pending.runId, { behavior: 'deny', message: REJECTED });
      return;
    }
    if (rejectedLines.length === 0) {
      this.#settleRun(pending.runId, { behavior: 'allow' });
      return;
    }

    const narrowed = this.#narrow(pending.request, rejectedLines);
    if (narrowed === undefined) {
      // Nothing of the write survived, or it could not be rebuilt. Allowing it
      // unchanged would apply what the user just turned down.
      this.#settleRun(pending.runId, { behavior: 'deny', message: REJECTED });
      return;
    }
    this.#logger.info('accepted part of a write', {
      path:
        typeof pending.request.input['file_path'] === 'string'
          ? pending.request.input['file_path']
          : '',
      rejected: rejectedLines.length,
    });
    this.#settleRun(pending.runId, { behavior: 'allow', updatedInput: narrowed });
  }

  /**
   * The tool input with the turned-down lines removed.
   *
   * `undefined` when the request is not an edit we can rebuild, or when the
   * result would be a no-op — replacing a string with itself is a write the
   * user did not ask for and the model would be told had succeeded.
   */
  #narrow(
    request: PermissionRequest,
    rejectedLines: readonly string[],
  ): Readonly<Record<string, unknown>> | undefined {
    const proposed = toProposedEdit(request.requestId, request.toolName, request.input);
    if (proposed === undefined) {
      return undefined;
    }
    const hunks = computeHunks(proposed.oldText, proposed.newText);
    const kept = applyWithRejections(proposed.oldText, hunks, new Set(rejectedLines));
    if (kept === proposed.oldText) {
      return undefined;
    }
    return proposed.tool === 'Write'
      ? { ...request.input, content: kept }
      : { ...request.input, new_string: kept };
  }

  /**
   * Ends a pending prompt because the run did, not because the user answered.
   *
   * The reply still goes out: the CLI may already be gone, in which case the
   * write is harmless, but if it is not then silence is what hangs it.
   */
  /**
   * Ends pending prompts because the runs did, not because the user answered.
   *
   * `runId` ends only that conversation's question; without it, every one. The
   * reply still goes out: the CLI may already be gone, in which case it is
   * harmless, but if it is not then silence is what hangs it.
   */
  abandon(reason: string, runId?: EngineRunId): void {
    const decision: PermissionDecision = { behavior: 'deny', message: reason };
    if (runId !== undefined) {
      this.#settleRun(runId, decision);
      return;
    }
    for (const pending of [...this.#pending.values()]) {
      this.#settleRun(pending.runId, decision);
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.abandon('Claude Studio is shutting down.');
  }

  #settleRun(runId: EngineRunId, decision: PermissionDecision): void {
    const pending = this.#pending.get(runId);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(runId);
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
