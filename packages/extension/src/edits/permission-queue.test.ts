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
    const asked = queue.ask(editRequest(), 'run_1');

    expect(published).toHaveLength(1);
    expect(published[0]?.path).toBe('a.txt');
    expect(published[0]?.hunks[0]?.removed).toEqual(['alpha']);
    expect(published[0]?.hunks[0]?.added).toEqual(['beta']);

    queue.decide('req_1', 'accept');
    await asked;
  });

  it('resolves to allow when the user accepts', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.decide('req_1', 'accept');

    expect(await asked).toEqual({ behavior: 'allow' });
  });

  it('resolves to deny, worded as the user’s choice, when they reject', async () => {
    // V7: the model reads this message and reports the change as declined. It
    // should not read like an infrastructure failure to be worked around.
    const { queue } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.decide('req_1', 'reject');
    const decision = await asked;

    expect(decision.behavior).toBe('deny');
    expect(decision).toHaveProperty('message', expect.stringContaining('user'));
  });

  it('takes the prompt down once answered', async () => {
    const { queue, withdrawn } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.decide('req_1', 'accept');
    await asked;

    expect(withdrawn).toEqual(['req_1']);
  });

  it('ignores an answer to a request that is no longer pending', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.decide('req_stale', 'reject');
    queue.decide('req_1', 'accept');

    expect(await asked).toEqual({ behavior: 'allow' });
  });

  it('refuses a write outside the workspace without asking anyone', async () => {
    // Not a judgement to delegate to someone skimming a diff.
    const { queue, published } = createQueue();

    const decision = await queue.ask(
      editRequest({ input: { file_path: '/etc/passwd', old_string: 'a', new_string: 'b' } }),
      'run_1',
    );

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('answers a superseded request rather than leaking it', async () => {
    // Requests arrive one at a time, so a second means the first is abandoned.
    const { queue } = createQueue();
    const first = queue.ask(editRequest({ requestId: 'req_1' }), 'run_1');
    const second = queue.ask(editRequest({ requestId: 'req_2' }), 'run_1');

    expect((await first).behavior).toBe('deny');

    queue.decide('req_2', 'accept');
    expect(await second).toEqual({ behavior: 'allow' });
  });

  it('still answers when the run is abandoned', async () => {
    // Silence here is what hangs the CLI until its idle timeout.
    const { queue } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.abandon('The run was cancelled.');

    expect((await asked).behavior).toBe('deny');
  });

  it('answers everything outstanding on dispose', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(editRequest(), 'run_1');

    queue.dispose();

    expect((await asked).behavior).toBe('deny');
  });

  it('denies immediately once disposed, rather than showing a dead prompt', async () => {
    const { queue, published } = createQueue();
    queue.dispose();

    const decision = await queue.ask(editRequest(), 'run_1');

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('marks a tool it cannot draw, instead of showing an empty panel', async () => {
    // The request still has to be answerable or the run stays blocked.
    const { queue, published } = createQueue();
    const asked = queue.ask(
      editRequest({ toolName: 'Bash', input: { file_path: '/repo/x', command: 'ls' } }),
      'run_1',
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
      'run_1',
    );

    expect(published[0]?.wholeFile).toBe(true);

    queue.decide('req_1', 'accept');
    await asked;
  });

  it('refuses everything when there is no workspace open', async () => {
    // `isInsideWorkspace` treats an absent root as "nothing is inside it", so
    // a window with no folder must not become a window that writes anywhere.
    const { queue, published } = createQueue({});

    const decision = await queue.ask(editRequest(), 'run_1');

    expect(decision.behavior).toBe('deny');
    expect(published).toHaveLength(0);
  });

  it('reports whether a prompt is on screen', async () => {
    const { queue } = createQueue();
    expect(queue.isWaiting).toBe(false);

    const asked = queue.ask(editRequest(), 'run_1');
    expect(queue.isWaiting).toBe(true);

    queue.decide('req_1', 'accept');
    await asked;
    expect(queue.isWaiting).toBe(false);
  });
});

/**
 * Partial acceptance is the one path where the host changes what the CLI
 * writes, so these assert the exact `updatedInput` rather than that something
 * plausible came back. Probe V7 established the host's version is what lands.
 */
describe('PermissionQueue partial acceptance', () => {
  const multiline = () =>
    editRequest({
      input: {
        file_path: '/repo/a.txt',
        old_string: 'one\ntwo',
        new_string: 'one\ntwo\nthree\nfour',
      },
    });

  it('takes the write as offered when nothing was struck out', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(multiline(), 'run_1');

    queue.decide('req_1', 'accept');

    // No updatedInput at all: an unchanged write must not be rewritten, or the
    // model's account and the file diverge for no reason.
    await expect(asked).resolves.toEqual({ behavior: 'allow' });
  });

  it('writes only the lines that survived', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(multiline(), 'run_1');

    // The hunk adds "three" and "four"; strike the second of them.
    queue.decide('req_1', 'accept', ['0:added:1']);

    await expect(asked).resolves.toEqual({
      behavior: 'allow',
      updatedInput: {
        file_path: '/repo/a.txt',
        old_string: 'one\ntwo',
        new_string: 'one\ntwo\nthree',
      },
    });
  });

  it('rewrites content rather than new_string for a whole-file write', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(
      {
        requestId: 'req_1',
        toolName: 'Write',
        input: { file_path: '/repo/a.txt', content: 'keep\ndrop' },
      },
      'run_1',
    );

    queue.decide('req_1', 'accept', ['0:added:1']);

    await expect(asked).resolves.toEqual({
      behavior: 'allow',
      updatedInput: { file_path: '/repo/a.txt', content: 'keep' },
    });
  });

  /**
   * Striking every line leaves the file as it was. Allowing that would report
   * success to the model for a write that did nothing, so it is a rejection —
   * which the model is told about and can respond to.
   */
  it('treats striking everything as a rejection', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(multiline(), 'run_1');

    queue.decide('req_1', 'accept', ['0:added:0', '0:added:1']);

    await expect(asked).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('rejects rather than guesses when the tool cannot be rebuilt', async () => {
    const { queue } = createQueue();
    const asked = queue.ask(
      {
        requestId: 'req_1',
        toolName: 'NotebookEdit',
        input: { file_path: '/repo/a.ipynb' },
      },
      'run_1',
    );

    queue.decide('req_1', 'accept', ['0:added:0']);

    await expect(asked).resolves.toMatchObject({ behavior: 'deny' });
  });
});

/**
 * Two chats can now be blocked at the same time. The single-slot design that
 * preceded this answered one conversation's question by denying the other's,
 * which the user would have seen as a write silently declining itself.
 */
describe('PermissionQueue with concurrent runs', () => {
  it('keeps one run pending while another is asked', async () => {
    const { queue, published } = createQueue();

    const first = queue.ask(editRequest({ requestId: 'req_a' }), 'run_a');
    const second = queue.ask(editRequest({ requestId: 'req_b' }), 'run_b');

    // Neither has been settled by the other's arrival.
    expect(published).toHaveLength(2);

    queue.decide('req_a', 'accept');
    await expect(first).resolves.toEqual({ behavior: 'allow' });

    queue.decide('req_b', 'reject');
    await expect(second).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('answers the run the request belongs to, not whichever came last', async () => {
    const { queue } = createQueue();

    const first = queue.ask(editRequest({ requestId: 'req_a' }), 'run_a');
    const second = queue.ask(editRequest({ requestId: 'req_b' }), 'run_b');

    // Out of order on purpose: the answer names its own question.
    queue.decide('req_b', 'accept');
    await expect(second).resolves.toEqual({ behavior: 'allow' });

    queue.decide('req_a', 'reject');
    await expect(first).resolves.toMatchObject({ behavior: 'deny' });
  });

  it('still supersedes within one run', async () => {
    const { queue } = createQueue();

    const first = queue.ask(editRequest({ requestId: 'req_1' }), 'run_a');
    const second = queue.ask(editRequest({ requestId: 'req_2' }), 'run_a');

    // V7: a run asks one at a time, so a second means the first is abandoned.
    await expect(first).resolves.toMatchObject({ behavior: 'deny' });

    queue.decide('req_2', 'accept');
    await expect(second).resolves.toEqual({ behavior: 'allow' });
  });

  it('ends one conversation without touching the other', async () => {
    const { queue } = createQueue();

    const first = queue.ask(editRequest({ requestId: 'req_a' }), 'run_a');
    const second = queue.ask(editRequest({ requestId: 'req_b' }), 'run_b');

    queue.abandon('That run was cancelled.', 'run_a');

    await expect(first).resolves.toMatchObject({ behavior: 'deny' });

    queue.decide('req_b', 'accept');
    await expect(second).resolves.toEqual({ behavior: 'allow' });
  });

  it('ends every conversation on dispose', async () => {
    const { queue } = createQueue();

    const first = queue.ask(editRequest({ requestId: 'req_a' }), 'run_a');
    const second = queue.ask(editRequest({ requestId: 'req_b' }), 'run_b');

    queue.dispose();

    await expect(first).resolves.toMatchObject({ behavior: 'deny' });
    await expect(second).resolves.toMatchObject({ behavior: 'deny' });
  });
});
