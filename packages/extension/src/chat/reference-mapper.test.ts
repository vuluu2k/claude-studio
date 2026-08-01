import { describe, expect, it } from 'vitest';

import { mapReference } from './reference-mapper.js';

describe('mapReference', () => {
  it('maps an attached file to a reference item at full confidence', () => {
    const item = mapReference({
      kind: 'file',
      id: 'vscode.file',
      path: 'src/a.ts',
      text: 'const a = 1;',
    });

    expect(item).toMatchObject({
      kind: 'reference',
      label: 'src/a.ts',
      content: 'const a = 1;',
      path: 'src/a.ts',
      baseScore: 1,
    });
  });

  it('labels a range reference with its line numbers, one-based', () => {
    const item = mapReference({
      kind: 'range',
      id: 'vscode.selection',
      path: 'src/a.ts',
      startLine: 4,
      endLine: 9,
      text: 'body',
    });

    expect(item?.label).toBe('src/a.ts:5-10');
  });

  it('drops an unsupported reference rather than sending its shape to the model', () => {
    expect(
      mapReference({ kind: 'unsupported', id: 'some.ext', description: 'opaque' }),
    ).toBeUndefined();
  });

  it('drops an empty file rather than spending budget on nothing', () => {
    expect(mapReference({ kind: 'file', id: 'x', path: 'src/empty.ts', text: '' })).toBeUndefined();
  });

  it('gives two references to the same file distinct ids', () => {
    const whole = mapReference({ kind: 'file', id: 'v', path: 'src/a.ts', text: 'A' });
    const part = mapReference({
      kind: 'range',
      id: 'v',
      path: 'src/a.ts',
      startLine: 0,
      endLine: 2,
      text: 'A',
    });

    expect(whole?.id).not.toBe(part?.id);
  });
});
