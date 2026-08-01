import { type PermissionRequest } from '@claude-studio/core';
import { type PermissionPromptPayload } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { PermissionQueue } from './permission-queue.js';

function editRequest(
  overrides: Partial<PermissionRequest> & { input?: Record<string, unknown> } = {},
): PermissionRequest {
  return {
    requestId: 'req_1',
    toolName: 'Edit',
    input: {
      file_path: '/repo/a.txt',
      old_string: 'alpha',
      new_string: 'beta',
    },
    ...overrides,
  };
}

function createQueue(options: { workspaceRoot?: string } = { workspaceRoot: '/repo' }): {
  queue: PermissionQueue;
  published: PermissionPromptPayload[];
  withdrawn: string[];
} {
  const published: PermissionPromptPayload[] = [];
  const withdrawn: string[] = [];
  const queue = new PermissionQueue({
    publish: (prompt) => published.push(prompt),
    withdraw: (id) => withdrawn.push(id),
    ...(options.workspaceRoot === undefined ? {} : { workspaceRoot: options.workspaceRoot }),
  });
  return { queue, published, withdrawn };
}

describe('PermissionQueue', () => {
  it('publishes the edit as a diff the user can read', async () => {
    const { queue, published } = createQueue();
    const asked = queue.ask(editRequest());

    expect(published).toHaveLength(1);
    expect(published[0]?.path).toBe('a.txt');
    expect(published[0]?.hunks[0]?.removed).toEqual(['alpha']);
    expect(published[0]?.hunks[0]?.added).toEqual(['beta']);

    queue.decide('req_1', 'accept');
    await asked;
  });

  it('resolves to allow when the user accepts', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest());

    queue.decide('req_1', 'accept');

    expect(await asked).toEqual({ behavior: 'allow' });
  });

  it('resolves to deny, worded as the user’s choice, when they reject', async () => {
    // V7: the model reads this message and reports the change as declined. It
    // should not read like an infrastructure failure to be worked around.
    const { queue } = createQueue();
    const asked = queue.ask(editRequest());

    queue.decide('req_1', 'reject');
    const decision = await asked;

    expect(decision.behavior).toBe('deny');
    expect(decision).toHaveProperty('message', expect.stringContaining('user'));
  });

  it('takes the prompt down once answered', async () => {
    const { queue, withdrawn } = createQueue();
    const asked = queue.ask(editRequest());

    queue.decide('req_1', 'accept');
    await asked;

    expect(withdrawn).toEqual(['req_1']);
  });

  it('ignores an answer to a request that is no longer pending', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest());

    queue.decide('req_stale', 'reject');
    queue.decide('req_1', 'accept');

    expect(await asked).toEqual({ behavior: 'allow' });
  });

  it('refuses a write outside the workspace without asking anyone', async () => {
    // Not a judgement to delegate to someone skimming a diff.
    const { queue, published } = createQueue();

    const decision = await queue.ask(
      editRequest({ input: { file_path: '/etc/passwd', old_string: 'a', new_string: 'b' } }),
    );

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('answers a superseded request rather than leaking it', async () => {
    // Requests arrive one at a time, so a second means the first is abandoned.
    const { queue } = createQueue();
    const first = queue.ask(editRequest({ requestId: 'req_1' }));
    const second = queue.ask(editRequest({ requestId: 'req_2' }));

    expect((await first).behavior).toBe('deny');

    queue.decide('req_2', 'accept');
    expect(await second).toEqual({ behavior: 'allow' });
  });

  it('still answers when the run is abandoned', async () => {
    // Silence here is what hangs the CLI until its idle timeout.
    const { queue } = createQueue();
    const asked = queue.ask(editRequest());

    queue.abandon('The run was cancelled.');

    expect((await asked).behavior).toBe('deny');
  });

  it('answers everything outstanding on dispose', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest());

    queue.dispose();

    expect((await asked).behavior).toBe('deny');
  });

  it('denies immediately once disposed, rather than showing a dead prompt', async () => {
    const { queue, published } = createQueue();
    queue.dispose();

    const decision = await queue.ask(editRequest());

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('marks a tool it cannot draw, instead of showing an empty panel', async () => {
    // The request still has to be answerable or the run stays blocked.
    const { queue, published } = createQueue();
    const asked = queue.ask(
      editRequest({ toolName: 'Bash', input: { file_path: '/repo/x', command: 'ls' } }),
    );

    expect(published[0]?.undisplayable).toBe(true);
    expect(published[0]?.toolName).toBe('Bash');

    queue.decide('req_1', 'reject');
    await asked;
  });

  it('flags a whole-file write, which has no before to compare against', async () => {
    const { queue, published } = createQueue();
    const asked = queue.ask(
      editRequest({
        toolName: 'Write',
        input: { file_path: '/repo/new.txt', content: 'hello\n' },
      }),
    );

    expect(published[0]?.wholeFile).toBe(true);

    queue.decide('req_1', 'accept');
    await asked;
  });

  it('refuses everything when there is no workspace open', async () => {
    // `isInsideWorkspace` treats an absent root as "nothing is inside it", so
    // a window with no folder must not become a window that writes anywhere.
    const { queue, published } = createQueue({});

    const decision = await queue.ask(editRequest());

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('reports whether a prompt is on screen', async () => {
    const { queue } = createQueue();
    expect(queue.isWaiting).toBe(false);

    const asked = queue.ask(editRequest());
    expect(queue.isWaiting).toBe(true);

    queue.decide('req_1', 'accept');
    await asked;
    expect(queue.isWaiting).toBe(false);
  });
});
