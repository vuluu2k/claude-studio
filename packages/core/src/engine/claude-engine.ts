/**
 * The engine abstraction.
 *
 * Everything above this line (commands, tasks, UI) depends only on this
 * interface. The default implementation shells out to the Claude Code CLI; a
 * Gemini/OpenAI CLI adapter would implement the same contract and require no
 * changes anywhere else.
 */

import {
  type EngineEvent,
  type EngineRunId,
  type EngineUsage,
  type IDisposable,
  type PromptAttachment,
  type RunOutcome,
} from '@claude-studio/shared';

import { type EngineMode } from './engine-config.js';

export interface EngineRequest {
  readonly prompt: string;
  /**
   * Extra system-prompt text for this run — workspace memory, collected
   * context, review rules. Kept separate from `prompt` so the two can be
   * budgeted and cached independently.
   */
  readonly systemPromptAppend?: string;
  /**
   * Images that belong to this turn.
   *
   * Part of the request rather than the config: a screenshot is something the
   * user attached to one sentence, not a setting that outlives it. A backend
   * with no way to accept an image drops these and says so in its own log
   * rather than failing the run.
   */
  readonly attachments?: readonly PromptAttachment[];
}

export interface EngineStreamRequest extends EngineRequest {
  readonly mode: EngineMode;
  /** Resume an existing Claude Code session instead of starting a fresh one. */
  readonly resumeSessionId?: string;
}

export interface EngineRunSummary {
  readonly runId: EngineRunId;
  readonly outcome: RunOutcome;
  /** Empty until the CLI reports a session; needed for resume. */
  readonly sessionId: string;
  readonly text: string;
  readonly durationMs: number;
  readonly totalCostUsd: number;
  readonly usage: EngineUsage;
  readonly errorMessage?: string;
}

/**
 * A single engine invocation.
 *
 * `events` is a cold-start async iterable: consume it to drive the Timeline.
 * `completed` always resolves — failures are reported as an `error` outcome,
 * never as a rejection, because a failed run is a UI state, not a crash.
 */
export interface EngineRun extends IDisposable {
  readonly id: EngineRunId;
  readonly mode: EngineMode;
  readonly events: AsyncIterable<EngineEvent>;
  /** Resolves once the CLI reports its session id, or rejects if the run dies first. */
  readonly sessionId: Promise<string>;
  readonly completed: Promise<EngineRunSummary>;
  cancel(): void;
}

export interface ClaudeEngine extends IDisposable {
  /** Read-only investigation; the CLI runs in `plan` permission mode. */
  plan(request: EngineRequest): EngineRun;
  /** Carries out approved work. */
  execute(request: EngineRequest): EngineRun;
  /** Targeted multi-file edit. */
  edit(request: EngineRequest): EngineRun;
  /** Read-only critique. */
  review(request: EngineRequest): EngineRun;
  /** Continues the most recent session started by this engine. */
  continue(request: EngineRequest): EngineRun;
  /** Continues a specific session by id — survives a window reload. */
  resume(sessionId: string, request: EngineRequest): EngineRun;
  /** Low-level entry point; the named methods above are thin wrappers. */
  stream(request: EngineStreamRequest): EngineRun;
  /** Cancels a run by id. Resolves once the child process is gone. */
  cancel(runId: EngineRunId): Promise<void>;
  /** Runs that have not reached a terminal state. */
  readonly activeRuns: readonly EngineRunId[];
}
