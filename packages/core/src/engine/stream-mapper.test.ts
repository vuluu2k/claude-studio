import { describe, expect, it } from 'vitest';

import { mapCliLine } from './stream-mapper.js';

/**
 * Line shapes below mirror real output captured from `claude 2.1.220` with
 * `--output-format stream-json`. If the CLI's schema drifts, these tests are
 * the tripwire.
 */

describe('mapCliLine — system/init', () => {
  const initLine = JSON.stringify({
    type: 'system',
    subtype: 'init',
    cwd: '/repo',
    session_id: '11111111-2222-4333-8444-555555555555',
    tools: ['Read', 'Edit', 'Bash'],
    mcp_servers: [
      { name: 'plugin:github:github', status: 'pending' },
      { name: 'claude.ai Gmail', status: 'needs-auth' },
    ],
    model: 'claude-sonnet-5',
    permissionMode: 'auto',
    claude_code_version: '2.1.220',
  });

  it('extracts the session, model and permission mode', () => {
    const [event] = mapCliLine(initLine);

    expect(event).toEqual({
      kind: 'init',
      sessionId: '11111111-2222-4333-8444-555555555555',
      model: 'claude-sonnet-5',
      cwd: '/repo',
      permissionMode: 'auto',
      tools: ['Read', 'Edit', 'Bash'],
      mcpServers: [
        { name: 'plugin:github:github', status: 'pending' },
        { name: 'claude.ai Gmail', status: 'needs-auth' },
      ],
      cliVersion: '2.1.220',
    });
  });

  it('falls back to placeholders when fields are missing', () => {
    const [event] = mapCliLine(JSON.stringify({ type: 'system', subtype: 'init' }));

    expect(event).toMatchObject({ kind: 'init', model: 'unknown', tools: [], mcpServers: [] });
  });
});

describe('mapCliLine — assistant', () => {
  it('maps text blocks', () => {
    const events = mapCliLine(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Hello' }] },
        parent_tool_use_id: null,
      }),
    );

    expect(events).toEqual([{ kind: 'text', text: 'Hello' }]);
  });

  it('tags subagent output with its parent tool use id', () => {
    const events = mapCliLine(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'from subagent' }] },
        parent_tool_use_id: 'toolu_parent',
      }),
    );

    expect(events).toEqual([
      { kind: 'text', text: 'from subagent', parentToolUseId: 'toolu_parent' },
    ]);
  });

  it('splits a multi-block message into one event per block', () => {
    const events = mapCliLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: 'considering' },
            { type: 'text', text: 'Reading the file.' },
            { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } },
          ],
        },
      }),
    );

    expect(events).toEqual([
      { kind: 'thinking', text: 'considering' },
      { kind: 'text', text: 'Reading the file.' },
      { kind: 'tool_use', toolUseId: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } },
    ]);
  });

  it('drops empty text blocks rather than emitting blank timeline entries', () => {
    expect(
      mapCliLine(
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '' }] } }),
      ),
    ).toEqual([]);
  });

  it('ignores unknown content block types', () => {
    expect(
      mapCliLine(
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'future_block' }] } }),
      ),
    ).toEqual([]);
  });
});

describe('mapCliLine — user (tool results)', () => {
  it('maps a string tool result', () => {
    const events = mapCliLine(
      JSON.stringify({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'file contents' }],
        },
      }),
    );

    expect(events).toEqual([
      { kind: 'tool_result', toolUseId: 'toolu_1', isError: false, content: 'file contents' },
    ]);
  });

  it('flattens array-shaped tool result content', () => {
    const events = mapCliLine(
      JSON.stringify({
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_2',
              is_error: true,
              content: [
                { type: 'text', text: 'line one' },
                { type: 'text', text: 'line two' },
              ],
            },
          ],
        },
      }),
    );

    expect(events).toEqual([
      { kind: 'tool_result', toolUseId: 'toolu_2', isError: true, content: 'line one\nline two' },
    ]);
  });
});

describe('mapCliLine — result', () => {
  /**
   * The real `result` line puts `type` LAST. This asserts the parser reads the
   * discriminant from the parsed object rather than the raw text prefix.
   */
  const resultLine =
    '{"is_error":false,"num_turns":1,"session_id":"11111111-2222-4333-8444-555555555555",' +
    '"total_cost_usd":0.139938,"usage":{"input_tokens":2,"output_tokens":4,' +
    '"cache_read_input_tokens":0,"cache_creation_input_tokens":23312},' +
    '"subtype":"success","result":"OK","type":"result","duration_ms":2424}';

  it('parses a result line whose type field is not first', () => {
    const [event] = mapCliLine(resultLine);

    expect(event).toEqual({
      kind: 'result',
      outcome: 'success',
      sessionId: '11111111-2222-4333-8444-555555555555',
      text: 'OK',
      durationMs: 2424,
      numTurns: 1,
      totalCostUsd: 0.139938,
      usage: {
        inputTokens: 2,
        outputTokens: 4,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 23312,
      },
    });
  });

  it('reports an error outcome and keeps the API error status', () => {
    const [event] = mapCliLine(
      JSON.stringify({
        type: 'result',
        is_error: true,
        result: 'boom',
        api_error_status: '529',
        session_id: 's',
      }),
    );

    expect(event).toMatchObject({ kind: 'result', outcome: 'error', apiErrorStatus: '529' });
  });
});

describe('mapCliLine — other line types', () => {
  it('maps hook lifecycle lines', () => {
    expect(
      mapCliLine(
        JSON.stringify({
          type: 'system',
          subtype: 'hook_response',
          hook_name: 'SessionStart:startup',
          hook_event: 'SessionStart',
          outcome: 'success',
        }),
      ),
    ).toEqual([
      {
        kind: 'hook',
        hookName: 'SessionStart:startup',
        hookEvent: 'SessionStart',
        phase: 'completed',
        outcome: 'success',
      },
    ]);
  });

  it('maps rate limit lines', () => {
    expect(
      mapCliLine(
        JSON.stringify({
          type: 'rate_limit_event',
          rate_limit_info: { status: 'allowed', resetsAt: 1785499200 },
        }),
      ),
    ).toEqual([{ kind: 'rate_limit', status: 'allowed', resetsAtEpochSeconds: 1785499200 }]);
  });

  it('keeps unknown line types as raw events instead of dropping them', () => {
    const [event] = mapCliLine(JSON.stringify({ type: 'some_future_event', payload: 1 }));

    expect(event).toMatchObject({ kind: 'raw', type: 'some_future_event' });
  });

  it('reports unparseable lines as malformed rather than throwing', () => {
    const [event] = mapCliLine('{not json');

    expect(event).toMatchObject({ kind: 'malformed', line: '{not json' });
  });

  it('reports non-object JSON as malformed', () => {
    expect(mapCliLine('42')[0]).toMatchObject({ kind: 'malformed', reason: 'not a JSON object' });
  });
});

describe('stream_event lines', () => {
  // Captured verbatim from CLI 2.1.220 with --include-partial-messages.
  const DELTA_LINE = JSON.stringify({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '1' } },
    session_id: 'd6cc743b-e5de-43e5-ae84-81f3442cdbcf',
    parent_tool_use_id: null,
    uuid: '29729876-aafd-475c-b12a-bcae39c88d1d',
  });

  it('maps a content_block_delta stream event to a text delta', () => {
    expect(mapCliLine(DELTA_LINE)).toEqual([{ kind: 'text_delta', text: '1' }]);
  });

  it('ignores stream events that are not text deltas', () => {
    expect(
      mapCliLine(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } })),
    ).toEqual([]);
  });

  it('ignores content_block_start, which carries an empty text block', () => {
    expect(
      mapCliLine(
        JSON.stringify({
          type: 'stream_event',
          event: {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          },
        }),
      ),
    ).toEqual([]);
  });
});
