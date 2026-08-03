import { describe, expect, it } from 'vitest';

import { lastActivity, parseTranscript, projectSlug, transcriptTitle } from './transcript.js';

/** Shapes taken from real transcripts written by CLI 2.1.220. */
const userLine = (text: string, timestamp = '2026-08-01T10:00:00.000Z', extra = {}) =>
  JSON.stringify({
    type: 'user',
    timestamp,
    sessionId: 's1',
    message: { role: 'user', content: text },
    ...extra,
  });

const assistantLine = (text: string, timestamp = '2026-08-01T10:00:05.000Z') =>
  JSON.stringify({
    type: 'assistant',
    timestamp,
    sessionId: 's1',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });

describe('projectSlug', () => {
  it('matches how the CLI names a project directory', () => {
    expect(projectSlug('/Users/mac/Documents/web_cake/claude-studio')).toBe(
      '-Users-mac-Documents-web-cake-claude-studio',
    );
  });
});

describe('parseTranscript', () => {
  it('reads both content shapes', () => {
    // `user` lines carry a bare string; `assistant` lines carry blocks.
    const messages = parseTranscript([userLine('What broke?'), assistantLine('The parser.')]);

    expect(messages).toEqual([
      { role: 'user', text: 'What broke?', timestamp: Date.parse('2026-08-01T10:00:00.000Z') },
      { role: 'assistant', text: 'The parser.', timestamp: Date.parse('2026-08-01T10:00:05.000Z') },
    ]);
  });

  /**
   * The whole reason this file is written defensively. A CLI upgrade that adds
   * a line type, or a half-flushed final line, must cost the reader that line
   * and nothing else.
   */
  it('skips what it cannot understand rather than failing', () => {
    const messages = parseTranscript([
      '{"type":"queue-operation","operation":"enqueue"}',
      'not json at all',
      '{"type":"some-future-thing","payload":{}}',
      '',
      '42',
      'null',
      '{"type":"user","message":null}',
      userLine('Still here'),
      '{"type":"assistant","message":{"content":[{"type":"text",', // truncated write
    ]);

    expect(messages).toEqual([
      { role: 'user', text: 'Still here', timestamp: Date.parse('2026-08-01T10:00:00.000Z') },
    ]);
  });

  it('drops reasoning and tool calls, which were not addressed to the user', () => {
    const line = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-08-01T10:00:00.000Z',
      message: {
        content: [
          { type: 'thinking', thinking: 'I should grep first' },
          { type: 'text', text: 'Here is what I found.' },
          { type: 'tool_use', name: 'Grep', input: {} },
        ],
      },
    });

    expect(parseTranscript([line])).toEqual([
      {
        role: 'assistant',
        text: 'Here is what I found.',
        timestamp: Date.parse('2026-08-01T10:00:00.000Z'),
      },
    ]);
  });

  it('drops subagent and meta lines', () => {
    const messages = parseTranscript([
      userLine('A subagent turn', '2026-08-01T10:00:00.000Z', { isSidechain: true }),
      userLine('A meta turn', '2026-08-01T10:00:01.000Z', { isMeta: true }),
      userLine('The real turn'),
    ]);

    expect(messages.map((message) => message.text)).toEqual(['The real turn']);
  });

  /**
   * A `/clear` in the terminal is recorded as a user turn whose content is an
   * XML wrapper. Left in, it becomes the conversation's title.
   */
  it('drops the wrappers around text the user did not type', () => {
    const messages = parseTranscript([
      userLine('<command-name>/clear</command-name>\n<command-message>clear</command-message>'),
      userLine('<local-command-caveat>Caveat: the messages below…</local-command-caveat>'),
      userLine('Genuinely typed'),
    ]);

    expect(messages.map((message) => message.text)).toEqual(['Genuinely typed']);
  });

  it('survives a timestamp it cannot read', () => {
    const messages = parseTranscript([userLine('Hello', 'not-a-date')]);

    expect(messages).toEqual([{ role: 'user', text: 'Hello', timestamp: 0 }]);
  });
});

describe('transcriptTitle', () => {
  it('names a chat after the first thing the user asked, on one line', () => {
    const messages = parseTranscript([
      userLine('Why does\n  the build   fail?'),
      assistantLine('Because of the types.'),
    ]);

    expect(transcriptTitle(messages)).toBe('Why does the build fail?');
  });

  it('truncates rather than letting one question fill the panel', () => {
    const title = transcriptTitle([{ role: 'user', text: 'x'.repeat(200), timestamp: 1 }]);

    expect(title).toHaveLength(60);
    expect(title?.endsWith('…')).toBe(true);
  });

  it('has no title when nothing survived parsing', () => {
    expect(transcriptTitle([])).toBeUndefined();
  });
});

describe('lastActivity', () => {
  it('is the newest timestamp, whatever order they arrived in', () => {
    expect(
      lastActivity([
        { role: 'user', text: 'a', timestamp: 30 },
        { role: 'assistant', text: 'b', timestamp: 10 },
      ]),
    ).toBe(30);
  });

  it('is absent when no message carried a usable time', () => {
    expect(lastActivity([{ role: 'user', text: 'a', timestamp: 0 }])).toBeUndefined();
  });
});
