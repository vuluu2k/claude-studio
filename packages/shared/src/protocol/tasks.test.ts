import { describe, expect, it } from 'vitest';

import {
  TASK_STATES,
  TASK_TRANSITIONS,
  canTransition,
  isTerminalTaskState,
  type TaskState,
} from './tasks.js';

describe('task state machine', () => {
  it('declares a transition list for every state', () => {
    for (const state of TASK_STATES) {
      expect(TASK_TRANSITIONS[state]).toBeDefined();
    }
  });

  it('only ever targets known states', () => {
    const known = new Set<TaskState>(TASK_STATES);
    for (const targets of Object.values(TASK_TRANSITIONS)) {
      for (const target of targets) {
        expect(known.has(target)).toBe(true);
      }
    }
  });

  it('never allows a state to transition to itself', () => {
    for (const state of TASK_STATES) {
      expect(canTransition(state, state)).toBe(false);
    }
  });

  it('gates execution behind the waiting (plan confirmation) state', () => {
    expect(canTransition('planning', 'waiting')).toBe(true);
    expect(canTransition('waiting', 'running')).toBe(true);
  });

  it('treats completed as final', () => {
    expect(TASK_TRANSITIONS.completed).toHaveLength(0);
    expect(isTerminalTaskState('completed')).toBe(true);
  });

  it('lets failed and cancelled tasks be retried by re-queueing', () => {
    expect(canTransition('failed', 'queued')).toBe(true);
    expect(canTransition('cancelled', 'queued')).toBe(true);
  });

  it('lets any non-terminal state fail or cancel', () => {
    for (const state of TASK_STATES) {
      if (isTerminalTaskState(state)) {
        continue;
      }
      expect(canTransition(state, 'failed')).toBe(true);
      expect(canTransition(state, 'cancelled')).toBe(true);
    }
  });
});
