/**
 * Fan-out point between running work and whatever is currently listening.
 *
 * Runs outlive webviews: the user can collapse the sidebar mid-run and VS Code
 * will dispose the webview. Publishing through this broadcaster instead of
 * calling `webview.postMessage` directly means a disposed view cannot kill a
 * run, and a reattaching view simply resubscribes.
 */

import {
  Emitter,
  type Event,
  type EngineEvent,
  type EngineEventEnvelope,
  type EngineRunId,
  type HostToWebviewMessage,
  type IDisposable,
  type Clock,
} from '@claude-studio/shared';

export class RunBroadcaster implements IDisposable {
  readonly #onMessage = new Emitter<HostToWebviewMessage>();
  readonly #clock: Clock;
  /** Per-run monotonic sequence, so a late subscriber can detect gaps. */
  readonly #sequences = new Map<EngineRunId, number>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  readonly onMessage: Event<HostToWebviewMessage> = this.#onMessage.event;

  publish(message: HostToWebviewMessage): void {
    this.#onMessage.fire(message);
  }

  publishEngineEvent(taskId: string, runId: EngineRunId, event: EngineEvent): void {
    const seq = (this.#sequences.get(runId) ?? 0) + 1;
    this.#sequences.set(runId, seq);
    const envelope: EngineEventEnvelope = {
      runId,
      seq,
      timestamp: this.#clock.now(),
      event,
    };
    this.#onMessage.fire({ type: 'host/engineEvent', taskId, envelope });
  }

  /** Drops per-run bookkeeping once a run can no longer emit. */
  releaseRun(runId: EngineRunId): void {
    this.#sequences.delete(runId);
  }

  dispose(): void {
    this.#sequences.clear();
    this.#onMessage.dispose();
  }
}
