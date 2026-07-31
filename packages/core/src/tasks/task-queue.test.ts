import {
  FakeClock,
  createDeferred,
  createFakeIdGenerator,
  type TaskSnapshot,
} from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  TaskQueue,
  type ITaskExecutor,
  type TaskDefinition,
  type TaskExecutionContext,
  type TaskExecutionOutcome,
} from './task-queue.js';

function definition(overrides: Partial<TaskDefinition> = {}): TaskDefinition {
  return { kind: 'ask', title: 'Explain the repo', prompt: 'explain', ...overrides };
}

function createQueue(
  executor: ITaskExecutor,
  concurrency = 1,
): { queue: TaskQueue; clock: FakeClock } {
  const clock = new FakeClock(1000);
  const queue = new TaskQueue({
    executor,
    clock,
    ids: createFakeIdGenerator(),
    concurrency,
  });
  return { queue, clock };
}

/** Executor that resolves immediately with the given outcome. */
function immediate(outcome: TaskExecutionOutcome = { outcome: 'success' }): ITaskExecutor {
  return { execute: () => Promise.resolve(outcome) };
}

describe('TaskQueue', () => {
  it('runs an enqueued task through to completed', async () => {
    const { queue } = createQueue(immediate({ outcome: 'success', sessionId: 'sess-1' }));
    const states: string[] = [];
    queue.onDidChange((tasks) => {
      const state = tasks[0]?.state;
      if (state !== undefined && states.at(-1) !== state) {
        states.push(state);
      }
    });

    const id = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('completed');
    });

    expect(states).toEqual(['queued', 'planning', 'completed']);
    expect(queue.get(id)).toMatchObject({ outcome: 'success', sessionId: 'sess-1', attempt: 1 });
  });

  it('lets the executor drive the lifecycle and attach its run', async () => {
    const seen: string[] = [];
    const executor: ITaskExecutor = {
      execute: (context: TaskExecutionContext) => {
        context.setState('waiting');
        context.setState('running');
        context.attachRun('run_1', 'sess-9');
        context.setState('reviewing');
        seen.push(context.taskId);
        return Promise.resolve({ outcome: 'success' as const });
      },
    };
    const { queue } = createQueue(executor);

    const id = queue.enqueue(definition({ kind: 'edit' }));
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('completed');
    });

    expect(seen).toEqual([id]);
    expect(queue.get(id)).toMatchObject({ runId: 'run_1', sessionId: 'sess-9' });
  });

  it('rejects an illegal transition from the executor', async () => {
    const executor: ITaskExecutor = {
      execute: (context) => {
        // planning → reviewing is not a legal edge.
        context.setState('reviewing');
        return Promise.resolve({ outcome: 'success' as const });
      },
    };
    const { queue } = createQueue(executor);

    const id = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('failed');
    });
    expect(queue.get(id)?.errorMessage).toMatch(/cannot move from 'planning' to 'reviewing'/);
  });

  it('marks a task failed when its executor throws', async () => {
    const { queue } = createQueue({
      execute: () => Promise.reject(new Error('engine died')),
    });

    const id = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('failed');
    });
    expect(queue.get(id)?.errorMessage).toBe('engine died');
  });

  it('honours the concurrency limit', async () => {
    const gate = createDeferred<TaskExecutionOutcome>();
    let concurrent = 0;
    let peak = 0;
    const { queue } = createQueue(
      {
        execute: async () => {
          concurrent += 1;
          peak = Math.max(peak, concurrent);
          const outcome = await gate.promise;
          concurrent -= 1;
          return outcome;
        },
      },
      1,
    );

    const first = queue.enqueue(definition());
    const second = queue.enqueue(definition());

    await vi.waitFor(() => {
      expect(queue.get(first)?.state).toBe('planning');
    });
    expect(queue.get(second)?.state).toBe('queued');

    gate.resolve({ outcome: 'success' });
    await vi.waitFor(() => {
      expect(queue.get(second)?.state).toBe('completed');
    });
    expect(peak).toBe(1);
  });

  it('cancels a queued task without ever starting it', async () => {
    const execute = vi.fn(() => Promise.resolve({ outcome: 'success' as const }));
    const gate = createDeferred<TaskExecutionOutcome>();
    const { queue } = createQueue({
      execute: (context) => (context.attempt === 1 ? gate.promise : execute()),
    });

    const blocking = queue.enqueue(definition());
    const queued = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(blocking)?.state).toBe('planning');
    });

    queue.cancel(queued);

    expect(queue.get(queued)?.state).toBe('cancelled');
    expect(execute).not.toHaveBeenCalled();
    gate.resolve({ outcome: 'success' });
  });

  it('aborts a running task through the execution signal', async () => {
    const started = createDeferred<null>();
    const { queue } = createQueue({
      execute: (context) =>
        new Promise<TaskExecutionOutcome>((resolve) => {
          started.resolve(null);
          context.signal.addEventListener('abort', () => {
            resolve({ outcome: 'cancelled' });
          });
        }),
    });

    const id = queue.enqueue(definition());
    await started.promise;
    queue.cancel(id);

    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('cancelled');
    });
  });

  it('retry re-queues a failed task as a fresh attempt and clears the old error', async () => {
    let attempts = 0;
    const { queue } = createQueue({
      execute: () => {
        attempts += 1;
        return Promise.resolve(
          attempts === 1
            ? { outcome: 'error' as const, errorMessage: 'first attempt failed' }
            : { outcome: 'success' as const },
        );
      },
    });

    const id = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('failed');
    });
    expect(queue.get(id)?.errorMessage).toBe('first attempt failed');

    queue.retry(id);
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('completed');
    });

    expect(queue.get(id)?.attempt).toBe(2);
    // The failure fields are removed outright, not overwritten with undefined.
    expect(queue.get(id)).not.toHaveProperty('errorMessage');
  });

  it('refuses to retry a completed task', async () => {
    const { queue } = createQueue(immediate());
    const id = queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.get(id)?.state).toBe('completed');
    });

    expect(() => {
      queue.retry(id);
    }).toThrow(/cannot move from 'completed' to 'queued'/);
  });

  it('lists snapshots newest first', async () => {
    const { queue, clock } = createQueue(immediate());
    const first = queue.enqueue(definition({ title: 'first' }));
    clock.advance(10);
    const second = queue.enqueue(definition({ title: 'second' }));

    await vi.waitFor(() => {
      expect(queue.snapshots.every((task: TaskSnapshot) => task.state === 'completed')).toBe(true);
    });

    expect(queue.snapshots.map((task) => task.id)).toEqual([second, first]);
  });

  it('aborts everything on dispose', async () => {
    const aborted = createDeferred<null>();
    const { queue } = createQueue({
      execute: (context) =>
        new Promise<TaskExecutionOutcome>((resolve) => {
          context.signal.addEventListener('abort', () => {
            aborted.resolve(null);
            resolve({ outcome: 'cancelled' });
          });
        }),
    });
    queue.enqueue(definition());
    await vi.waitFor(() => {
      expect(queue.snapshots[0]?.state).toBe('planning');
    });

    queue.dispose();

    await expect(aborted.promise).resolves.toBeNull();
  });
});
