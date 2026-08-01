import { describe, expect, it } from 'vitest';

import { currentActivity, elapsedLabel } from './activity.js';
import type { TimelineEntry } from './store.js';

function entry(overrides: Partial<TimelineEntry>): TimelineEntry {
  return {
    id: 'e1',
    taskId: 'task_1',
    kind: 'text',
    text: '',
    timestamp: 0,
    ...overrides,
  };
}

describe('currentActivity', () => {
  it('says starting before anything has happened', () => {
    expect(currentActivity([])).toEqual({ label: 'Starting' });
  });

  it('names the tool in words the user recognises', () => {
    const activity = currentActivity([
      entry({ kind: 'tool_use', toolName: 'Read', text: 'Read · src/a.ts' }),
    ]);

    expect(activity).toEqual({ label: 'Reading', detail: 'src/a.ts' });
  });

  it('keeps the target of the step, which is the useful half', () => {
    expect(
      currentActivity([entry({ kind: 'tool_use', toolName: 'Bash', text: 'Bash · pnpm test' })]),
    ).toMatchObject({ label: 'Running', detail: 'pnpm test' });
  });

  it('falls back to a generic verb for a tool it does not know', () => {
    expect(
      currentActivity([entry({ kind: 'tool_use', toolName: 'SomeMcpTool', text: 'SomeMcpTool' })]),
    ).toEqual({ label: 'Working' });
  });

  it('reports thinking', () => {
    expect(currentActivity([entry({ kind: 'thinking', text: 'hmm' })])).toEqual({
      label: 'Thinking',
    });
  });

  it('reports writing while the answer streams', () => {
    expect(currentActivity([entry({ kind: 'text', text: 'The fix is' })])).toEqual({
      label: 'Writing',
    });
  });

  it('does not call the user own prompt an answer being written', () => {
    expect(currentActivity([entry({ kind: 'text', taskId: '', text: 'fix this' })])).toEqual({
      label: 'Starting',
    });
  });

  it('follows the most recent step', () => {
    const activity = currentActivity([
      entry({ id: 'a', kind: 'thinking', text: 'hmm' }),
      entry({ id: 'b', kind: 'tool_use', toolName: 'Edit', text: 'Edit · src/b.ts' }),
    ]);

    expect(activity.label).toBe('Editing');
  });
});

describe('elapsedLabel', () => {
  it('counts whole seconds', () => {
    expect(elapsedLabel(0, 4200)).toBe('4s');
  });

  it('switches to minutes past a minute', () => {
    expect(elapsedLabel(0, 95_000)).toBe('1m 35s');
  });

  it('never shows a negative time when clocks disagree', () => {
    expect(elapsedLabel(1000, 0)).toBe('0s');
  });
});
