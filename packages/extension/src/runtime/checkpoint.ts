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
 * One file's contents as of the checkpoint.
 *
 * Line-level review needs the original text, not just the ability to restore
 * it: the content the user is assembling — the original with some of the run's
 * changes applied — has never existed on disk, so it has to be built.
 *
 * `undefined` covers both "the file did not exist then" (the run created it)
 * and "git could not tell us". The caller treats the first as an empty original
 * and must not treat either as a reason to fail the review.
 */
export async function readFromCheckpoint(
  runner: IProcessRunner,
  cwd: string,
  sha: string,
  path: string,
): Promise<string | undefined> {
  const handle = runner.spawn({ executable: 'git', args: ['show', `${sha}:${path}`], cwd });

  let stdout = '';
  const subscription = handle.onStdout((chunk) => {
    stdout += chunk;
  });

  try {
    const exit = await handle.exited;
    return exit.code === 0 ? stdout : undefined;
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
