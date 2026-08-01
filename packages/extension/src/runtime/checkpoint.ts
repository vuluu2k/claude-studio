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

/**
 * Puts rejected files back the way the checkpoint found them.
 *
 * `git checkout <sha> -- <paths>` touches only the listed paths. The empty-list
 * guard is not defensive noise: `git checkout <sha> --` with no pathspec
 * restores the entire tree, so a review where the user rejected nothing would
 * silently discard everything they accepted.
 *
 * Returns whether the restore succeeded. A caller must not report "reverted"
 * on the strength of having asked.
 */
export async function restoreFromCheckpoint(
  runner: IProcessRunner,
  cwd: string,
  sha: string,
  paths: readonly string[],
): Promise<boolean> {
  if (paths.length === 0) {
    return true;
  }

  const handle = runner.spawn({
    executable: 'git',
    args: ['checkout', sha, '--', ...paths],
    cwd,
  });

  try {
    const exit = await handle.exited;
    return exit.code === 0;
  } finally {
    handle.dispose();
  }
}
