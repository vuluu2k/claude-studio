/**
 * Default {@link ClaudeEngine}: one Claude Code CLI child process per run.
 *
 * Design notes:
 *  - One process per run keeps cancellation honest (kill the process, the work
 *    stops) and avoids a shared-process head-of-line blocking problem.
 *  - Multi-turn continuity is achieved with `--resume <session-id>` rather than
 *    a long-lived process, so a window reload can pick a conversation back up.
 *  - `completed` never rejects. A dead CLI is a state the Timeline renders, not
 *    an exception the extension host has to catch in six places.
 */

import {
  AsyncQueue,
  type Clock,
  DisposableStore,
  type EngineEvent,
  type EngineRunId,
  type IdGenerator,
  type ILogger,
  StudioError,
  createDeferred,
  nullLogger,
  type RunOutcome,
} from '@claude-studio/shared';

import { resolveAuthEnvironment } from './auth-env.js';
import { buildCliArgs } from './cli-args.js';
import {
  buildPermissionError,
  buildPermissionResponse,
  parsePermissionRequest,
  type PermissionDecision,
  type PermissionRequest,
} from './control-protocol.js';
import { createUserInputLine } from './cli-protocol.js';
import {
  type ClaudeEngine,
  type EngineRequest,
  type EngineRun,
  type EngineRunSummary,
  type EngineStreamRequest,
} from './claude-engine.js';
import { type EngineConfig, type EngineMode } from './engine-config.js';
import { NdjsonSplitter } from './ndjson.js';
import { type IProcessRunner } from './process-runner.js';
import { mapCliLine } from './stream-mapper.js';

export interface CliClaudeEngineDeps {
  readonly processRunner: IProcessRunner;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger?: ILogger;
  /** Read lazily so a settings change applies to the next run without a restart. */
  readonly getConfig: () => EngineConfig;
  /**
   * Decides each write the CLI asks about. The run is blocked until it answers.
   *
   * Absent means no review surface is available, and requests are answered with
   * an error rather than a denial — see `#answerPermission`. `core` must not
   * know what the surface is, so this is a plain function and the extension
   * supplies one that reaches the sidebar.
   */
  readonly permissionBroker?: PermissionBroker;
}

/**
 * Answers a permission request. Rejecting is reported to the CLI as an error.
 *
 * `runId` is passed separately rather than folded into the request because the
 * request is the CLI's own shape, parsed off the wire, and the run is ours. The
 * host needs it to know *which conversation* is blocked: the broker is one
 * function for the whole engine, so without it a second chat's question is
 * indistinguishable from the first's.
 */
export type PermissionBroker = (
  request: PermissionRequest,
  runId: EngineRunId,
) => Promise<PermissionDecision>;

const EMPTY_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
} as const;

export class CliClaudeEngine implements ClaudeEngine {
  readonly #deps: CliClaudeEngineDeps;
  readonly #logger: ILogger;
  readonly #runs = new Map<EngineRunId, CliEngineRun>();
  /** Session of the most recent run, so `continue()` has something to resume. */
  #lastSessionId: string | undefined;
  #disposed = false;

  constructor(deps: CliClaudeEngineDeps) {
    this.#deps = deps;
    this.#logger = (deps.logger ?? nullLogger).child('engine');
  }

  get activeRuns(): readonly EngineRunId[] {
    return [...this.#runs.keys()];
  }

  plan(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'plan' });
  }

  execute(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'execute' });
  }

  edit(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'edit' });
  }

  review(request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'review' });
  }

  continue(request: EngineRequest): EngineRun {
    if (this.#lastSessionId === undefined) {
      throw new StudioError(
        'engine.protocol_error',
        'Nothing to continue: no session has been started in this window yet',
      );
    }
    return this.resume(this.#lastSessionId, request);
  }

  resume(sessionId: string, request: EngineRequest): EngineRun {
    return this.stream({ ...request, mode: 'execute', resumeSessionId: sessionId });
  }

  stream(request: EngineStreamRequest): EngineRun {
    if (this.#disposed) {
      throw new StudioError('engine.busy', 'Engine has been disposed');
    }

    const config = this.#deps.getConfig();
    const runId = this.#deps.ids.short('run');
    // A caller-generated session id makes a brand-new run addressable (and
    // resumable) before the CLI has said anything back.
    const sessionId = request.resumeSessionId ?? this.#deps.ids.uuid();

    const args = buildCliArgs(
      {
        mode: request.mode,
        ...(request.resumeSessionId === undefined
          ? { sessionId }
          : { resumeSessionId: request.resumeSessionId }),
        ...(request.systemPromptAppend === undefined
          ? {}
          : { systemPromptAppend: request.systemPromptAppend }),
        // Asking for the channel only when something can answer it. Requesting
        // review with no reviewer would block every write on a prompt nobody
        // ever sees.
        permissionBroker: this.#deps.permissionBroker !== undefined,
      },
      config,
    );

    this.#logger.debug('starting run', {
      runId,
      mode: request.mode,
      resuming: request.resumeSessionId !== undefined,
    });

    const run = new CliEngineRun({
      runId,
      request,
      args,
      config,
      deps: this.#deps,
      logger: this.#logger.child(runId),
      onSessionId: (id) => {
        this.#lastSessionId = id;
      },
      onFinished: () => {
        this.#runs.delete(runId);
      },
    });

    this.#runs.set(runId, run);
    run.start();
    return run;
  }

  async cancel(runId: EngineRunId): Promise<void> {
    const run = this.#runs.get(runId);
    if (!run) {
      return;
    }
    run.cancel();
    await run.completed;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const run of [...this.#runs.values()]) {
      run.dispose();
    }
    this.#runs.clear();
  }
}

interface CliEngineRunOptions {
  readonly runId: EngineRunId;
  readonly request: EngineStreamRequest;
  readonly args: readonly string[];
  readonly config: EngineConfig;
  readonly deps: CliClaudeEngineDeps;
  readonly logger: ILogger;
  readonly onSessionId: (sessionId: string) => void;
  readonly onFinished: () => void;
}

class CliEngineRun implements EngineRun {
  readonly id: EngineRunId;
  readonly mode: EngineMode;

  readonly #options: CliEngineRunOptions;
  readonly #store = new DisposableStore();
  readonly #queue: AsyncQueue<EngineEvent>;
  readonly #splitter = new NdjsonSplitter();
  readonly #sessionIdDeferred = createDeferred<string>();
  readonly #completedDeferred = createDeferred<EngineRunSummary>();

  /** Accumulated so a run killed before its `result` line still reports something. */
  #resultEvent: Extract<EngineEvent, { kind: 'result' }> | undefined;
  #stderrText = '';
  /** Set when we killed the child ourselves; decides the outcome once it exits. */
  #termination: { outcome: RunOutcome; reason: string } | undefined;
  #settled = false;
  #startedAt = 0;
  #handle: ReturnType<IProcessRunner['spawn']> | undefined;

  constructor(options: CliEngineRunOptions) {
    this.#options = options;
    this.id = options.runId;
    this.mode = options.request.mode;
    this.#queue = new AsyncQueue<EngineEvent>({
      capacity: options.config.eventBufferCapacity,
      onOverflow: 'drop-oldest',
    });
    this.#store.add(this.#queue);
    // Nothing may reject unobserved: both promises are always settled by #settle.
    this.#sessionIdDeferred.promise.catch(() => undefined);
  }

  get events(): AsyncIterable<EngineEvent> {
    return this.#queue;
  }

  get sessionId(): Promise<string> {
    return this.#sessionIdDeferred.promise;
  }

  get completed(): Promise<EngineRunSummary> {
    return this.#completedDeferred.promise;
  }

  start(): void {
    const { config, deps, request, args, logger } = this.#options;
    this.#startedAt = deps.clock.monotonicNow();

    let handle: ReturnType<IProcessRunner['spawn']>;
    try {
      handle = deps.processRunner.spawn({
        executable: config.executable,
        args,
        cwd: config.cwd,
        unsetEnv: resolveAuthEnvironment(config.authSource).unset,
      });
    } catch (error) {
      this.#settle('error', toMessage(error));
      return;
    }
    this.#handle = handle;

    this.#store.add(
      handle.onStdout((chunk) => {
        this.#onStdout(chunk);
      }),
    );
    this.#store.add(
      handle.onStderr((chunk) => {
        // stderr is diagnostics, not protocol. Surface it, cap it, never parse it.
        this.#stderrText = `${this.#stderrText}${chunk}`.slice(-8192);
        this.#queue.push({ kind: 'stderr', text: chunk });
      }),
    );

    this.#store.add(
      deps.clock.setTimeout(() => {
        logger.warn('run timed out', { timeoutMs: config.runTimeoutMs });
        this.#terminate('error', `Run exceeded ${String(config.runTimeoutMs)}ms and was killed`);
      }, config.runTimeoutMs),
    );

    handle.exited.then(
      (exit) => {
        this.#flushSplitter();
        const termination = this.#termination;
        if (termination) {
          this.#settle(termination.outcome, termination.reason);
          return;
        }
        if (this.#resultEvent) {
          this.#settle(this.#resultEvent.outcome);
          return;
        }
        // No `result` line: the CLI died before finishing its turn.
        const detail = this.#stderrText.trim();
        this.#settle(
          'error',
          `Claude Code exited with code ${String(exit.code ?? 'null')}${
            exit.signal === null ? '' : ` (signal ${exit.signal})`
          }${detail === '' ? '' : `: ${truncate(detail, 500)}`}`,
        );
      },
      (error: unknown) => {
        this.#settle('error', toMessage(error));
      },
    );

    handle.write(
      `${JSON.stringify(
        createUserInputLine(
          request.prompt,
          (request.attachments ?? []).map((attachment) => ({
            mediaType: attachment.mediaType,
            data: attachment.data,
          })),
        ),
      )}\n`,
    );

    // Closing stdin here would be simpler, and it is what this did until the
    // permission broker arrived — but stdin is the channel the CLI expects the
    // answer on. With it shut the CLI cannot ask at all: it silently falls back
    // to blocking the write, no `control_request` ever arrives, and the review
    // prompt never appears. Measured, not reasoned about: probe V8 ran the
    // assembled engine against the real CLI and got zero requests.
    //
    // It cannot stay open for the whole process either. With a live stdin the
    // CLI waits for more input instead of exiting, so the run would only end at
    // the idle timeout. `result` is the end of the turn and the last point a
    // permission can be requested, so that is where it closes — see
    // `#handleLine`.
    if (deps.permissionBroker === undefined) {
      handle.closeStdin();
    }
  }

  cancel(): void {
    this.#terminate('cancelled', 'Cancelled by user');
  }

  dispose(): void {
    this.#terminate('cancelled', 'Disposed');
    this.#store.dispose();
  }

  /** Kills the child and records why, so `exited` can settle with the right outcome. */
  #terminate(outcome: RunOutcome, reason: string): void {
    if (this.#settled || this.#termination) {
      return;
    }
    this.#termination = { outcome, reason };
    this.#options.logger.debug('terminating run', { outcome, reason });

    const handle = this.#handle;
    if (!handle) {
      this.#settle(outcome, reason);
      return;
    }

    handle.kill('SIGTERM');
    // Escalate if the child ignores SIGTERM, then let `exited` settle the run.
    this.#store.add(
      this.#options.deps.clock.setTimeout(() => {
        handle.kill('SIGKILL');
      }, this.#options.config.killGraceMs),
    );
  }

  #onStdout(chunk: string): void {
    let lines: string[];
    try {
      lines = this.#splitter.push(chunk);
    } catch (error) {
      this.#queue.push({ kind: 'malformed', line: '', reason: toMessage(error) });
      return;
    }
    for (const line of lines) {
      this.#handleLine(line);
    }
  }

  #flushSplitter(): void {
    for (const line of this.#splitter.flush()) {
      this.#handleLine(line);
    }
  }

  #handleLine(line: string): void {
    const permission = parsePermissionRequest(line);
    if (permission !== undefined) {
      void this.#answerPermission(permission);
      return;
    }
    for (const event of mapCliLine(line)) {
      if (event.kind === 'init' && event.sessionId !== '') {
        this.#options.onSessionId(event.sessionId);
        this.#sessionIdDeferred.resolve(event.sessionId);
      }
      if (event.kind === 'result') {
        this.#resultEvent = event;
        // The turn is over, so nothing more can be asked. Closing now lets the
        // CLI exit; leaving it open would hold the process until the idle
        // timeout. No-op when stdin was already closed at start.
        this.#handle?.closeStdin();
      }
      this.#queue.push(event);
    }
  }

  /**
   * Puts a write to the host and sends back the answer.
   *
   * The CLI is blocked until this replies, so every path must reply. A host
   * with no broker, or one that throws, gets an `error` response rather than
   * silence: an unanswered request stalls the run until the idle timeout, which
   * looks to the user like the model has hung.
   *
   * Denial is deliberately not the failure default. Deny is the user's answer
   * and the model is told so; an error says the question could not be asked.
   * Conflating them would have the model explain that the user rejected an edit
   * the user was never shown.
   */
  async #answerPermission(request: PermissionRequest): Promise<void> {
    const { deps, logger } = this.#options;
    const handle = this.#handle;
    if (handle === undefined) {
      return;
    }

    if (deps.permissionBroker === undefined) {
      logger.warn('permission requested with no broker registered', {
        tool: request.toolName,
      });
      handle.write(buildPermissionError(request.requestId, 'No permission handler is registered'));
      return;
    }

    try {
      const decision = await deps.permissionBroker(request, this.id);
      handle.write(buildPermissionResponse(request.requestId, decision));
      logger.debug('permission answered', {
        tool: request.toolName,
        behavior: decision.behavior,
      });
    } catch (error) {
      handle.write(buildPermissionError(request.requestId, toMessage(error)));
    }
  }

  #settle(outcome: RunOutcome, errorMessage?: string): void {
    if (this.#settled) {
      return;
    }
    this.#settled = true;

    const result = this.#resultEvent;
    const sessionId = result?.sessionId ?? '';
    const summary: EngineRunSummary = {
      runId: this.id,
      outcome,
      sessionId,
      text: result?.text ?? '',
      durationMs:
        result?.durationMs ?? Math.round(this.#options.deps.clock.monotonicNow() - this.#startedAt),
      totalCostUsd: result?.totalCostUsd ?? 0,
      usage: result?.usage ?? EMPTY_USAGE,
      ...(errorMessage === undefined ? {} : { errorMessage }),
    };

    if (sessionId === '') {
      this.#sessionIdDeferred.reject(
        new StudioError('engine.protocol_error', 'Run finished without reporting a session id', {
          details: { runId: this.id, outcome },
        }),
      );
    } else {
      this.#sessionIdDeferred.resolve(sessionId);
    }

    this.#queue.close();
    this.#completedDeferred.resolve(summary);
    this.#options.onFinished();
    this.#options.logger.debug('run settled', { outcome, durationMs: summary.durationMs });
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}
