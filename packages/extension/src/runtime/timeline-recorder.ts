import { type IDisposable } from '@claude-studio/shared';
import { type TimelineStore } from '@claude-studio/timeline';

import { type RunBroadcaster } from './run-broadcaster.js';

/**
 * Feeds everything the broadcaster publishes into the timeline.
 *
 * The broadcaster already exists so runs can outlive webviews; the timeline is
 * the second consumer of that same stream. Recording here rather than inside
 * the broadcaster keeps the broadcaster's single job intact — it delivers
 * messages, it does not decide who keeps them.
 */
export function recordBroadcastsInTimeline(
  broadcaster: RunBroadcaster,
  timeline: TimelineStore,
): IDisposable {
  return broadcaster.onMessage((message) => {
    if (message.type !== 'host/engineEvent') {
      return;
    }
    timeline.record(message.taskId, message.envelope.runId, message.envelope.event);
  });
}
