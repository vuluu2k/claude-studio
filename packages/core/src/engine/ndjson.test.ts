import { describe, expect, it } from 'vitest';

import { NdjsonSplitter } from './ndjson.js';

describe('NdjsonSplitter', () => {
  it('emits complete lines and buffers the partial tail', () => {
    const splitter = new NdjsonSplitter();

    expect(splitter.push('{"a":1}\n{"b":2}\n{"c"')).toEqual(['{"a":1}', '{"b":2}']);
    expect(splitter.bufferedLength).toBe(4);
    expect(splitter.push(':3}\n')).toEqual(['{"c":3}']);
  });

  it('reassembles a JSON object split across many chunks', () => {
    const splitter = new NdjsonSplitter();
    const line = JSON.stringify({ type: 'system', payload: 'x'.repeat(500) });

    const emitted: string[] = [];
    for (let i = 0; i < line.length; i += 7) {
      emitted.push(...splitter.push(line.slice(i, i + 7)));
    }
    expect(emitted).toEqual([]);

    expect(splitter.push('\n')).toEqual([line]);
  });

  it('strips carriage returns from CRLF output', () => {
    const splitter = new NdjsonSplitter();
    expect(splitter.push('{"a":1}\r\n')).toEqual(['{"a":1}']);
  });

  it('skips blank lines', () => {
    const splitter = new NdjsonSplitter();
    expect(splitter.push('\n\n{"a":1}\n\n')).toEqual(['{"a":1}']);
  });

  it('flush returns a trailing line that had no newline', () => {
    const splitter = new NdjsonSplitter();
    splitter.push('{"a":1}');

    expect(splitter.flush()).toEqual(['{"a":1}']);
    expect(splitter.flush()).toEqual([]);
  });

  it('throws and drops the buffer once a single line exceeds the cap', () => {
    const splitter = new NdjsonSplitter({ maxLineLength: 16 });

    expect(() => splitter.push('x'.repeat(32))).toThrow(/exceeded/);
    expect(splitter.bufferedLength).toBe(0);
  });
});
