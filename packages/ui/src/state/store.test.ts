import type { EngineEvent, HostToWebviewMessage, TaskSnapshot } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { initialState, reducer, summariseToolInput, type UiState } from './store.js';

function host(message: HostToWebviewMessage): { type: 'host'; message: HostToWebviewMessage } {
  return { type: 'host', message };
}

function engineEvent(event: EngineEvent, seq: number, taskId = 'task_1'): HostToWebviewMessage {
  return {
    type: 'host/engineEvent',
    taskId,
    envelope: { runId: 'run_1', seq, timestamp: 1000 + seq, event },
  };
}

function applyAll(messages: readonly HostToWebviewMessage[], from = initialState): UiState {
  return messages.reduce((state, message) => reducer(state, host(message)), from);
}

describe('reducer — streaming text', () => {
  it('coalesces consecutive text from the same task into one entry', () => {
    const state = applyAll([
      engineEvent({ kind: 'text', text: 'Hello ' }, 1),
      engineEvent({ kind: 'text', text: 'world' }, 2),
    ]);

    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.text).toBe('Hello world');
  });

  it('starts a new entry when the task changes', () => {
    const state = applyAll([
      engineEvent({ kind: 'text', text: 'a' }, 1, 'task_1'),
      engineEvent({ kind: 'text', text: 'b' }, 1, 'task_2'),
    ]);

    expect(state.entries.map((entry) => entry.text)).toEqual(['a', 'b']);
  });

  it('does not coalesce across a tool call', () => {
    const state = applyAll([
      engineEvent({ kind: 'text', text: 'reading' }, 1),
      engineEvent({ kind: 'tool_use', toolUseId: 't1', name: 'Read', input: {} }, 2),
      engineEvent({ kind: 'text', text: 'done' }, 3),
    ]);

    expect(state.entries.map((entry) => entry.kind)).toEqual(['text', 'tool_use', 'text']);
  });

  it('caps retained entries so a long session cannot grow the heap forever', () => {
    const messages = Array.from({ length: 2100 }, (_, index) =>
      engineEvent(
        { kind: 'tool_use', toolUseId: `t${String(index)}`, name: 'Read', input: {} },
        index,
      ),
    );

    const state = applyAll(messages);

    expect(state.entries).toHaveLength(2000);
    // The oldest were dropped, the newest kept.
    expect(state.entries.at(-1)?.id).toBe('task_1-2099');
  });
});

describe('reducer — engine events', () => {
  it('keeps successful tool results out of the chat, but surfaces failures', () => {
    const quiet = applyAll([
      engineEvent({ kind: 'tool_result', toolUseId: 't1', isError: false, content: 'ok' }, 1),
    ]);
    expect(quiet.entries).toHaveLength(0);

    const loud = applyAll([
      engineEvent(
        { kind: 'tool_result', toolUseId: 't1', isError: true, content: 'boom\ndetails' },
        1,
      ),
    ]);
    expect(loud.entries[0]).toMatchObject({ kind: 'tool_result', text: 'boom', isError: true });
  });

  it('drops hook, rate limit and unmodelled events from the chat view', () => {
    const state = applyAll([
      engineEvent({ kind: 'hook', hookName: 'h', hookEvent: 'e', phase: 'started' }, 1),
      engineEvent({ kind: 'rate_limit', status: 'allowed' }, 2),
      engineEvent({ kind: 'raw', type: 'future', payload: {} }, 3),
    ]);

    expect(state.entries).toHaveLength(0);
  });

  it('renders the result line as a cost and duration summary', () => {
    const state = applyAll([
      engineEvent(
        {
          kind: 'result',
          outcome: 'success',
          sessionId: 's',
          text: 'done',
          durationMs: 2400,
          numTurns: 1,
          totalCostUsd: 0.1234,
          usage: {
            inputTokens: 1,
            outputTokens: 2,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
          },
        },
        1,
      ),
    ]);

    expect(state.entries[0]?.text).toBe('success · 2.4s · $0.1234');
  });
});

describe('reducer — host state', () => {
  it('clears the pending request only for the matching acknowledgement', () => {
    const submitted = reducer(initialState, {
      type: 'promptSubmitted',
      requestId: 'req-1',
      prompt: 'hi',
      timestamp: 1,
    });
    expect(submitted.pendingRequestId).toBe('req-1');

    const other = reducer(
      submitted,
      host({ type: 'host/runStarted', requestId: 'req-2', taskId: 't' }),
    );
    expect(other.pendingRequestId).toBe('req-1');

    const matching = reducer(
      submitted,
      host({ type: 'host/runStarted', requestId: 'req-1', taskId: 't' }),
    );
    expect(matching).not.toHaveProperty('pendingRequestId');
  });

  it('raises a notice for a failed run but stays quiet on success', () => {
    const failed = applyAll([
      { type: 'host/runFinished', taskId: 't', outcome: 'error', errorMessage: 'CLI died' },
    ]);
    expect(failed.notice).toEqual({ severity: 'error', message: 'CLI died' });

    const succeeded = applyAll([{ type: 'host/runFinished', taskId: 't', outcome: 'success' }]);
    expect(succeeded.notice).toBeUndefined();
  });

  it('removes the notice key entirely on dismiss', () => {
    const withNotice = applyAll([{ type: 'host/notice', severity: 'info', message: 'hi' }]);

    expect(reducer(withNotice, { type: 'dismissNotice' })).not.toHaveProperty('notice');
  });

  it('replaces the task list wholesale on tasksChanged', () => {
    const tasks: TaskSnapshot[] = [
      {
        id: 't1',
        kind: 'ask',
        title: 'x',
        state: 'running',
        createdAt: 1,
        updatedAt: 2,
        attempt: 1,
      },
    ];

    expect(applyAll([{ type: 'host/tasksChanged', tasks }]).tasks).toEqual(tasks);
  });
});

describe('summariseToolInput', () => {
  it('prefers a recognisable argument for the label', () => {
    expect(summariseToolInput('Read', { file_path: '/a/b.ts' })).toBe('Read · /a/b.ts');
    expect(summariseToolInput('Bash', { command: 'pnpm test' })).toBe('Bash · pnpm test');
  });

  it('shows only the first line of a multi-line argument', () => {
    expect(summariseToolInput('Bash', { command: 'one\ntwo' })).toBe('Bash · one');
  });

  it('falls back to the tool name when nothing is recognisable', () => {
    expect(summariseToolInput('Task', { unknown: 1 })).toBe('Task');
    expect(summariseToolInput('Task', null)).toBe('Task');
  });
});

describe('token streaming', () => {
  it('coalesces deltas into one growing entry rather than one per token', () => {
    const state = applyAll([
      engineEvent({ kind: 'text_delta', text: 'Hel' }, 1),
      engineEvent({ kind: 'text_delta', text: 'lo' }, 2),
    ]);

    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.text).toBe('Hello');
  });

  it('does not duplicate text when a final text event follows its deltas', () => {
    const state = applyAll([
      engineEvent({ kind: 'text_delta', text: 'Hel' }, 1),
      engineEvent({ kind: 'text_delta', text: 'lo' }, 2),
      engineEvent({ kind: 'text', text: 'Hello' }, 3),
    ]);

    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.text).toBe('Hello');
  });

  it('still coalesces two unstreamed text events, as before', () => {
    const state = applyAll([
      engineEvent({ kind: 'text', text: 'Hello ' }, 1),
      engineEvent({ kind: 'text', text: 'world' }, 2),
    ]);

    expect(state.entries[0]?.text).toBe('Hello world');
  });

  it('starts a new entry when deltas arrive for a different task', () => {
    const state = applyAll([
      engineEvent({ kind: 'text_delta', text: 'a' }, 1, 'task_1'),
      engineEvent({ kind: 'text_delta', text: 'b' }, 2, 'task_2'),
    ]);

    expect(state.entries).toHaveLength(2);
  });
});

describe('review state', () => {
  const file = (path: string, decision: 'pending' | 'accepted' | 'rejected') => ({
    path,
    decision,
    hunks: [{ startLine: 0, removed: ['a'], added: ['b'] }],
  });

  it('starts with nothing awaiting review', () => {
    expect(initialState.review).toEqual([]);
  });

  it('takes the host list wholesale, so the host stays the source of truth', () => {
    const state = applyAll([{ type: 'host/reviewChanged', files: [file('src/a.ts', 'pending')] }]);

    expect(state.review).toHaveLength(1);
    expect(state.review[0]?.path).toBe('src/a.ts');
  });

  it('replaces rather than merges, so an accepted file disappears when the host drops it', () => {
    const state = applyAll([
      { type: 'host/reviewChanged', files: [file('src/a.ts', 'pending')] },
      { type: 'host/reviewChanged', files: [] },
    ]);

    expect(state.review).toEqual([]);
  });

  it('reflects a decision the host echoed back', () => {
    const state = applyAll([
      { type: 'host/reviewChanged', files: [file('src/a.ts', 'pending')] },
      { type: 'host/reviewChanged', files: [file('src/a.ts', 'accepted')] },
    ]);

    expect(state.review[0]?.decision).toBe('accepted');
  });

  it('leaves chat entries alone when a review arrives', () => {
    const state = applyAll([
      engineEvent({ kind: 'text', text: 'hello' }, 1),
      { type: 'host/reviewChanged', files: [file('src/a.ts', 'pending')] },
    ]);

    expect(state.entries).toHaveLength(1);
  });
});

describe('progressive disclosure state', () => {
  it('records the user choice, not just the active view', () => {
    const state = reducer(initialState, { type: 'selectView', view: 'settings' });

    expect(state.activeView).toBe('settings');
    expect(state.userSelectedView).toBe('settings');
  });

  it('leaves the choice unset until the user makes one', () => {
    expect(initialState.userSelectedView).toBeUndefined();
  });

  it('does not treat a host-driven view change as a user choice', () => {
    const state = applyAll([{ type: 'host/viewChanged', view: 'tasks' }]);

    expect(state.activeView).toBe('tasks');
    expect(state.userSelectedView).toBeUndefined();
  });
});

describe('thinking', () => {
  it('coalesces consecutive reasoning into one block', () => {
    const state = applyAll([
      engineEvent({ kind: 'thinking', text: 'First I ' }, 1),
      engineEvent({ kind: 'thinking', text: 'consider the types.' }, 2),
    ]);

    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.text).toBe('First I consider the types.');
  });

  it('keeps reasoning separate from the answer that follows it', () => {
    const state = applyAll([
      engineEvent({ kind: 'thinking', text: 'reasoning' }, 1),
      engineEvent({ kind: 'text', text: 'answer' }, 2),
    ]);

    expect(state.entries.map((entry) => entry.kind)).toEqual(['thinking', 'text']);
  });

  it('starts a new block for a different task', () => {
    const state = applyAll([
      engineEvent({ kind: 'thinking', text: 'a' }, 1, 'task_1'),
      engineEvent({ kind: 'thinking', text: 'b' }, 2, 'task_2'),
    ]);

    expect(state.entries).toHaveLength(2);
  });
});

describe('composer data from the host', () => {
  it('starts with nothing offered', () => {
    expect(initialState.fileResults).toEqual([]);
    expect(initialState.engine.models).toEqual([]);
  });

  it('takes file results wholesale, so a stale query cannot linger', () => {
    const state = applyAll([
      { type: 'host/fileResults', files: ['src/a.ts', 'src/b.ts'] },
      { type: 'host/fileResults', files: ['src/c.ts'] },
    ]);

    expect(state.fileResults).toEqual(['src/c.ts']);
  });

  it('records the engine settings the composer needs', () => {
    const state = applyAll([
      {
        type: 'host/engineSettings',
        model: 'sonnet',
        models: ['opus', 'sonnet'],
        permissionMode: 'manual',
        permissionModes: ['plan', 'manual'],
        commands: [{ name: 'review', description: 'Critique the code', source: 'studio' }],
      },
    ]);

    expect(state.engine.model).toBe('sonnet');
    expect(state.engine.permissionModes).toHaveLength(2);
    expect(state.engine.commands[0]?.name).toBe('review');
  });
});

describe('rewinding to an earlier turn', () => {
  const withThree = () =>
    applyAll([
      engineEvent({ kind: 'text', text: 'answer one' }, 1),
      engineEvent({ kind: 'text', text: 'answer two' }, 2, 'task_2'),
    ]);

  it('discards everything after the turn being rewound to', () => {
    const start = withThree();
    const first = start.entries[0]!;

    const state = reducer(start, {
      type: 'rewindTo',
      entryId: first.id,
      prompt: 'asked differently',
      timestamp: 99,
    });

    expect(state.entries).toHaveLength(1);
  });

  it('replaces the turn text, so the transcript matches what was asked', () => {
    const start = withThree();
    const first = start.entries[0]!;

    const state = reducer(start, {
      type: 'rewindTo',
      entryId: first.id,
      prompt: 'asked differently',
      timestamp: 99,
    });

    expect(state.entries[0]?.text).toBe('asked differently');
  });

  it('ignores a rewind to an entry that is gone', () => {
    const start = withThree();

    const state = reducer(start, {
      type: 'rewindTo',
      entryId: 'never-existed',
      prompt: 'x',
      timestamp: 99,
    });

    expect(state.entries).toHaveLength(start.entries.length);
  });
});
