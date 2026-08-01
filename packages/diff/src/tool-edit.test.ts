import { describe, expect, it } from 'vitest';

import { toProposedEdit } from './tool-edit.js';

describe('toProposedEdit', () => {
  it('reads an Edit tool input, which carries the diff already structured', () => {
    const edit = toProposedEdit('tu_1', 'Edit', {
      file_path: '/repo/probe.txt',
      old_string: 'the value is alpha',
      new_string: 'the value is beta',
      replace_all: false,
    });

    expect(edit).toEqual({
      toolUseId: 'tu_1',
      tool: 'Edit',
      path: '/repo/probe.txt',
      oldText: 'the value is alpha',
      newText: 'the value is beta',
      replaceAll: false,
    });
  });

  it('reads a Write tool input, whose content is the whole file', () => {
    const edit = toProposedEdit('tu_2', 'Write', {
      file_path: '/repo/new.ts',
      content: 'export const a = 1;\n',
    });

    expect(edit).toMatchObject({
      tool: 'Write',
      path: '/repo/new.ts',
      oldText: '',
      newText: 'export const a = 1;\n',
      replaceAll: true,
    });
  });

  it('watches Write as well as Edit, because dontAsk made the model reach for Write', () => {
    expect(toProposedEdit('tu', 'Write', { file_path: '/a', content: 'x' })).toBeDefined();
  });

  it('ignores tools that do not change a file', () => {
    expect(toProposedEdit('tu_3', 'Read', { file_path: '/repo/a.ts' })).toBeUndefined();
    expect(toProposedEdit('tu_4', 'Bash', { command: 'ls' })).toBeUndefined();
  });

  it('returns undefined for malformed input rather than throwing', () => {
    expect(toProposedEdit('tu_5', 'Edit', null)).toBeUndefined();
    expect(toProposedEdit('tu_6', 'Edit', { file_path: 42 })).toBeUndefined();
    expect(toProposedEdit('tu_7', 'Edit', { old_string: 'a', new_string: 'b' })).toBeUndefined();
  });

  it('defaults replace_all to false when the CLI omits it', () => {
    const edit = toProposedEdit('tu_8', 'Edit', {
      file_path: '/a',
      old_string: 'a',
      new_string: 'b',
    });

    expect(edit?.replaceAll).toBe(false);
  });
});
