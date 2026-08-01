/**
 * Process abstraction.
 *
 * The engine talks to this interface, never to `child_process` directly, so
 * `CliClaudeEngine` is unit-testable by feeding it recorded CLI output — no
 * subprocess, no API cost, no flakiness.
 */

import { type IDisposable } from '@claude-studio/shared';

export interface ProcessSpec {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
  /**
   * Inherited variables to remove before spawning.
   *
   * Needed because `env` can only add: forcing the CLI onto subscription auth
   * means the API-key variables must be absent, and setting them to an empty
   * string is not the same thing.
   */
  readonly unsetEnv?: readonly string[];
}

export interface ProcessExit {
  readonly code: number | null;
  readonly signal: string | null;
}

export interface ProcessHandle extends IDisposable {
  readonly pid: number | undefined;
  onStdout(listener: (chunk: string) => void): IDisposable;
  onStderr(listener: (chunk: string) => void): IDisposable;
  /** Rejects if the process could not be spawned at all. */
  readonly exited: Promise<ProcessExit>;
  /** Writes to stdin. No-op once stdin is closed. */
  write(chunk: string): void;
  closeStdin(): void;
  /** Sends `signal` (default SIGTERM). */
  kill(signal?: NodeJS.Signals): void;
}

export interface IProcessRunner {
  spawn(spec: ProcessSpec): ProcessHandle;
}
