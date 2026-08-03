import { describe, expect, it } from 'vitest';

import { appendMentions, mentionsForDrop, parseUriList, pathFromFileUri } from './dropped-files.js';

describe('parseUriList', () => {
  it('reads one URI per line and drops the comments', () => {
    expect(parseUriList('# a comment\nfile:///a.ts\r\nfile:///b.ts\n\n')).toEqual([
      'file:///a.ts',
      'file:///b.ts',
    ]);
  });
});

describe('pathFromFileUri', () => {
  it('relativises a path inside the workspace', () => {
    expect(pathFromFileUri('file:///repo/src/a.ts', '/repo')).toBe('src/a.ts');
  });

  it('keeps the absolute path for a file outside the workspace', () => {
    expect(pathFromFileUri('file:///elsewhere/a.ts', '/repo')).toBe('/elsewhere/a.ts');
  });

  it('decodes escapes, because real projects have spaces in directory names', () => {
    expect(pathFromFileUri('file:///repo/my%20folder/a.ts', '/repo')).toBe('my folder/a.ts');
  });

  it('tolerates a workspace root with a trailing slash', () => {
    expect(pathFromFileUri('file:///repo/src/a.ts', '/repo/')).toBe('src/a.ts');
  });

  it('ignores anything that is not a file URI', () => {
    expect(pathFromFileUri('https://example.com/a.ts', '/repo')).toBeUndefined();
  });

  it('ignores a malformed escape rather than mentioning the wrong path', () => {
    expect(pathFromFileUri('file:///repo/%zz', '/repo')).toBeUndefined();
  });
});

describe('mentionsForDrop', () => {
  it('keeps drag order and drops duplicates within the drop', () => {
    const list = 'file:///repo/a.ts\nfile:///repo/b.ts\nfile:///repo/a.ts';

    expect(mentionsForDrop(list, '/repo', '')).toEqual(['a.ts', 'b.ts']);
  });

  it('skips a file the draft already mentions', () => {
    expect(mentionsForDrop('file:///repo/a.ts\nfile:///repo/b.ts', '/repo', 'fix @a.ts')).toEqual([
      'b.ts',
    ]);
  });

  it('returns nothing for an empty list', () => {
    expect(mentionsForDrop('', '/repo', '')).toEqual([]);
  });
});

describe('appendMentions', () => {
  it('leaves one space between the draft and the mentions', () => {
    expect(appendMentions('fix this', ['a.ts', 'b.ts'])).toBe('fix this @a.ts @b.ts ');
  });

  it('does not open with a space when the draft is empty', () => {
    expect(appendMentions('', ['a.ts'])).toBe('@a.ts ');
  });

  it('collapses trailing whitespace rather than adding to it', () => {
    expect(appendMentions('fix this   ', ['a.ts'])).toBe('fix this @a.ts ');
  });

  it('returns the draft untouched when nothing was dropped', () => {
    expect(appendMentions('fix this', [])).toBe('fix this');
  });
});
