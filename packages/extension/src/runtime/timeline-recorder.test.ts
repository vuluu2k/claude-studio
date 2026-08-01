import { FakeClock } from '@claude-studio/shared';
import { TimelineStore } from '@claude-studio/timeline';
import { describe, expect, it } from 'vitest';

import { RunBroadcaster } from './run-broadcaster.js';
import { recordBroadcastsInTimeline } from './timeline-recorder.js';

function wired(): { broadcaster: RunBroadcaster; timeline: TimelineStore; stop: () => void } {
  const clock = new FakeClock();
  const broadcaster = new RunBroadcaster(clock);
  const timeline = new TimelineStore({ clock, retention: 100 });
  const subscription = recordBroadcastsInTimeline(broadcaster, timeline);
  return {
    broadcaster,
    timeline,
    stop: () => {
      subscription.dispose();
    },
  };
}

describe('recordBroadcastsInTimeline', () => {
  it('records every engine event the broadcaster publishes', () => {
    const { broadcaster, timeline } = wired();

    broadcaster.publishEngineEvent('task_1', 'run_1', { kind: 'text', text: 'a' });
    broadcaster.publishEngineEvent('task_1', 'run_1', { kind: 'text', text: 'b' });

    expect(timeline.entries()).toHaveLength(2);
  });

  it('carries the task and run through, so the timeline can filter by either', () => {
    const { broadcaster, timeline } = wired();

    broadcaster.publishEngineEvent('task_7', 'run_9', { kind: 'text', text: 'a' });

    expect(timeline.entries()[0]).toMatchObject({ taskId: 'task_7', runId: 'run_9' });
  });

  it('ignores messages that are not engine events', () => {
    const { broadcaster, timeline } = wired();

    broadcaster.publish({ type: 'host/viewChanged', view: 'chat' });

    expect(timeline.entries()).toEqual([]);
  });

  it('stops recording once the subscription is disposed', () => {
    const { broadcaster, timeline, stop } = wired();

    stop();
    broadcaster.publishEngineEvent('task_1', 'run_1', { kind: 'text', text: 'a' });

    expect(timeline.entries()).toEqual([]);
  });
});
