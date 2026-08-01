import { describe, expect, it } from 'vitest';

import { applyTrigger, triggerAt } from './composer-trigger.js';

describe('triggerAt — slash commands', () => {
  it('offers commands when the prompt starts with a slash', () => {
    expect(triggerAt('/rev', 4)).toMatchObject({ kind: 'command', query: 'rev', start: 0 });
  });

  it('offers every command for a bare slash', () => {
    expect(triggerAt('/', 1)).toMatchObject({ kind: 'command', query: '' });
  });

  it('ignores a slash that is not at the start, because it is probably a path', () => {
    expect(triggerAt('look at src/a.ts', 16).kind).toBe('none');
  });

  it('stops offering once the command name is finished', () => {
    expect(triggerAt('/review the parser', 18).kind).toBe('none');
  });
});

describe('triggerAt — file mentions', () => {
  it('offers files after an @ that starts a word', () => {
    expect(triggerAt('look at @sto', 12)).toMatchObject({ kind: 'file', query: 'sto', start: 8 });
  });

  it('offers files for an @ at the very start', () => {
    expect(triggerAt('@sto', 4)).toMatchObject({ kind: 'file', start: 0 });
  });

  it('leaves an email address alone', () => {
    expect(triggerAt('mail me at a@b.com', 18).kind).toBe('none');
  });

  it('closes the picker once the user types a space', () => {
    expect(triggerAt('@store and then', 15).kind).toBe('none');
  });

  it('follows the caret rather than the end of the text', () => {
    // Caret sits inside the mention; the tail is not part of the query.
    expect(triggerAt('@sto and more', 4)).toMatchObject({ kind: 'file', query: 'sto' });
  });

  it('prefers the file picker when both could match', () => {
    expect(triggerAt('/plan @sto', 10).kind).toBe('file');
  });

  it('reports nothing for empty input', () => {
    expect(triggerAt('', 0).kind).toBe('none');
  });
});

describe('applyTrigger', () => {
  it('completes a command and leaves the caret room to type', () => {
    expect(applyTrigger('/rev', triggerAt('/rev', 4), 'review')).toBe('/review ');
  });

  it('completes a file mention in the middle of a sentence', () => {
    expect(applyTrigger('look at @sto', triggerAt('look at @sto', 12), 'src/store.ts')).toBe(
      'look at @src/store.ts ',
    );
  });

  it('keeps text that followed the mention', () => {
    const text = '@sto and more';
    expect(applyTrigger(text, triggerAt(text, 4), 'src/store.ts')).toBe('@src/store.ts and more');
  });

  it('does nothing when there is no trigger', () => {
    const text = 'plain text';
    expect(applyTrigger(text, triggerAt(text, 10), 'x')).toBe(text);
  });
});
