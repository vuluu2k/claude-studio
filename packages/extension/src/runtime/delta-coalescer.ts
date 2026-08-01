/**
 * Batches token-level text before it crosses the webview boundary.
 *
 * `--include-partial-messages` emits one event per token. Forwarding each one
 * straight through means one `postMessage` per token — a thousand structured
 * clones for a thousand-token answer, on the extension host's only thread.
 *
 * Coalescing into a short window collapses that to a handful of messages
 * without changing what the user sees: text still arrives progressively, just
 * in readable chunks rather than character by character.
 *
 * Ordering is preserved absolutely. Any non-text event flushes pending text
 * first, because a `result` arriving ahead of the text it concludes would
 * render a finished answer that is missing its last words.
 */

import { type Clock, type EngineEvent, type IDisposable } from '@claude-studio/shared';

/** One animation frame. Long enough to batch, short enough to feel live. */
const DEFAULT_WINDOW_MS = 16;

/**
 * Flush once this much text is buffered, regardless of the timer.
 *
 * Deliberately small, and the number comes from measurement rather than from
 * the assumption this class was built on. Probing the real CLI showed it emits
 * roughly six characters per delta and only a handful for a short answer — not
 * the one-event-per-token flood that motivated batching here. A large threshold
 * therefore held short replies back entirely: they never reached it, so nothing
 * appeared until the run ended.
 *
 * At this size a long answer is still batched into tens of messages, and a
 * short one is never delayed waiting for text that is not coming.
 */
const DEFAULT_MAX_BUFFER_CHARS = 24;

export interface DeltaCoalescerOptions {
  readonly clock: Clock;
  readonly emit: (event: EngineEvent) => void;
  readonly windowMs?: number;
  readonly maxBufferChars?: number;
}

export class DeltaCoalescer implements IDisposable {
  readonly #options: DeltaCoalescerOptions;
  #buffer = '';
  #timer: IDisposable | undefined;

  constructor(options: DeltaCoalescerOptions) {
    this.#options = options;
  }

  push(event: EngineEvent): void {
    if (event.kind === 'text_delta') {
      this.#buffer += event.text;
      // Checked synchronously, so progress does not depend on the event loop
      // ever handing control back to a timer.
      if (this.#buffer.length >= (this.#options.maxBufferChars ?? DEFAULT_MAX_BUFFER_CHARS)) {
        this.flush();
        return;
      }
      this.#timer ??= this.#options.clock.setTimeout(() => {
        this.flush();
      }, this.#options.windowMs ?? DEFAULT_WINDOW_MS);
      return;
    }

    // Anything else overtakes buffered text unless the text goes first.
    this.flush();
    this.#options.emit(event);
  }

  flush(): void {
    this.#timer?.dispose();
    this.#timer = undefined;
    if (this.#buffer === '') {
      return;
    }
    const text = this.#buffer;
    this.#buffer = '';
    this.#options.emit({ kind: 'text_delta', text });
  }

  /** Flushes rather than discards: buffered text the user typed for is not ours to drop. */
  dispose(): void {
    this.flush();
  }
}
