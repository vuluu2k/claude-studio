import { describe, expect, it } from 'vitest';

import { groupChats } from './chat-groups.js';

const NOW = Date.parse('2026-08-01T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const chat = (title: string, ago: number) =>
  ({ sessionId: title, title, updatedAt: NOW - ago, origin: 'studio' }) as const;

describe('groupChats', () => {
  it('has no groups when there is nothing to show', () => {
    expect(groupChats([], NOW)).toEqual([]);
  });

  it('buckets by age, widest last', () => {
    const groups = groupChats(
      [
        chat('this morning', 3 * HOUR),
        chat('midweek', 3 * DAY),
        chat('a fortnight ago', 14 * DAY),
        chat('ancient', 400 * DAY),
      ],
      NOW,
    );

    expect(groups.map((group) => group.label)).toEqual([
      'Today',
      'Last 7 days',
      'Last 30 days',
      'Older',
    ]);
  });

  it('omits a bucket nothing falls into', () => {
    const groups = groupChats([chat('recent', HOUR), chat('old', 100 * DAY)], NOW);

    expect(groups.map((group) => group.label)).toEqual(['Today', 'Older']);
  });

  it('orders newest first inside a group, whatever order it was given', () => {
    const groups = groupChats([chat('older', 5 * HOUR), chat('newer', HOUR)], NOW);

    expect(groups[0]?.chats.map((entry) => entry.title)).toEqual(['newer', 'older']);
  });

  /**
   * A timestamp ahead of ours means the two clocks disagree, not that the
   * conversation happens tomorrow. Anything else would drop it into "Older",
   * which is the furthest possible place from the truth.
   */
  it('treats a future timestamp as today', () => {
    const groups = groupChats([chat('skewed clock', -HOUR)], NOW);

    expect(groups.map((group) => group.label)).toEqual(['Today']);
  });
});
