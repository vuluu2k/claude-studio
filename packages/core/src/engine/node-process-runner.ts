/** `IProcessRunner` backed by Node's `child_process`. Used at runtime; never in unit tests. */

import { spawn } from 'node:child_process';

import {
  DisposableStore,
  Emitter,
  StudioError,
  createDeferred,
  type IDisposable,
} from '@claude-studio/shared';

import {
  type IProcessRunner,
  type ProcessExit,
  type ProcessHandle,
  type ProcessSpec,
} from './process-runner.js';

export class NodeProcessRunner implements IProcessRunner {
  spawn(spec: ProcessSpec): ProcessHandle {
    return new NodeProcessHandle(spec);
  }
}

class NodeProcessHandle implements ProcessHandle {
  readonly #store = new DisposableStore();
  readonly #stdout = new Emitter<string>();
  readonly #stderr = new Emitter<string>();
  readonly #exit = createDeferred<ProcessExit>();
  readonly #child: ReturnType<typeof spawn>;
  #stdinOpen = true;
  #settled = false;

  constructor(spec: ProcessSpec) {
    this.#store.add(this.#stdout);
    this.#store.add(this.#stderr);

    this.#child = spawn(spec.executable, [...spec.args], {
      cwd: spec.cwd,
      // Inherit the user's environment: the CLI reads auth and config from it.
      env: spec.env === undefined ? process.env : { ...process.env, ...spec.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // No shell: arguments are passed as an argv array, so prompts containing
      // shell metacharacters can never be interpreted as commands.
      shell: false,
    });

    this.#child.stdout?.setEncoding('utf8');
    this.#child.stderr?.setEncoding('utf8');
    this.#child.stdout?.on('data', (chunk: string) => {
      this.#stdout.fire(chunk);
    });
    this.#child.stderr?.on('data', (chunk: string) => {
      this.#stderr.fire(chunk);
    });

    // A broken pipe after the child exits is expected, not an error worth crashing on.
    this.#child.stdin?.on('error', () => undefined);

    this.#child.on('error', (error: Error) => {
      if (this.#settled) {
        return;
      }
      this.#settled = true;
      const isNotFound = 'code' in error && error.code === 'ENOENT';
      this.#exit.reject(
        new StudioError(
          isNotFound ? 'engine.not_found' : 'engine.spawn_failed',
          isNotFound
            ? `Claude Code CLI not found at '${spec.executable}'. Install it or set claudeStudio.engine.executable.`
            : `Failed to spawn '${spec.executable}': ${error.message}`,
          { cause: error, details: { executable: spec.executable } },
        ),
      );
    });

    this.#child.on('close', (code, signal) => {
      if (this.#settled) {
        return;
      }
      this.#settled = true;
      this.#exit.resolve({ code, signal });
    });
  }

  get pid(): number | undefined {
    return this.#child.pid;
  }

  get exited(): Promise<ProcessExit> {
    return this.#exit.promise;
  }

  onStdout(listener: (chunk: string) => void): IDisposable {
    return this.#stdout.event(listener);
  }

  onStderr(listener: (chunk: string) => void): IDisposable {
    return this.#stderr.event(listener);
  }

  write(chunk: string): void {
    if (!this.#stdinOpen) {
      return;
    }
    this.#child.stdin?.write(chunk);
  }

  closeStdin(): void {
    if (!this.#stdinOpen) {
      return;
    }
    this.#stdinOpen = false;
    this.#child.stdin?.end();
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.#child.exitCode === null && this.#child.signalCode === null) {
      this.#child.kill(signal);
    }
  }

  dispose(): void {
    this.closeStdin();
    this.kill('SIGKILL');
    this.#store.dispose();
  }
}
