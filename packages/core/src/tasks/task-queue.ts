/**
 * Agent task queue.
 *
 * The queue owns *scheduling and state*, not *work*. Actual execution is
 * delegated to an injected {@link ITaskExecutor}, so the queue has no idea the
 * Claude Code CLI exists and can be tested with a two-line fake.
 *
 * State transitions are validated against the shared transition table, so an
 * executor cannot drive a task into an impossible state.
 */

import {
  type Clock,
  Emitter,
  type EngineRunId,
  type Event,
  type IDisposable,
  type ILogger,
  type IdGenerator,
  type PromptAttachment,
  StudioError,
  type RunOutcome,
  type TaskKind,
  type TaskSnapshot,
  type TaskState,
  canTransition,
  isTerminalTaskState,
  nullLogger,
} from '@claude-studio/shared';

export interface TaskDefinition {
  readonly kind: TaskKind;
  readonly title: string;
  readonly prompt: string;
  readonly systemPromptAppend?: string;
  /** Resume an existing Claude Code session rather than starting fresh. */
  readonly resumeSessionId?: string;
  /** Images the user attached to the prompt this task carries. */
  readonly attachments?: readonly PromptAttachment[];
}

export interface TaskExecutionContext {
  readonly taskId: string;
  readonly definition: TaskDefinition;
  readonly attempt: number;
  /** Aborts when the task is cancelled or the queue is disposed. */
  readonly signal: AbortSignal;
  /** Advances the task's lifecycle. Throws on an illegal transition. */
  setState(state: Extract<TaskState, 'planning' | 'waiting' | 'running' | 'reviewing'>): void;
  /** Links the task to its engine run so the UI can stream and cancel it. */
  attachRun(runId: EngineRunId, sessionId?: string): void;
}

export interface TaskExecutionOutcome {
  readonly outcome: RunOutcome;
  readonly sessionId?: string;
  readonly errorMessage?: string;
}

export interface ITaskExecutor {
  execute(context: TaskExecutionContext): Promise<TaskExecutionOutcome>;
}

interface TaskRecord {
  snapshot: TaskSnapshot;
  readonly definition: TaskDefinition;
  controller?: AbortController;
}

export interface TaskQueueOptions {
  readonly executor: ITaskExecutor;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger?: ILogger;
  /** Concurrent tasks. Default 1: agent work is serialised so edits stay reviewable. */
  readonly concurrency?: number;
}

export class TaskQueue implements IDisposable {
  readonly #records = new Map<string, TaskRecord>();
  /** FIFO of task ids waiting for a slot. */
  readonly #pending: string[] = [];
  readonly #running = new Set<string>();
  readonly #onDidChange = new Emitter<readonly TaskSnapshot[]>();
  readonly #options: Required<Omit<TaskQueueOptions, 'logger'>>;
  readonly #logger: ILogger;
  #disposed = false;

  constructor(options: TaskQueueOptions) {
    this.#options = {
      executor: options.executor,
      clock: options.clock,
      ids: options.ids,
      concurrency: options.concurrency ?? 1,
    };
    this.#logger = (options.logger ?? nullLogger).child('tasks');
  }

  readonly onDidChange: Event<readonly TaskSnapshot[]> = this.#onDidChange.event;

  /** Newest first, which is the order the Tasks view renders. */
  get snapshots(): readonly TaskSnapshot[] {
    return [...this.#records.values()]
      .map((record) => record.snapshot)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  get(taskId: string): TaskSnapshot | undefined {
    return this.#records.get(taskId)?.snapshot;
  }

  enqueue(definition: TaskDefinition): string {
    if (this.#disposed) {
      throw new StudioError('task.invalid_transition', 'Cannot enqueue on a disposed queue');
    }
    const now = this.#options.clock.now();
    const id = this.#options.ids.short('task');
    this.#records.set(id, {
      definition,
      snapshot: {
        id,
        kind: definition.kind,
        title: definition.title,
        state: 'queued',
        createdAt: now,
        updatedAt: now,
        attempt: 0,
        ...(definition.resumeSessionId === undefined
          ? {}
          : { sessionId: definition.resumeSessionId }),
      },
    });
    this.#pending.push(id);
    this.#emitChange();
    this.#pump();
    return id;
  }

  /**
   * Cancels a task. A queued task is cancelled synchronously; a running one is
   * aborted and reaches `cancelled` when its executor unwinds.
   */
  cancel(taskId: string): void {
    const record = this.#records.get(taskId);
    if (!record || isTerminalTaskState(record.snapshot.state)) {
      return;
    }
    record.controller?.abort(new StudioError('engine.cancelled', 'Task cancelled'));
    if (!this.#running.has(taskId)) {
      this.#removePending(taskId);
      this.#transition(taskId, 'cancelled');
    }
  }

  /** Re-queues a failed or cancelled task as a new attempt. */
  retry(taskId: string): void {
    const record = this.#records.get(taskId);
    if (!record) {
      throw new StudioError('task.invalid_transition', `Unknown task '${taskId}'`);
    }
    this.#transition(taskId, 'queued', {
      attempt: record.snapshot.attempt,
      clearFailure: true,
    });
    this.#pending.push(taskId);
    this.#emitChange();
    this.#pump();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const record of this.#records.values()) {
      record.controller?.abort(new StudioError('engine.cancelled', 'Queue disposed'));
    }
    this.#pending.length = 0;
    this.#onDidChange.dispose();
  }

  #pump(): void {
    while (this.#running.size < this.#options.concurrency && this.#pending.length > 0) {
      const taskId = this.#pending.shift();
      if (taskId === undefined) {
        return;
      }
      const record = this.#records.get(taskId);
      if (record?.snapshot.state !== 'queued') {
        continue;
      }
      this.#running.add(taskId);
      // Fire and forget: #run owns every failure path and always releases the slot.
      void this.#run(taskId, record);
    }
  }

  async #run(taskId: string, record: TaskRecord): Promise<void> {
    const controller = new AbortController();
    record.controller = controller;

    const attempt = record.snapshot.attempt + 1;
    this.#patch(taskId, {
      attempt,
      startedAt: this.#options.clock.now(),
    });
    this.#transition(taskId, 'planning');

    let outcome: TaskExecutionOutcome;
    try {
      outcome = await this.#options.executor.execute({
        taskId,
        definition: record.definition,
        attempt,
        signal: controller.signal,
        setState: (state) => {
          this.#transition(taskId, state);
        },
        attachRun: (runId, sessionId) => {
          this.#patch(taskId, {
            runId,
            ...(sessionId === undefined ? {} : { sessionId }),
          });
        },
      });
    } catch (error) {
      outcome = {
        outcome: controller.signal.aborted ? 'cancelled' : 'error',
        errorMessage: error instanceof Error ? error.message : String(error),
      };
      if (!controller.signal.aborted) {
        this.#logger.error('task executor threw', error, { taskId });
      }
    } finally {
      this.#running.delete(taskId);
    }

    this.#patch(taskId, {
      finishedAt: this.#options.clock.now(),
      outcome: outcome.outcome,
      ...(outcome.sessionId === undefined ? {} : { sessionId: outcome.sessionId }),
      ...(outcome.errorMessage === undefined ? {} : { errorMessage: outcome.errorMessage }),
    });
    this.#transition(taskId, TERMINAL_STATE_BY_OUTCOME[outcome.outcome]);
    this.#pump();
  }

  #transition(
    taskId: string,
    to: TaskState,
    options: { attempt?: number; clearFailure?: boolean } = {},
  ): void {
    const record = this.#records.get(taskId);
    if (!record) {
      return;
    }
    const from = record.snapshot.state;
    if (from === to) {
      return;
    }
    if (!canTransition(from, to)) {
      throw new StudioError(
        'task.invalid_transition',
        `Task '${taskId}' cannot move from '${from}' to '${to}'`,
        { details: { taskId, from, to } },
      );
    }

    record.snapshot = {
      ...(options.clearFailure === true ? clearFailureFields(record.snapshot) : record.snapshot),
      state: to,
      updatedAt: this.#options.clock.now(),
      ...(options.attempt === undefined ? {} : { attempt: options.attempt }),
    };
    this.#emitChange();
  }

  #patch(taskId: string, patch: Partial<TaskSnapshot>): void {
    const record = this.#records.get(taskId);
    if (!record) {
      return;
    }
    record.snapshot = {
      ...record.snapshot,
      ...patch,
      updatedAt: this.#options.clock.now(),
    };
    this.#emitChange();
  }

  #removePending(taskId: string): void {
    const index = this.#pending.indexOf(taskId);
    if (index !== -1) {
      this.#pending.splice(index, 1);
    }
  }

  #emitChange(): void {
    if (this.#disposed) {
      return;
    }
    this.#onDidChange.fire(this.snapshots);
  }
}

/**
 * Drops the previous attempt's failure so a retried task starts visually clean.
 *
 * The fields are deleted rather than set to `undefined`: with
 * `exactOptionalPropertyTypes`, "absent" and "present but undefined" are
 * different, and the UI checks for absence.
 */
function clearFailureFields(snapshot: TaskSnapshot): TaskSnapshot {
  const {
    errorMessage: _errorMessage,
    outcome: _outcome,
    finishedAt: _finishedAt,
    ...rest
  } = snapshot;
  return rest;
}

const TERMINAL_STATE_BY_OUTCOME: Readonly<Record<RunOutcome, TaskState>> = {
  success: 'completed',
  error: 'failed',
  cancelled: 'cancelled',
};
