/**
 * Scripted {@link IProcessRunner} for tests.
 *
 * Lets the engine be driven with recorded CLI output — including chunk
 * boundaries that split a JSON line in half — with no subprocess and no cost.
 */

import { Emitter, createDeferred, type IDisposable } from '@claude-studio/shared';

import {
  type IProcessRunner,
  type ProcessExit,
  type ProcessHandle,
  type ProcessSpec,
} from '../engine/process-runner.js';

export class FakeProcessHandle implements ProcessHandle {
  readonly #stdout = new Emitter<string>();
  readonly #stderr = new Emitter<string>();
  readonly #exit = createDeferred<ProcessExit>();
  #exited = false;

  readonly spec: ProcessSpec;
  /** Everything written to stdin, so tests can assert the prompt payload. */
  readonly stdinWrites: string[] = [];
  readonly signals: NodeJS.Signals[] = [];
  stdinClosed = false;

  constructor(spec: ProcessSpec) {
    this.spec = spec;
  }

  readonly pid = 4242;

  get exited(): Promise<ProcessExit> {
    return this.#exit.promise;
  }

  onStdout(listener: (chunk: string) => void): IDisposable {
    return this.#stdout.event(listener);
  }

  onStderr(listener: (chunk: string) => void): IDisposable {
    return this.#stderr.event(listener);
  }

  /**
   * Drops writes once stdin is closed, exactly as the real handle does.
   *
   * It used to record them regardless, and that divergence hid a real bug: the
   * engine closed stdin immediately after the prompt, so permission answers
   * were written into a dead pipe. Every unit test passed while the real CLI
   * never received a single one. A fake that is more forgiving than the thing
   * it stands in for does not prove anything.
   */
  write(chunk: string): void {
    if (this.stdinClosed) {
      return;
    }
    this.stdinWrites.push(chunk);
  }

  closeStdin(): void {
    this.stdinClosed = true;
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    this.signals.push(signal);
    // A real child dies on SIGTERM; mirror that so cancellation tests terminate.
    this.emitExit({ code: null, signal });
  }

  dispose(): void {
    this.#stdout.dispose();
    this.#stderr.dispose();
  }

  /* -------- test driving API -------- */

  emitStdout(chunk: string): void {
    this.#stdout.fire(chunk);
  }

  emitStderr(chunk: string): void {
    this.#stderr.fire(chunk);
  }

  emitExit(exit: ProcessExit = { code: 0, signal: null }): void {
    if (this.#exited) {
      return;
    }
    this.#exited = true;
    this.#exit.resolve(exit);
  }

  failToSpawn(error: unknown): void {
    if (this.#exited) {
      return;
    }
    this.#exited = true;
    this.#exit.reject(error);
  }
}

export class FakeProcessRunner implements IProcessRunner {
  readonly handles: FakeProcessHandle[] = [];
  /** Set to throw synchronously from `spawn`. */
  spawnError: Error | undefined;

  get lastHandle(): FakeProcessHandle {
    const handle = this.handles.at(-1);
    if (!handle) {
      throw new Error('FakeProcessRunner: no process has been spawned');
    }
    return handle;
  }

  spawn(spec: ProcessSpec): ProcessHandle {
    if (this.spawnError) {
      throw this.spawnError;
    }
    const handle = new FakeProcessHandle(spec);
    this.handles.push(handle);
    return handle;
  }
}
