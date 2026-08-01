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
import { type ILogger, type TaskKind, onAbort } from '@claude-studio/shared';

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

export interface EngineTaskExecutorDeps {
  readonly engine: ClaudeEngine;
  readonly broadcaster: RunBroadcaster;
  readonly logger: ILogger;
}

export class EngineTaskExecutor implements ITaskExecutor {
  readonly #deps: EngineTaskExecutorDeps;

  constructor(deps: EngineTaskExecutorDeps) {
    this.#deps = deps;
  }

  async execute(context: TaskExecutionContext): Promise<TaskExecutionOutcome> {
    const { engine, broadcaster, logger } = this.#deps;
    const { definition } = context;

    const run = engine.stream({
      prompt: definition.prompt,
      mode: MODE_BY_TASK_KIND[definition.kind],
      ...(definition.systemPromptAppend === undefined
        ? {}
        : { systemPromptAppend: definition.systemPromptAppend }),
      ...(definition.resumeSessionId === undefined
        ? {}
        : { resumeSessionId: definition.resumeSessionId }),
    });

    context.attachRun(run.id);
    context.setState('running');

    // Queue-level cancellation (user, dispose, timeout) kills the child process.
    const abortSubscription = onAbort(context.signal, () => {
      run.cancel();
    });

    try {
      for await (const event of run.events) {
        broadcaster.publishEngineEvent(context.taskId, run.id, event);
      }
      const summary = await run.completed;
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
      abortSubscription.dispose();
      broadcaster.releaseRun(run.id);
    }
  }
}
