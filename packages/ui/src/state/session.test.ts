import type { TaskSnapshot } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { resumableSessionId } from './session.js';

function task(overrides: Partial<TaskSnapshot>): TaskSnapshot {
  return {
    id: 'task_1',
    kind: 'ask',
    title: 'a task',
    state: 'completed',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  } as TaskSnapshot;
}

describe('resumableSessionId', () => {
  it('finds nothing before anything has run', () => {
    expect(resumableSessionId([])).toBeUndefined();
  });

  it('returns the session of the most recently updated task', () => {
    expect(
      resumableSessionId([
        task({ id: 'a', sessionId: 'old', updatedAt: 10 }),
        task({ id: 'b', sessionId: 'new', updatedAt: 20 }),
      ]),
    ).toBe('new');
  });

  it('ignores order in the array and trusts the timestamp', () => {
    expect(
      resumableSessionId([
        task({ id: 'b', sessionId: 'new', updatedAt: 20 }),
        task({ id: 'a', sessionId: 'old', updatedAt: 10 }),
      ]),
    ).toBe('new');
  });

  it('skips tasks the CLI never reported a session for', () => {
    expect(
      resumableSessionId([
        task({ id: 'a', sessionId: 'usable', updatedAt: 10 }),
        task({ id: 'b', updatedAt: 20 }),
      ]),
    ).toBe('usable');
  });

  it('skips a cancelled task, whose session may be mid-turn', () => {
    expect(
      resumableSessionId([
        task({ id: 'a', sessionId: 'good', updatedAt: 10 }),
        task({ id: 'b', sessionId: 'aborted', state: 'cancelled', updatedAt: 20 }),
      ]),
    ).toBe('good');
  });

  it('resumes from a failed task, because the conversation still happened', () => {
    expect(resumableSessionId([task({ sessionId: 'partial', state: 'failed' })])).toBe('partial');
  });

  it('finds nothing when no task ever produced a session', () => {
    expect(resumableSessionId([task({ id: 'a' }), task({ id: 'b' })])).toBeUndefined();
  });
});
