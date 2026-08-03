/**
 * Bridges the task queue to the engine.
 *
 * This is the only class that knows both, which is why `TaskQueue` has no idea
 * the CLI exists and `ClaudeEngine` has no idea tasks exist.
 */

import {
  type ClaudeEngine,
  type EngineMode,
  type ITaskExecutor,
  type TaskExecutionContext,
  type TaskExecutionOutcome,
} from '@claude-studio/core';
import { proposedEditFromEvent, type ProposedEdit } from '@claude-studio/diff';
import { type Clock, type ILogger, type TaskKind, onAbort } from '@claude-studio/shared';

import { DeltaCoalescer } from './delta-coalescer.js';
import { type PlanGate } from './plan-gate.js';

import { type RunBroadcaster } from './run-broadcaster.js';

/**
 * Task kind → engine mode.
 *
 * The write kinds reach `edit` as of Milestone 4. That is safe by construction
 * rather than by promise: `edit` maps to the CLI's `manual` permission mode, so
 * the CLI announces each change as a tool_use block and its own write is
 * refused. Nothing lands until the host applies it on the user's accept.
 *
 * `ask` and `explain` stay read-only. Asking a question must never be a way to
 * end up changing a file.
 */
const MODE_BY_TASK_KIND: Readonly<Record<TaskKind, EngineMode>> = {
  ask: 'plan',
  explain: 'plan',
  review: 'review',
  edit: 'edit',
  refactor: 'edit',
  test: 'edit',
  optimize: 'edit',
};

/** Kinds whose engine mode can change a file, and so must be planned first. */
const PLANNED_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>([
  'edit',
  'refactor',
  'test',
  'optimize',
]);

export interface EngineTaskExecutorDeps {
  readonly engine: ClaudeEngine;
  /**
   * Required, not optional. A gate that could be omitted would mean the safe
   * path is the one you have to remember, and production and tests would be
   * exercising different code.
   */
  readonly planGate: PlanGate;
  /** Drives the delta-coalescing window. Injected so tests stay deterministic. */
  readonly clock: Clock;
  readonly broadcaster: RunBroadcaster;
  readonly logger: ILogger;
  /**
   * Opens an after-the-fact review of what a run wrote.
   *
   * Optional because a fake engine in a test has nothing to review, and because
   * a workspace that is not a git repository cannot produce a restore point —
   * in which case `checkpoint` returns `undefined` and the review renders
   * without the ability to revert, which the Composer reports to its caller.
   */
  readonly review?: {
    /** Taken before the run, so there is something to revert to. */
    readonly checkpoint: () => Promise<string | undefined>;
    readonly begin: (edits: readonly ProposedEdit[], sha: string | undefined) => Promise<void>;
  };
}

export class EngineTaskExecutor implements ITaskExecutor {
  readonly #deps: EngineTaskExecutorDeps;

  constructor(deps: EngineTaskExecutorDeps) {
    this.#deps = deps;
  }

  async execute(context: TaskExecutionContext): Promise<TaskExecutionOutcome> {
    const { definition } = context;

    if (PLANNED_KINDS.has(definition.kind)) {
      const approved = await this.#planFirst(context);
      if (!approved) {
        return { outcome: 'cancelled' };
      }
    }

    return this.#runOnce(context, MODE_BY_TASK_KIND[definition.kind]);
  }

  /**
   * Runs the task read-only, parks it in `waiting` holding the plan, and reports
   * whether a human approved it.
   *
   * This is what `waiting` was declared for in Milestone 1 and never used.
   */
  async #planFirst(context: TaskExecutionContext): Promise<boolean> {
    const { engine, broadcaster, planGate, logger } = this.#deps;

    // `stream` with an explicit mode rather than `plan()`, so both phases go
    // through one code path and a fake engine needs to implement one method.
    const run = engine.stream({
      mode: 'plan',
      prompt: context.definition.prompt,
      ...(context.definition.systemPromptAppend === undefined
        ? {}
        : { systemPromptAppend: context.definition.systemPromptAppend }),
      // The plan pass sees the images too. "Build the screen in this
      // screenshot" is a plan about a picture — planning it without the
      // picture produces a plan about nothing, which the user then approves.
      ...(context.definition.attachments === undefined
        ? {}
        : { attachments: context.definition.attachments }),
    });
    context.attachRun(run.id);
    context.setState('planning');

    const abortSubscription = onAbort(context.signal, () => {
      run.cancel();
    });

    let plan = '';
    const coalescer = new DeltaCoalescer({
      clock: this.#deps.clock,
      emit: (event) => {
        broadcaster.publishEngineEvent(context.taskId, run.id, event);
      },
    });
    try {
      for await (const event of run.events) {
        if (event.kind === 'text') {
          plan += event.text;
        }
        coalescer.push(event);
      }
      coalescer.flush();
      const summary = await run.completed;
      if (summary.outcome !== 'success') {
        return false;
      }
    } finally {
      coalescer.dispose();
      abortSubscription.dispose();
      broadcaster.releaseRun(run.id);
    }

    context.setState('waiting');
    const verdict = await planGate.request(context.taskId, plan.trim());
    logger.info('plan verdict', { taskId: context.taskId, verdict });
    return verdict === 'confirmed';
  }

  async #runOnce(context: TaskExecutionContext, mode: EngineMode): Promise<TaskExecutionOutcome> {
    const { engine, broadcaster, logger, review } = this.#deps;
    const { definition } = context;

    // Taken before anything runs, and only for a mode that can write: a
    // read-only run has nothing to revert, and shelling out to git on every
    // question would put a process spawn in front of every answer.
    const checkpointSha =
      review !== undefined && mode === 'edit' ? await review.checkpoint() : undefined;
    const proposed: ProposedEdit[] = [];

    const run = engine.stream({
      prompt: definition.prompt,
      mode,
      ...(definition.systemPromptAppend === undefined
        ? {}
        : { systemPromptAppend: definition.systemPromptAppend }),
      ...(definition.resumeSessionId === undefined
        ? {}
        : { resumeSessionId: definition.resumeSessionId }),
      ...(definition.attachments === undefined ? {} : { attachments: definition.attachments }),
    });

    context.attachRun(run.id);
    context.setState('running');

    // Queue-level cancellation (user, dispose, timeout) kills the child process.
    const abortSubscription = onAbort(context.signal, () => {
      run.cancel();
    });

    const coalescer = new DeltaCoalescer({
      clock: this.#deps.clock,
      emit: (event) => {
        broadcaster.publishEngineEvent(context.taskId, run.id, event);
      },
    });

    try {
      for await (const event of run.events) {
        const edit = proposedEditFromEvent(event);
        if (edit !== undefined) {
          proposed.push(edit);
        }
        coalescer.push(event);
      }
      coalescer.flush();
      const summary = await run.completed;

      // After the events, not during: a review opened mid-run would be a
      // moving target, and the files are only settled once the CLI has stopped
      // writing to them.
      if (review !== undefined && proposed.length > 0) {
        await review.begin(proposed, checkpointSha);
      }

      logger.debug('run finished', {
        taskId: context.taskId,
        outcome: summary.outcome,
        costUsd: summary.totalCostUsd,
      });

      return {
        outcome: summary.outcome,
        ...(summary.sessionId === '' ? {} : { sessionId: summary.sessionId }),
        ...(summary.errorMessage === undefined ? {} : { errorMessage: summary.errorMessage }),
      };
    } finally {
      coalescer.dispose();
      abortSubscription.dispose();
      broadcaster.releaseRun(run.id);
    }
  }
}
