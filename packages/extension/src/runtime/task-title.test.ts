import { describe, expect, it } from 'vitest';

import { deriveTaskTitle } from './task-title.js';

describe('deriveTaskTitle', () => {
  it('uses a short prompt verbatim', () => {
    expect(deriveTaskTitle('Explain the router')).toBe('Explain the router');
  });

  it('uses the first non-empty line of a multi-line prompt', () => {
    expect(deriveTaskTitle('\n\n  Refactor UserService  \nand its tests')).toBe(
      'Refactor UserService',
    );
  });

  it('truncates at a word boundary rather than mid-word', () => {
    const title = deriveTaskTitle(`${'word '.repeat(30)}end`);

    expect(title.length).toBeLessThanOrEqual(61);
    expect(title.endsWith('…')).toBe(true);
    expect(title).not.toMatch(/wo…$/);
  });

  it('falls back to a hard clip when there is no usable word boundary', () => {
    const title = deriveTaskTitle('x'.repeat(200));

    expect(title).toBe(`${'x'.repeat(60)}…`);
  });

  it('handles an empty prompt', () => {
    expect(deriveTaskTitle('   \n  ')).toBe('Untitled task');
  });
});
