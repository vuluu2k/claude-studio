import { describe, expect, it } from 'vitest';

import { ChatOwnership } from './chat-ownership.js';

describe('ChatOwnership', () => {
  it('gives a claimed task to exactly one host', () => {
    const ownership = new ChatOwnership();
    ownership.claim('panel-1', 'task_1');

    expect(ownership.owns('panel-1', 'task_1')).toBe(true);
    expect(ownership.owns('panel-2', 'task_1')).toBe(false);
  });

  /**
   * `Claude: Ask` from the palette starts a run with no chat behind it.
   * Without a fallback the user would watch nothing happen.
   */
  it('gives an unclaimed task to the fallback host', () => {
    const ownership = new ChatOwnership();
    ownership.setFallback('sidebar');

    expect(ownership.owns('sidebar', 'task_1')).toBe(true);
    expect(ownership.owns('panel-1', 'task_1')).toBe(false);
  });

  it('does not let the fallback take a task another host claimed', () => {
    const ownership = new ChatOwnership();
    ownership.setFallback('sidebar');
    ownership.claim('panel-1', 'task_1');

    expect(ownership.owns('sidebar', 'task_1')).toBe(false);
  });

  /**
   * Showing an unowned run everywhere would be the easy default and the wrong
   * one: one run drawn in three panels reads as three runs.
   */
  it('shows an unclaimed task nowhere when there is no fallback', () => {
    const ownership = new ChatOwnership();

    expect(ownership.owns('panel-1', 'task_1')).toBe(false);
    expect(ownership.owns('panel-2', 'task_1')).toBe(false);
  });

  it('forgets a closed host without disturbing the others', () => {
    const ownership = new ChatOwnership();
    ownership.claim('panel-1', 'task_1');
    ownership.claim('panel-2', 'task_2');

    ownership.release('panel-1');

    expect(ownership.owns('panel-1', 'task_1')).toBe(false);
    expect(ownership.owns('panel-2', 'task_2')).toBe(true);
  });

  it('stops adopting orphans once the fallback host is gone', () => {
    const ownership = new ChatOwnership();
    ownership.setFallback('sidebar');

    ownership.release('sidebar');

    expect(ownership.owns('sidebar', 'task_1')).toBe(false);
  });
});
