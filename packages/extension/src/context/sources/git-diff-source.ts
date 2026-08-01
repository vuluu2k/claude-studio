import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';
import { type IProcessRunner } from '@claude-studio/core';
import { onAbort } from '@claude-studio/shared';

/** Same ceiling the active-file source uses, for the same reason. */
const MAX_DIFF_CHARS = 20_000;

const FULL_DIFF_SCORE = 0.9;
const TRUNCATED_DIFF_SCORE = 0.5;

/**
 * Uncommitted changes, via the process runner the engine already owns.
 *
 * No git library and no VS Code git extension API: `IProcessRunner` is already
 * abstracted and already faked in tests, and this is one command.
 *
 * `--unified=3` rather than `--stat`, because the model needs the hunks, not a
 * count of changed lines.
 */
const GIT_DIFF_ARGS = ['diff', '--no-color', '--unified=3'] as const;

export class GitDiffSource implements IContextSource {
  readonly kind = 'git-diff' as const;

  constructor(
    private readonly processRunner: IProcessRunner,
    private readonly cwd: string,
  ) {}

  async collect(signal: AbortSignal): Promise<ContextItem[]> {
    const handle = this.processRunner.spawn({
      executable: 'git',
      args: [...GIT_DIFF_ARGS],
      cwd: this.cwd,
    });

    let stdout = '';
    const subscriptions = [
      handle.onStdout((chunk) => {
        stdout += chunk;
      }),
      // The engine gives every source a deadline. Honour it by killing the
      // child — an abandoned `git diff` on a huge repo would otherwise keep
      // running long after the prompt it was for has gone out.
      onAbort(signal, () => {
        handle.kill();
      }),
    ];

    try {
      const exit = await handle.exited;
      // A non-zero exit is not an error here. Outside a repository, or with a
      // damaged index, context collection must still not fail the prompt.
      if (exit.code !== 0 || stdout.trim() === '') {
        return [];
      }
    } finally {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      handle.dispose();
    }

    if (signal.aborted) {
      return [];
    }

    const truncated = stdout.length > MAX_DIFF_CHARS;
    const content = truncated
      ? `${stdout.slice(0, MAX_DIFF_CHARS)}\n… (truncated, ${String(stdout.length)} characters total)`
      : stdout;

    return [
      createContextItem({
        id: 'git-diff',
        kind: 'git-diff',
        label: 'Uncommitted changes',
        content,
        baseScore: truncated ? TRUNCATED_DIFF_SCORE : FULL_DIFF_SCORE,
      }),
    ];
  }
}
