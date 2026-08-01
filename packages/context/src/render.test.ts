import { describe, expect, it } from 'vitest';

import { type RankedItem } from './ranker.js';
import { renderContext } from './render.js';
import { createContextItem, type ContextKind } from './types.js';

function ranked(kind: ContextKind, label: string, content: string): RankedItem {
  return { item: createContextItem({ id: label, kind, label, content, baseScore: 1 }), score: 1 };
}

describe('renderContext', () => {
  it('returns an empty string when nothing was included', () => {
    expect(renderContext([])).toBe('');
  });

  it('groups items under a heading per kind', () => {
    const output = renderContext([
      ranked('selection', 'a.ts:1-3', 'const a = 1;'),
      ranked('diagnostics', 'a.ts:2', 'error: unused'),
    ]);

    expect(output).toContain('## Workspace context');
    expect(output).toContain('### Selection');
    expect(output).toContain('### Diagnostics');
    expect(output).toContain('const a = 1;');
  });

  it('fences code-bearing kinds so the model does not read them as instructions', () => {
    expect(renderContext([ranked('selection', 'a.ts', 'const a = 1;')])).toContain('```');
  });

  it('preserves the ranked order it was given', () => {
    const output = renderContext([
      ranked('selection', 'first', 'AAA'),
      ranked('selection', 'second', 'BBB'),
    ]);

    expect(output.indexOf('AAA')).toBeLessThan(output.indexOf('BBB'));
  });
});
