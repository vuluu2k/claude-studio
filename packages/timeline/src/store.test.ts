import { FakeClock, type EngineEvent } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { TimelineStore } from './store.js';

function store(retention = 100): TimelineStore {
  return new TimelineStore({ clock: new FakeClock(), retention });
}

const text = (value: string): EngineEvent => ({ kind: 'text', text: value });

describe('TimelineStore', () => {
  it('records an entry per event, in arrival order', () => {
    const timeline = store();

    timeline.record('task_1', 'run_1', text('a'));
    timeline.record('task_1', 'run_1', text('b'));

    expect(timeline.entries().map((entry) => entry.event)).toEqual([text('a'), text('b')]);
  });

  it('numbers entries monotonically so the UI can order them without a clock', () => {
    const timeline = store();

    timeline.record('task_1', 'run_1', text('a'));
    timeline.record('task_2', 'run_2', text('b'));

    expect(timeline.entries().map((entry) => entry.seq)).toEqual([0, 1]);
  });

  it('drops the oldest entries past the retention cap', () => {
    const timeline = store(3);

    for (const value of ['a', 'b', 'c', 'd']) {
      timeline.record('task_1', 'run_1', text(value));
    }

    expect(timeline.entries()).toHaveLength(3);
    expect(timeline.entries()[0]?.event).toEqual(text('b'));
  });

  it('keeps sequence numbers stable after eviction, so nothing is renumbered', () => {
    const timeline = store(2);

    for (const value of ['a', 'b', 'c']) {
      timeline.record('task_1', 'run_1', text(value));
    }

    expect(timeline.entries().map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('filters by task', () => {
    const timeline = store();

    timeline.record('task_1', 'run_1', text('a'));
    timeline.record('task_2', 'run_2', text('b'));

    expect(timeline.entries({ taskId: 'task_2' })).toHaveLength(1);
  });

  it('filters by event kind, which is what the noise toggle needs', () => {
    const timeline = store();

    timeline.record('task_1', 'run_1', text('a'));
    timeline.record('task_1', 'run_1', {
      kind: 'hook',
      hookName: 'guard',
      hookEvent: 'PreToolUse',
      phase: 'started',
    });

    expect(timeline.entries({ kinds: ['text'] })).toHaveLength(1);
  });

  it('notifies a listener as entries arrive', () => {
    const timeline = store();
    const seen: number[] = [];
    timeline.onDidRecord((entry) => {
      seen.push(entry.seq);
    });

    timeline.record('task_1', 'run_1', text('a'));

    expect(seen).toEqual([0]);
  });

  it('stops notifying once the subscription is disposed', () => {
    const timeline = store();
    const seen: number[] = [];
    const subscription = timeline.onDidRecord((entry) => seen.push(entry.seq));

    subscription.dispose();
    timeline.record('task_1', 'run_1', text('a'));

    expect(seen).toEqual([]);
  });

  it('clears everything on request', () => {
    const timeline = store();
    timeline.record('task_1', 'run_1', text('a'));

    timeline.clear();

    expect(timeline.entries()).toEqual([]);
  });
});

describe('disposal', () => {
  it('releases its entries and stops notifying', () => {
    const timeline = store();
    const seen: number[] = [];
    timeline.onDidRecord((entry) => {
      seen.push(entry.seq);
    });
    timeline.record('task_1', 'run_1', text('a'));

    timeline.dispose();

    expect(timeline.entries()).toEqual([]);
    // A disposed store that still held listeners would keep the webview that
    // registered them alive for the life of the window.
    expect(seen).toEqual([0]);
  });
});
