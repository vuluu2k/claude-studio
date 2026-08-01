import { describe, expect, it } from 'vitest';

import { parseInline, parseMarkdown } from './markdown.js';

describe('parseInline', () => {
  it('keeps plain text as one span', () => {
    expect(parseInline('just words')).toEqual([{ kind: 'text', text: 'just words' }]);
  });

  it('extracts inline code', () => {
    expect(parseInline('call `run()` now')).toEqual([
      { kind: 'text', text: 'call ' },
      { kind: 'code', text: 'run()' },
      { kind: 'text', text: ' now' },
    ]);
  });

  it('extracts bold', () => {
    expect(parseInline('this is **important**')).toEqual([
      { kind: 'text', text: 'this is ' },
      { kind: 'strong', text: 'important' },
    ]);
  });

  it('leaves asterisks inside code literal', () => {
    // The trap: `**not bold**` must stay code, not become bold.
    expect(parseInline('`**not bold**`')).toEqual([{ kind: 'code', text: '**not bold**' }]);
  });

  it('leaves an unclosed backtick as ordinary text', () => {
    expect(parseInline('a ` dangling tick')).toEqual([{ kind: 'text', text: 'a ` dangling tick' }]);
  });
});

describe('parseMarkdown', () => {
  it('reads a fenced code block with its language', () => {
    const blocks = parseMarkdown('```ts\nconst a = 1;\n```');

    expect(blocks).toEqual([{ kind: 'code', language: 'ts', text: 'const a = 1;' }]);
  });

  it('reads a fence with no language', () => {
    expect(parseMarkdown('```\nplain\n```')[0]).toMatchObject({ language: '', text: 'plain' });
  });

  it('treats an unterminated fence as code to the end', () => {
    // A streaming answer is unterminated most of the time; swallowing the rest
    // as prose would make every partial reply look broken.
    const blocks = parseMarkdown('```ts\nconst a = 1;');

    expect(blocks).toEqual([{ kind: 'code', language: 'ts', text: 'const a = 1;' }]);
  });

  it('reads headings up to level three', () => {
    expect(parseMarkdown('### Deep')[0]).toMatchObject({ kind: 'heading', level: 3 });
    expect(parseMarkdown('##### Deeper')[0]).toMatchObject({ level: 3 });
  });

  it('reads a bullet list as one block', () => {
    const blocks = parseMarkdown('- one\n- two');

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'list', ordered: false });
  });

  it('reads a numbered list and marks it ordered', () => {
    expect(parseMarkdown('1. first\n2. second')[0]).toMatchObject({ kind: 'list', ordered: true });
  });

  it('separates paragraphs on blank lines', () => {
    const blocks = parseMarkdown('first para\n\nsecond para');

    expect(blocks).toHaveLength(2);
    expect(blocks.every((block) => block.kind === 'paragraph')).toBe(true);
  });

  it('keeps a soft-wrapped paragraph together', () => {
    expect(parseMarkdown('one line\nstill the same para')).toHaveLength(1);
  });

  it('handles a realistic answer with prose, code and a list', () => {
    const blocks = parseMarkdown(
      ['Here is the fix:', '', '```ts', 'const a = 1;', '```', '', '- run it', '- ship it'].join(
        '\n',
      ),
    );

    expect(blocks.map((block) => block.kind)).toEqual(['paragraph', 'code', 'list']);
  });

  it('returns nothing for empty input', () => {
    expect(parseMarkdown('')).toEqual([]);
  });

  it('does not treat a hyphen inside a sentence as a list', () => {
    expect(parseMarkdown('well - actually no')[0]?.kind).toBe('paragraph');
  });
});
