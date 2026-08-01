import { type IProcessRunner } from '@claude-studio/core';

/**
 * A restore point, taken before a run that may write without review.
 *
 * `git stash create` builds a commit object and prints its sha **without**
 * touching the working tree and without pushing onto the stash stack. That
 * distinction is the whole design: `git stash push` would yank the user's
 * changes out from under them, and a safety net you can feel is not a safety
 * net.
 *
 * Returns `undefined` when there is nothing to restore — a clean tree, or not a
 * repository at all. The caller turns that into a refusal to enable the mode,
 * never into a crash.
 */
export async function createCheckpoint(
  runner: IProcessRunner,
  cwd: string,
): Promise<string | undefined> {
  const handle = runner.spawn({ executable: 'git', args: ['stash', 'create'], cwd });

  let stdout = '';
  const subscription = handle.onStdout((chunk) => {
    stdout += chunk;
  });

  try {
    const exit = await handle.exited;
    const sha = stdout.trim();
    // A clean tree exits 0 and prints nothing. Both that and a non-zero exit
    // mean the same thing to the caller: no net, so no jump.
    return exit.code === 0 && sha !== '' ? sha : undefined;
  } finally {
    subscription.dispose();
    handle.dispose();
  }
}
