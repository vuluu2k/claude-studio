/**
 * One command, with a lifecycle the UI can render.
 *
 * Wraps `IProcessRunner` rather than VS Code's terminal API: output has to be
 * readable by the extension (to show state, to feed a failure back to the
 * model), and a VS Code terminal is a display surface, not a data source.
 *
 * Cancellation is honest — the child is signalled, not merely forgotten.
 */

import { type IProcessRunner } from '@claude-studio/core';
import { type Clock, type IDisposable } from '@claude-studio/shared';

export type CommandState = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled';

/** Enough to diagnose a failure; not so much that a chatty command eats the heap. */
const DEFAULT_MAX_OUTPUT_CHARS = 200_000;

export interface TerminalCommandOptions {
  readonly runner: IProcessRunner;
  readonly clock: Clock;
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly maxOutputChars?: number;
}

export class TerminalCommand implements IDisposable {
  readonly #options: TerminalCommandOptions;
  #state: CommandState = 'idle';
  #output = '';
  #exitCode: number | undefined;
  #startedAt = 0;
  #elapsedMs = 0;
  #cancelled = false;
  #kill: (() => void) | undefined;

  constructor(options: TerminalCommandOptions) {
    this.#options = options;
  }

  get state(): CommandState {
    return this.#state;
  }
  get output(): string {
    return this.#output;
  }
  get exitCode(): number | undefined {
    return this.#exitCode;
  }
  get elapsedMs(): number {
    return this.#elapsedMs;
  }

  async start(): Promise<CommandState> {
    this.#state = 'running';
    this.#startedAt = this.#options.clock.monotonicNow();

    const handle = this.#options.runner.spawn({
      executable: this.#options.executable,
      args: [...this.#options.args],
      cwd: this.#options.cwd,
    });
    this.#kill = () => {
      handle.kill();
    };

    const append = (chunk: string): void => {
      const limit = this.#options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;
      this.#output = (this.#output + chunk).slice(-limit);
    };
    const subscriptions = [handle.onStdout(append), handle.onStderr(append)];

    try {
      const exit = await handle.exited;
      this.#exitCode = exit.code ?? undefined;
      this.#elapsedMs = this.#options.clock.monotonicNow() - this.#startedAt;
      // A cancelled process also exits non-zero; the user's intent outranks the
      // exit code when deciding what to call it.
      this.#state = this.#cancelled ? 'cancelled' : exit.code === 0 ? 'completed' : 'failed';
      return this.#state;
    } finally {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      handle.dispose();
      this.#kill = undefined;
    }
  }

  cancel(): void {
    this.#cancelled = true;
    this.#kill?.();
  }

  dispose(): void {
    this.cancel();
  }
}
