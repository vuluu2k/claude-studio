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
 * The timer alone is not enough. `for await` over an already-resolved stream
 * yields to microtasks but never to macrotasks, so a whole reply can be
 * consumed inside one turn of the event loop — the 16ms timeout never gets to
 * run, and everything arrives in a single flush at the end. That is a reply
 * that does not appear to stream at all.
 *
 * Roughly a line of prose: small enough to look continuous, large enough that a
 * long answer is still tens of messages rather than thousands.
 */
const DEFAULT_MAX_BUFFER_CHARS = 60;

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
