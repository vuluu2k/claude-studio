/**
 * What to say the agent is doing, right now.
 *
 * A run can go quiet for many seconds — reading a large file, waiting on the
 * model, running a command. With nothing on screen the only honest reading is
 * "it has hung". Naming the current step is what turns waiting into watching.
 *
 * Derived from the transcript rather than tracked separately, so it cannot
 * disagree with what the user can see.
 */

import type { TimelineEntry } from './store.js';

export interface Activity {
  readonly label: string;
  /** The file or command the step concerns, when there is one. */
  readonly detail?: string;
}

/** Verbs the user recognises, keyed by the CLI's tool names. */
const TOOL_VERBS: Readonly<Record<string, string>> = {
  Read: 'Reading',
  Edit: 'Editing',
  Write: 'Writing',
  Bash: 'Running',
  Glob: 'Searching',
  Grep: 'Searching',
  WebFetch: 'Fetching',
  WebSearch: 'Searching the web',
  Task: 'Delegating',
};

export function currentActivity(entries: readonly TimelineEntry[]): Activity {
  const last = entries.at(-1);

  if (last === undefined) {
    return { label: 'Starting' };
  }

  if (last.kind === 'tool_use') {
    const verb = TOOL_VERBS[last.toolName ?? ''] ?? 'Working';
    // The badge text is "Tool · target"; the target is the useful half.
    const target = last.text.includes(' · ') ? last.text.split(' · ').slice(1).join(' · ') : '';
    return target === '' ? { label: verb } : { label: verb, detail: target };
  }

  if (last.kind === 'thinking') {
    return { label: 'Thinking' };
  }

  if (last.kind === 'text') {
    // Text arriving means the answer is being written, unless it is the user's
    // own prompt still sitting there with nothing after it.
    return last.taskId === '' ? { label: 'Starting' } : { label: 'Writing' };
  }

  return { label: 'Working' };
}

/** Whole seconds, for a counter that ticks rather than flickers. */
export function elapsedLabel(startedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (seconds < 60) {
    return `${String(seconds)}s`;
  }
  return `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
}
