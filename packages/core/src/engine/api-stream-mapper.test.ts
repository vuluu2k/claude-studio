import { describe, expect, it } from 'vitest';

import { addUsage, ApiStreamMapper, type ApiStreamEvent } from './api-stream-mapper.js';

/** Shapes taken from the Messages API streaming format. */
const start = (
  index: number,
  block: NonNullable<ApiStreamEvent['content_block']>,
): ApiStreamEvent => ({
  type: 'content_block_start',
  index,
  content_block: block,
});

const delta = (index: number, d: NonNullable<ApiStreamEvent['delta']>): ApiStreamEvent => ({
  type: 'content_block_delta',
  index,
  delta: d,
});

const stop = (index: number): ApiStreamEvent => ({ type: 'content_block_stop', index });

function drain(mapper: ApiStreamMapper, events: readonly ApiStreamEvent[]) {
  return events.flatMap((event) => [...mapper.push(event)]);
}

describe('text', () => {
  /**
   * Deltas *and* a final block, on purpose. The webview reducer already
   * supersedes accumulated deltas with the closing block for CLI runs; emitting
   * only one of the two would make the API engine render differently from the
   * CLI engine in the same transcript.
   */
  it('streams fragments and then the whole block', () => {
    const mapper = new ApiStreamMapper();

    const events = drain(mapper, [
      start(0, { type: 'text', text: '' }),
      delta(0, { type: 'text_delta', text: 'Hel' }),
      delta(0, { type: 'text_delta', text: 'lo' }),
      stop(0),
    ]);

    expect(events).toEqual([
      { kind: 'text_delta', text: 'Hel' },
      { kind: 'text_delta', text: 'lo' },
      { kind: 'text', text: 'Hello' },
    ]);
    expect(mapper.outcome().text).toBe('Hello');
  });

  it('keeps two blocks apart', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [
      start(0, { type: 'text' }),
      delta(0, { type: 'text_delta', text: 'first' }),
      stop(0),
      start(1, { type: 'text' }),
      delta(1, { type: 'text_delta', text: 'second' }),
      stop(1),
    ]);

    expect(mapper.outcome().text).toBe('firstsecond');
  });
});

describe('thinking', () => {
  it('emits reasoning as it arrives and not again at the end', () => {
    const mapper = new ApiStreamMapper();

    const events = drain(mapper, [
      start(0, { type: 'thinking' }),
      delta(0, { type: 'thinking_delta', thinking: 'weighing ' }),
      delta(0, { type: 'thinking_delta', thinking: 'options' }),
      stop(0),
    ]);

    expect(events).toEqual([
      { kind: 'thinking', text: 'weighing ' },
      { kind: 'thinking', text: 'options' },
    ]);
  });

  it('leaves reasoning out of the turn text', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [
      start(0, { type: 'thinking' }),
      delta(0, { type: 'thinking_delta', thinking: 'private' }),
      stop(0),
      start(1, { type: 'text' }),
      delta(1, { type: 'text_delta', text: 'public' }),
      stop(1),
    ]);

    expect(mapper.outcome().text).toBe('public');
  });
});

describe('tool use', () => {
  /**
   * Arguments arrive as JSON fragments. Emitting them piecemeal would hand
   * consumers half an object, so nothing is emitted until the block closes.
   */
  it('assembles arguments and emits once, when the block closes', () => {
    const mapper = new ApiStreamMapper();

    const events = drain(mapper, [
      start(0, { type: 'tool_use', id: 'toolu_1', name: 'Read' }),
      delta(0, { type: 'input_json_delta', partial_json: '{"file_path"' }),
      delta(0, { type: 'input_json_delta', partial_json: ':"/a.ts"}' }),
      stop(0),
    ]);

    expect(events).toEqual([
      { kind: 'tool_use', toolUseId: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } },
    ]);
    expect(mapper.outcome().toolUses).toEqual([
      { id: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } },
    ]);
  });

  it('treats a tool call with no arguments as an empty object', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [start(0, { type: 'tool_use', id: 't', name: 'Ls' }), stop(0)]);

    expect(mapper.outcome().toolUses[0]?.input).toEqual({});
  });

  /**
   * A truncated stream would otherwise throw here and take the run down. The
   * tool itself is a better place to report missing arguments than the parser.
   */
  it('survives arguments that never finished arriving', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [
      start(0, { type: 'tool_use', id: 't', name: 'Read' }),
      delta(0, { type: 'input_json_delta', partial_json: '{"file_path":' }),
      stop(0),
    ]);

    expect(mapper.outcome().toolUses[0]?.input).toEqual({});
  });

  it('reports several calls in arrival order', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [
      start(0, { type: 'tool_use', id: 'a', name: 'Read' }),
      stop(0),
      start(1, { type: 'tool_use', id: 'b', name: 'Grep' }),
      stop(1),
    ]);

    expect(mapper.outcome().toolUses.map((use) => use.id)).toEqual(['a', 'b']);
  });
});

describe('usage and stop reason', () => {
  it('adds the input side from message_start to the output side from message_delta', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [
      {
        type: 'message_start',
        message: { usage: { input_tokens: 10, cache_read_input_tokens: 4 } },
      },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
    ]);

    expect(mapper.outcome().usage).toEqual({
      inputTokens: 10,
      outputTokens: 7,
      cacheReadInputTokens: 4,
      cacheCreationInputTokens: 0,
    });
    expect(mapper.outcome().stopReason).toBe('end_turn');
  });

  it('reports zeroes rather than NaN when a field is absent', () => {
    const mapper = new ApiStreamMapper();

    drain(mapper, [{ type: 'message_start', message: {} }]);

    expect(mapper.outcome().usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    });
  });
});

describe('unmodelled events', () => {
  /**
   * The same rule the CLI mapper follows: surface what we do not understand.
   * A silently dropped event is a bug with no symptom.
   */
  it('surfaces an event type this version does not model', () => {
    const mapper = new ApiStreamMapper();

    const events = drain(mapper, [{ type: 'some_future_event' }]);

    expect(events).toEqual([
      { kind: 'raw', type: 'some_future_event', payload: { type: 'some_future_event' } },
    ]);
  });

  it('ignores a delta for a block that was never opened', () => {
    const mapper = new ApiStreamMapper();

    expect(drain(mapper, [delta(9, { type: 'text_delta', text: 'orphan' })])).toEqual([]);
  });
});

describe('addUsage', () => {
  it('sums every field, which is what a multi-request tool loop needs', () => {
    const one = {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadInputTokens: 3,
      cacheCreationInputTokens: 4,
    };

    expect(addUsage(one, one)).toEqual({
      inputTokens: 2,
      outputTokens: 4,
      cacheReadInputTokens: 6,
      cacheCreationInputTokens: 8,
    });
  });
});
