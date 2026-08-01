/**
 * Repository queries over the process runner the engine already owns.
 *
 * No git library. `IProcessRunner` is abstracted and faked already, and every
 * question here is one command.
 *
 * Nothing in this module commits. `commit()` exists but takes an
 * `confirmed` flag it refuses to proceed without — the project rule is that a
 * commit requires explicit user confirmation, with no exceptions, and a
 * function that could be called without one would make that rule a comment.
 */

import { type IProcessRunner } from '@claude-studio/core';

import { parsePorcelain, type ChangedFile } from './status.js';

async function run(
  runner: IProcessRunner,
  cwd: string,
  args: readonly string[],
): Promise<{ stdout: string; ok: boolean }> {
  const handle = runner.spawn({ executable: 'git', args: [...args], cwd });
  let stdout = '';
  const subscription = handle.onStdout((chunk) => {
    stdout += chunk;
  });
  try {
    const exit = await handle.exited;
    return { stdout, ok: exit.code === 0 };
  } finally {
    subscription.dispose();
    handle.dispose();
  }
}

/** `undefined` outside a repository, or on a detached HEAD with no name. */
export async function currentBranch(
  runner: IProcessRunner,
  cwd: string,
): Promise<string | undefined> {
  const { stdout, ok } = await run(runner, cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = stdout.trim();
  return ok && branch !== '' ? branch : undefined;
}

export async function changedFiles(
  runner: IProcessRunner,
  cwd: string,
): Promise<readonly ChangedFile[]> {
  const { stdout, ok } = await run(runner, cwd, ['status', '--porcelain=v1']);
  return ok ? parsePorcelain(stdout) : [];
}

/** The staged diff, which is what a commit message should be written from. */
export async function stagedDiff(runner: IProcessRunner, cwd: string): Promise<string> {
  const { stdout, ok } = await run(runner, cwd, ['diff', '--cached', '--no-color']);
  return ok ? stdout : '';
}

export interface CommitRequest {
  readonly message: string;
  /**
   * Proof that a human said yes.
   *
   * Not a formality. "Commit requires explicit user confirmation. No
   * exceptions." is a project rule, and a commit function that could be invoked
   * without this flag would reduce that rule to a comment.
   */
  readonly confirmedByUser: true;
}

export async function commit(
  runner: IProcessRunner,
  cwd: string,
  request: CommitRequest,
): Promise<boolean> {
  if (request.message.trim() === '') {
    return false;
  }
  const { ok } = await run(runner, cwd, ['commit', '-m', request.message]);
  return ok;
}
