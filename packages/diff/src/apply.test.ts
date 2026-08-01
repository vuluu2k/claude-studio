import { describe, expect, it } from 'vitest';

import { locateEdit, applyEditToText } from './apply.js';
import { type ProposedEdit } from './types.js';

function edit(overrides: Partial<ProposedEdit> = {}): ProposedEdit {
  return {
    toolUseId: 'tu',
    tool: 'Edit',
    path: '/repo/a.ts',
    oldText: 'beta',
    newText: 'gamma',
    replaceAll: false,
    ...overrides,
  };
}

describe('locateEdit', () => {
  it('finds the offset of the text the edit replaces', () => {
    expect(locateEdit('alpha beta delta', edit())).toEqual([{ start: 6, end: 10 }]);
  });

  it('finds every occurrence when the edit replaces all', () => {
    const found = locateEdit('beta and beta', edit({ replaceAll: true }));

    expect(found).toEqual([
      { start: 0, end: 4 },
      { start: 9, end: 13 },
    ]);
  });

  it('finds only the first occurrence when the edit does not replace all', () => {
    expect(locateEdit('beta and beta', edit())).toHaveLength(1);
  });

  it('finds nothing when the file has moved on since the edit was proposed', () => {
    expect(locateEdit('nothing matching here', edit())).toEqual([]);
  });

  it('treats a Write as replacing the whole document', () => {
    const whole = edit({ tool: 'Write', oldText: '', newText: 'new contents', replaceAll: true });

    expect(locateEdit('anything at all', whole)).toEqual([{ start: 0, end: 15 }]);
  });
});

describe('applyEditToText', () => {
  it('replaces the first occurrence', () => {
    expect(applyEditToText('alpha beta delta', edit())).toBe('alpha gamma delta');
  });

  it('replaces every occurrence when asked', () => {
    expect(applyEditToText('beta and beta', edit({ replaceAll: true }))).toBe('gamma and gamma');
  });

  it('returns undefined rather than guessing when the text no longer matches', () => {
    expect(applyEditToText('unrelated', edit())).toBeUndefined();
  });

  it('replaces the whole document for a Write', () => {
    const whole = edit({ tool: 'Write', oldText: '', newText: 'fresh', replaceAll: true });

    expect(applyEditToText('stale', whole)).toBe('fresh');
  });
});
