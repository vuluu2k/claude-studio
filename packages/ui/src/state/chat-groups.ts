/**
 * Buckets past conversations by age.
 *
 * A flat list of forty timestamps tells you nothing at a glance; "Today" and
 * "Older" is what makes the panel scannable. `now` is a parameter rather than a
 * clock read so the boundaries are testable — a grouping function that consults
 * the clock can only be tested on the day it is run.
 */

import type { ChatSummary } from '@claude-studio/shared';

export interface ChatGroup {
  readonly label: string;
  readonly chats: readonly ChatSummary[];
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * Boundaries, widest last. The first one a chat falls inside wins, so order is
 * the rule rather than a chain of comparisons.
 */
const BUCKETS: readonly { readonly label: string; readonly within: number }[] = [
  { label: 'Today', within: DAY },
  { label: 'Last 7 days', within: 7 * DAY },
  { label: 'Last 30 days', within: 30 * DAY },
];

export function groupChats(chats: readonly ChatSummary[], now: number): readonly ChatGroup[] {
  const buckets = new Map<string, ChatSummary[]>();
  const older: ChatSummary[] = [];

  // Newest first within every group, whatever order the host sent.
  for (const chat of [...chats].sort((left, right) => right.updatedAt - left.updatedAt)) {
    const age = now - chat.updatedAt;
    // A timestamp in the future is a clock that disagrees with ours, not a
    // conversation from tomorrow. `Today` is the honest place for it.
    const bucket = BUCKETS.find((candidate) => age < candidate.within);
    if (bucket === undefined) {
      older.push(chat);
      continue;
    }
    const existing = buckets.get(bucket.label);
    if (existing === undefined) {
      buckets.set(bucket.label, [chat]);
    } else {
      existing.push(chat);
    }
  }

  const groups: ChatGroup[] = [];
  for (const { label } of BUCKETS) {
    const chatsInBucket = buckets.get(label);
    if (chatsInBucket !== undefined && chatsInBucket.length > 0) {
      groups.push({ label, chats: chatsInBucket });
    }
  }
  if (older.length > 0) {
    groups.push({ label: 'Older', chats: older });
  }
  return groups;
}
