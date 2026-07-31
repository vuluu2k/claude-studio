/** Agent task model shared by the queue (core) and the Tasks view (ui). */

import { type EngineRunId, type RunOutcome } from './engine-events.js';

export const TASK_STATES = [
  'queued',
  'planning',
  'running',
  'waiting',
  'reviewing',
  'completed',
  'failed',
  'cancelled',
] as const;

export type TaskState = (typeof TASK_STATES)[number];

/** States from which no further work happens without an explicit retry. */
export const TERMINAL_TASK_STATES: readonly TaskState[] = ['completed', 'failed', 'cancelled'];

export function isTerminalTaskState(state: TaskState): boolean {
  return TERMINAL_TASK_STATES.includes(state);
}

/**
 * Legal state transitions. Encoded as data (not `if` chains) so the machine is
 * testable and the UI can grey out impossible actions.
 */
export const TASK_TRANSITIONS: Readonly<Record<TaskState, readonly TaskState[]>> = {
  queued: ['planning', 'running', 'cancelled', 'failed'],
  // A plan-only task (Claude: Ask / Explain) finishes straight from planning.
  planning: ['waiting', 'running', 'completed', 'cancelled', 'failed'],
  // `waiting` is the plan-confirmation gate: "Không bao giờ edit file ngay."
  waiting: ['running', 'cancelled', 'failed'],
  running: ['reviewing', 'waiting', 'completed', 'cancelled', 'failed'],
  reviewing: ['completed', 'running', 'cancelled', 'failed'],
  completed: [],
  // Retry re-enters the queue rather than resuming mid-flight.
  failed: ['queued'],
  cancelled: ['queued'],
};

export function canTransition(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export type TaskKind = 'ask' | 'edit' | 'explain' | 'refactor' | 'test' | 'optimize' | 'review';

export interface TaskSnapshot {
  readonly id: string;
  readonly kind: TaskKind;
  readonly title: string;
  readonly state: TaskState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  /** Set once the task has an engine run attached. */
  readonly runId?: EngineRunId;
  /** Claude Code session id, enabling resume after a reload. */
  readonly sessionId?: string;
  readonly outcome?: RunOutcome;
  readonly errorMessage?: string;
  readonly attempt: number;
}
