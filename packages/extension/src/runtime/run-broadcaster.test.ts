import { FakeClock, type HostToWebviewMessage } from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import { RunBroadcaster } from './run-broadcaster.js';

describe('RunBroadcaster', () => {
  it('numbers events per run so a subscriber can detect gaps', () => {
    const received: HostToWebviewMessage[] = [];
    const broadcaster = new RunBroadcaster(new FakeClock(500));
    broadcaster.onMessage((message) => received.push(message));

    broadcaster.publishEngineEvent('task_1', 'run_1', { kind: 'text', text: 'a' });
    broadcaster.publishEngineEvent('task_1', 'run_1', { kind: 'text', text: 'b' });
    broadcaster.publishEngineEvent('task_2', 'run_2', { kind: 'text', text: 'c' });

    expect(
      received.map((message) =>
        message.type === 'host/engineEvent'
          ? [
              message.taskId,
              message.envelope.runId,
              message.envelope.seq,
              message.envelope.timestamp,
            ]
          : null,
      ),
    ).toEqual([
      ['task_1', 'run_1', 1, 500],
      ['task_1', 'run_1', 2, 500],
      ['task_2', 'run_2', 1, 500],
    ]);
  });

  it('restarts numbering once a run is released', () => {
    const received: HostToWebviewMessage[] = [];
    const broadcaster = new RunBroadcaster(new FakeClock());
    broadcaster.onMessage((message) => received.push(message));

    broadcaster.publishEngineEvent('t', 'run_1', { kind: 'text', text: 'a' });
    broadcaster.releaseRun('run_1');
    broadcaster.publishEngineEvent('t', 'run_1', { kind: 'text', text: 'b' });

    const sequences = received.flatMap((message) =>
      message.type === 'host/engineEvent' ? [message.envelope.seq] : [],
    );
    expect(sequences).toEqual([1, 1]);
  });

  it('stops delivering to a subscriber that unsubscribed', () => {
    const listener = vi.fn();
    const broadcaster = new RunBroadcaster(new FakeClock());
    const subscription = broadcaster.onMessage(listener);

    subscription.dispose();
    broadcaster.publish({ type: 'host/notice', severity: 'info', message: 'hi' });

    expect(listener).not.toHaveBeenCalled();
  });

  it('drops subscribers on dispose so a torn-down webview cannot be posted to', () => {
    const listener = vi.fn();
    const broadcaster = new RunBroadcaster(new FakeClock());
    broadcaster.onMessage(listener);

    broadcaster.dispose();
    broadcaster.publish({ type: 'host/notice', severity: 'info', message: 'hi' });

    expect(listener).not.toHaveBeenCalled();
  });
});
