import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  type PromptAttachment,
} from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import {
  admitAttachments,
  describeRejection,
  parseMentions,
  removeMention,
  type CandidateAttachment,
} from './attachments.js';

const candidate = (overrides: Partial<CandidateAttachment> = {}): CandidateAttachment => ({
  id: 'a1',
  name: 'shot.png',
  mediaType: 'image/png',
  data: 'aaaa',
  ...overrides,
});

const attached = (id: string): PromptAttachment => ({
  id,
  name: `${id}.png`,
  mediaType: 'image/png',
  data: 'aa',
});

describe('parseMentions', () => {
  it('finds a mention and where it sits', () => {
    const [mention] = parseMentions('fix @src/a.ts please');

    expect(mention).toMatchObject({ path: 'src/a.ts', start: 4, end: 13, isFolder: false });
    expect('fix @src/a.ts please'.slice(mention?.start ?? 0, mention?.end ?? 0)).toBe('@src/a.ts');
  });

  it('reads a trailing slash as a folder', () => {
    expect(parseMentions('look in @src/engine/')[0]?.isFolder).toBe(true);
  });

  it('finds a mention at the very start of the draft', () => {
    // The pattern consumes the preceding whitespace, and there is none here —
    // measuring the offset from the wrong end put `start` at -1.
    expect(parseMentions('@a.ts is broken')[0]).toMatchObject({ path: 'a.ts', start: 0, end: 5 });
  });

  it('stops at punctuation that ends a sentence rather than a path', () => {
    expect(parseMentions('see @src/a.ts, then @src/b.ts.').map((m) => m.path)).toEqual([
      'src/a.ts',
      'src/b.ts.',
    ]);
  });

  it('does not read an email address as a mention', () => {
    expect(parseMentions('mail me@example.com about it')).toEqual([]);
  });

  it('finds every mention, including repeats of the same path', () => {
    const mentions = parseMentions('@a.ts and @a.ts');

    expect(mentions).toHaveLength(2);
    expect(mentions[0]?.start).not.toBe(mentions[1]?.start);
  });
});

describe('removeMention', () => {
  it('takes the mention and the space in front of it', () => {
    const draft = 'fix @src/a.ts please';
    const [mention] = parseMentions(draft);

    expect(removeMention(draft, mention!)).toBe('fix please');
  });

  it('removes only the mention that was clicked, not its twin', () => {
    const draft = '@a.ts and @a.ts';
    const mentions = parseMentions(draft);

    expect(removeMention(draft, mentions[1]!)).toBe('@a.ts and');
  });

  it('leaves a mention at the start of the draft without eating anything before it', () => {
    const draft = '@a.ts is broken';

    expect(removeMention(draft, parseMentions(draft)[0]!)).toBe(' is broken');
  });
});

describe('admitAttachments', () => {
  it('accepts an image of a supported type', () => {
    const { accepted, rejected } = admitAttachments([], [candidate()]);

    expect(accepted).toHaveLength(1);
    expect(rejected).toEqual([]);
  });

  it('refuses a type the model cannot read', () => {
    // Clipboard payloads sometimes arrive with no type at all, which must be
    // refused rather than guessed at.
    const { accepted, rejected } = admitAttachments(
      [],
      [candidate({ mediaType: 'application/pdf' }), candidate({ id: 'a2', mediaType: '' })],
    );

    expect(accepted).toEqual([]);
    expect(rejected.map((entry) => entry.reason)).toEqual(['type', 'type']);
  });

  it('refuses an image over the documented per-image limit', () => {
    const { accepted, rejected } = admitAttachments(
      [],
      [candidate({ data: 'x'.repeat(MAX_ATTACHMENT_BYTES + 1) })],
    );

    expect(accepted).toEqual([]);
    expect(rejected[0]?.reason).toBe('size');
  });

  it('counts what is already attached against the cap', () => {
    const existing = Array.from({ length: MAX_ATTACHMENTS }, (_value, index) =>
      attached(`e${String(index)}`),
    );

    const { accepted, rejected } = admitAttachments(existing, [candidate()]);

    expect(accepted).toEqual([]);
    expect(rejected[0]?.reason).toBe('count');
  });

  it('counts the ones admitted in the same batch', () => {
    // Nineteen already there plus two pasted at once is twenty-one, and the
    // second of the two is the one that has to be turned away.
    const existing = Array.from({ length: MAX_ATTACHMENTS - 1 }, (_value, index) =>
      attached(`e${String(index)}`),
    );

    const { accepted, rejected } = admitAttachments(existing, [
      candidate({ id: 'a1' }),
      candidate({ id: 'a2' }),
    ]);

    expect(accepted.map((entry) => entry.id)).toEqual(['a1']);
    expect(rejected[0]).toMatchObject({ reason: 'count' });
  });

  it('keeps the good ones when one of a batch is refused', () => {
    const { accepted, rejected } = admitAttachments(
      [],
      [candidate({ id: 'a1' }), candidate({ id: 'a2', mediaType: 'text/plain' })],
    );

    expect(accepted.map((entry) => entry.id)).toEqual(['a1']);
    expect(rejected).toHaveLength(1);
  });
});

describe('describeRejection', () => {
  it('names the file and says what to do about the type', () => {
    const message = describeRejection({ reason: 'type', name: 'notes.pdf' });

    expect(message).toContain('notes.pdf');
    expect(message).toContain('png');
  });

  it('reports the size it saw and the limit it hit', () => {
    const message = describeRejection({ reason: 'size', name: 'big.png', bytes: 12 * 1024 * 1024 });

    expect(message).toContain('12.0 MB');
    expect(message).toContain('10.0 MB');
  });
});
