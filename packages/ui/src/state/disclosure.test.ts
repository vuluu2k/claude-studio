import type { TaskSnapshot } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { preferredView } from './disclosure.js';

function task(state: TaskSnapshot['state']): TaskSnapshot {
  return {
    id: `task_${state}`,
    kind: 'ask',
    title: 'a task',
    state,
    createdAt: 0,
    updatedAt: 0,
  } as TaskSnapshot;
}

describe('preferredView', () => {
  it('opens on chat when nothing is happening', () => {
    expect(preferredView({ reviewPending: 0, tasks: [] })).toBe('chat');
  });

  it('opens on review when edits are waiting for a decision', () => {
    expect(preferredView({ reviewPending: 2, tasks: [] })).toBe('review');
  });

  it('puts review above a running task, because files are about to change', () => {
    expect(preferredView({ reviewPending: 1, tasks: [task('running')] })).toBe('review');
  });

  it('opens on tasks while one is in flight', () => {
    expect(preferredView({ reviewPending: 0, tasks: [task('running')] })).toBe('tasks');
  });

  it('counts a task waiting on a plan as in flight', () => {
    expect(preferredView({ reviewPending: 0, tasks: [task('waiting')] })).toBe('tasks');
  });

  it('ignores tasks that have already finished', () => {
    expect(preferredView({ reviewPending: 0, tasks: [task('completed'), task('failed')] })).toBe(
      'chat',
    );
  });

  it('never overrides what the user chose', () => {
    expect(
      preferredView({ reviewPending: 5, tasks: [task('running')], userSelected: 'settings' }),
    ).toBe('settings');
  });

  it('honours an explicit choice even when it matches nothing interesting', () => {
    expect(preferredView({ reviewPending: 0, tasks: [], userSelected: 'mcp' })).toBe('mcp');
  });
});
