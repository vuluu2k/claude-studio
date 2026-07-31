/**
 * Incremental NDJSON line splitter.
 *
 * The CLI writes large single-line JSON objects (the `system/init` line alone
 * is tens of kilobytes), so lines routinely straddle stdout chunk boundaries.
 * This buffers partial lines and emits only complete ones.
 */

export interface NdjsonSplitterOptions {
  /**
   * Hard cap on a single buffered line. Protects the extension host from an
   * unbounded buffer if the child ever emits a stream without newlines.
   */
  readonly maxLineLength?: number;
}

export class NdjsonSplitter {
  #buffer = '';
  readonly #maxLineLength: number;

  constructor(options: NdjsonSplitterOptions = {}) {
    this.#maxLineLength = options.maxLineLength ?? 32 * 1024 * 1024;
  }

  get bufferedLength(): number {
    return this.#buffer.length;
  }

  /** Feeds a stdout chunk and returns every complete line it produced. */
  push(chunk: string): string[] {
    this.#buffer += chunk;
    if (this.#buffer.length > this.#maxLineLength) {
      const dropped = this.#buffer.length;
      this.#buffer = '';
      throw new Error(
        `NDJSON line exceeded ${String(this.#maxLineLength)} bytes (buffered ${String(dropped)}); dropping buffer`,
      );
    }

    const lines: string[] = [];
    let searchStart = 0;
    for (;;) {
      const newlineIndex = this.#buffer.indexOf('\n', searchStart);
      if (newlineIndex === -1) {
        break;
      }
      const line = this.#buffer.slice(searchStart, newlineIndex).replace(/\r$/, '');
      searchStart = newlineIndex + 1;
      if (line.length > 0) {
        lines.push(line);
      }
    }
    if (searchStart > 0) {
      this.#buffer = this.#buffer.slice(searchStart);
    }
    return lines;
  }

  /** Returns any trailing line the process emitted without a final newline. */
  flush(): string[] {
    const remainder = this.#buffer.trim();
    this.#buffer = '';
    return remainder.length > 0 ? [remainder] : [];
  }
}
