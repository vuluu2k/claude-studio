import type {
  ClaudeEngine,
  EngineRun,
  EngineRunSummary,
  EngineStreamRequest,
  TaskExecutionContext,
} from '@claude-studio/core';
import {
  AsyncQueue,
  FakeClock,
  type EngineEvent,
  type HostToWebviewMessage,
  type TaskKind,
  createDeferred,
  nullLogger,
} from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import { EngineTaskExecutor } from './engine-task-executor.js';
import { RunBroadcaster } from './run-broadcaster.js';

class FakeRun implements EngineRun {
  readonly id = 'run_1';
  readonly queue = new AsyncQueue<EngineEvent>();
  readonly summary = createDeferred<EngineRunSummary>();
  cancelled = false;

  constructor(readonly mode: EngineStreamRequest['mode']) {}

  get events(): AsyncIterable<EngineEvent> {
    return this.queue;
  }

  get sessionId(): Promise<string> {
    return Promise.resolve('sess-1');
  }

  get completed(): Promise<EngineRunSummary> {
    return this.summary.promise;
  }

  cancel(): void {
    this.cancelled = true;
    this.queue.close();
    this.summary.resolve(summaryOf('cancelled'));
  }

  dispose(): void {
    this.queue.dispose();
  }
}

function summaryOf(outcome: EngineRunSummary['outcome']): EngineRunSummary {
  return {
    runId: 'run_1',
    outcome,
    sessionId: 'sess-1',
    text: '',
    durationMs: 1,
    totalCostUsd: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    },
  };
}

function createFakeEngine(): { engine: ClaudeEngine; runs: FakeRun[] } {
  const runs: FakeRun[] = [];
  const engine = {
    stream(request: EngineStreamRequest): EngineRun {
      const run = new FakeRun(request.mode);
      runs.push(run);
      return run;
    },
  } as unknown as ClaudeEngine;
  return { engine, runs };
}

function contextFor(
  kind: TaskKind,
  overrides: Partial<TaskExecutionContext> = {},
): {
  context: TaskExecutionContext;
  controller: AbortController;
  states: string[];
  attachRun: ReturnType<typeof vi.fn>;
} {
  const controller = new AbortController();
  const states: string[] = [];
  const attachRun = vi.fn();
  const context = {
    taskId: 'task_1',
    definition: { kind, title: 't', prompt: 'do the thing' },
    attempt: 1,
    signal: controller.signal,
    setState: (state: string) => states.push(state),
    attachRun,
    ...overrides,
  };
  return { context, controller, states, attachRun };
}

function createExecutor(engine: ClaudeEngine): {
  executor: EngineTaskExecutor;
  messages: HostToWebviewMessage[];
} {
  const broadcaster = new RunBroadcaster(new FakeClock());
  const messages: HostToWebviewMessage[] = [];
  broadcaster.onMessage((message) => messages.push(message));
  return {
    executor: new EngineTaskExecutor({ engine, broadcaster, logger: nullLogger }),
    messages,
  };
}

describe('EngineTaskExecutor', () => {
  it.each<[TaskKind, string]>([
    ['ask', 'plan'],
    ['explain', 'plan'],
    ['review', 'review'],
    // Milestone 4: the write-shaped kinds reach `edit`, which maps to the CLI's
    // `manual` permission mode — the CLI announces each change and its own
    // write is refused, so nothing lands unreviewed.
    ['edit', 'edit'],
    ['refactor', 'edit'],
    ['test', 'edit'],
    ['optimize', 'edit'],
  ])('runs %s in %s mode', async (kind, expectedMode) => {
    const { engine, runs } = createFakeEngine();
    const { executor } = createExecutor(engine);
    const { context } = contextFor(kind);

    const execution = executor.execute(context);
    const run = runs[0]!;
    run.queue.close();
    run.summary.resolve(summaryOf('success'));
    await execution;

    expect(run.mode).toBe(expectedMode);
  });

  it('never selects a mode that writes without review', () => {
    const { engine, runs } = createFakeEngine();
    const { executor } = createExecutor(engine);

    for (const kind of [
      'ask',
      'explain',
      'review',
      'edit',
      'refactor',
      'test',
      'optimize',
    ] as const) {
      const { context } = contextFor(kind);
      void executor.execute(context);
    }

    // `execute` maps to `acceptEdits`: writes land before anyone sees them.
    // It belongs to Composer, which takes a checkpoint first, and must never be
    // reachable from an ordinary queued task.
    expect(runs.map((run) => run.mode)).not.toContain('execute');
  });

  it('keeps asking a question read-only, whatever the write kinds do', () => {
    const { engine, runs } = createFakeEngine();
    const { executor } = createExecutor(engine);

    for (const kind of ['ask', 'explain'] as const) {
      void executor.execute(contextFor(kind).context);
    }

    expect(runs.map((run) => run.mode)).toEqual(['plan', 'plan']);
  });

  it('marks the task running, attaches the run, and forwards every event', async () => {
    const { engine, runs } = createFakeEngine();
    const { executor, messages } = createExecutor(engine);
    const { context, states, attachRun } = contextFor('ask');

    const execution = executor.execute(context);
    const run = runs[0]!;
    run.queue.push({ kind: 'text', text: 'hello' });
    run.queue.push({ kind: 'tool_use', toolUseId: 't1', name: 'Read', input: {} });
    run.queue.close();
    run.summary.resolve(summaryOf('success'));

    const outcome = await execution;

    expect(states).toEqual(['running']);
    expect(attachRun).toHaveBeenCalledWith('run_1');
    expect(
      messages.flatMap((message) =>
        message.type === 'host/engineEvent' ? [message.envelope.event.kind] : [],
      ),
    ).toEqual(['text', 'tool_use']);
    expect(outcome).toEqual({ outcome: 'success', sessionId: 'sess-1' });
  });

  it('cancels the engine run when the task signal aborts', async () => {
    const { engine, runs } = createFakeEngine();
    const { executor } = createExecutor(engine);
    const { context, controller } = contextFor('ask');

    const execution = executor.execute(context);
    controller.abort(new Error('user cancelled'));

    expect(await execution).toMatchObject({ outcome: 'cancelled' });
    expect(runs[0]?.cancelled).toBe(true);
  });

  it('propagates the engine error message to the task', async () => {
    const { engine, runs } = createFakeEngine();
    const { executor } = createExecutor(engine);
    const { context } = contextFor('ask');

    const execution = executor.execute(context);
    const run = runs[0]!;
    run.queue.close();
    run.summary.resolve({ ...summaryOf('error'), errorMessage: 'CLI exited with code 1' });

    expect(await execution).toEqual({
      outcome: 'error',
      sessionId: 'sess-1',
      errorMessage: 'CLI exited with code 1',
    });
  });
});
