/**
 * A small markdown tokenizer for model output.
 *
 * Deliberately not a library and deliberately not HTML. The text here comes
 * from a language model and is rendered inside a webview with a strict CSP, so
 * the renderer emits React elements from these tokens rather than setting
 * innerHTML. Nothing the model writes can become markup.
 *
 * The subset is chosen from what Claude actually produces: fenced code, inline
 * code, bold, headings, and lists. Anything unrecognised stays as text — an
 * answer rendered plainly is a much smaller failure than one mangled by a
 * half-supported feature.
 */

export interface CodeToken {
  readonly kind: 'code';
  readonly language: string;
  readonly text: string;
}

export interface HeadingToken {
  readonly kind: 'heading';
  readonly level: 1 | 2 | 3;
  readonly spans: readonly Span[];
}

export interface ListToken {
  readonly kind: 'list';
  readonly ordered: boolean;
  readonly items: readonly (readonly Span[])[];
}

export interface ParagraphToken {
  readonly kind: 'paragraph';
  readonly spans: readonly Span[];
}

export type Block = CodeToken | HeadingToken | ListToken | ParagraphToken;

export interface Span {
  readonly kind: 'text' | 'code' | 'strong';
  readonly text: string;
}

const FENCE = /^```(\w*)\s*$/;
// Accepts all six markdown levels and clamps to three. A sidebar needs three
// visual sizes; refusing the deeper ones would render "#####" as literal text.
const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

/** Splits a line into text, `code` and **strong** runs. */
export function parseInline(line: string): Span[] {
  const spans: Span[] = [];
  // One pass, alternating between the two delimiters that matter. Ordered so a
  // backtick wins: `**not bold**` inside code must stay literal.
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;

  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    if (match.index > last) {
      spans.push({ kind: 'text', text: line.slice(last, match.index) });
    }
    const code = match[1];
    const strong = match[2];
    if (code !== undefined) {
      spans.push({ kind: 'code', text: code });
    } else if (strong !== undefined) {
      spans.push({ kind: 'strong', text: strong });
    }
    last = match.index + match[0].length;
  }

  if (last < line.length) {
    spans.push({ kind: 'text', text: line.slice(last) });
  }
  return spans.length === 0 ? [{ kind: 'text', text: line }] : spans;
}

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.split('\n');
  let index = 0;

  const flushParagraph = (buffer: string[]): void => {
    const text = buffer.join('\n').trim();
    if (text !== '') {
      blocks.push({ kind: 'paragraph', spans: parseInline(text) });
    }
    buffer.length = 0;
  };

  const paragraph: string[] = [];

  while (index < lines.length) {
    const line = lines[index] ?? '';

    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph(paragraph);
      const language = fence[1] ?? '';
      const body: string[] = [];
      index += 1;
      // An unterminated fence runs to the end rather than swallowing the rest
      // as prose: a streaming answer is unterminated most of the time.
      while (index < lines.length && !FENCE.test(lines[index] ?? '')) {
        body.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push({ kind: 'code', language, text: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph(paragraph);
      blocks.push({
        kind: 'heading',
        level: Math.min((heading[1] ?? '#').length, 3) as 1 | 2 | 3,
        spans: parseInline(heading[2] ?? ''),
      });
      index += 1;
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (bullet || numbered) {
      flushParagraph(paragraph);
      const ordered = numbered !== null && bullet === null;
      const items: Span[][] = [];
      while (index < lines.length) {
        const current = lines[index] ?? '';
        const match = ordered ? NUMBERED.exec(current) : BULLET.exec(current);
        if (!match) {
          break;
        }
        items.push(parseInline(match[1] ?? ''));
        index += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    if (line.trim() === '') {
      flushParagraph(paragraph);
    } else {
      paragraph.push(line);
    }
    index += 1;
  }

  flushParagraph(paragraph);
  return blocks;
}
