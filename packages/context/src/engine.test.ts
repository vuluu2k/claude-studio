import { FakeClock, createDeferred, nullLogger } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { ContextEngine } from './engine.js';
import { type IContextSource } from './source.js';
import { createContextItem, type ContextItem, type ContextKind } from './types.js';

function source(kind: ContextKind, items: ContextItem[]): IContextSource {
  return { kind, collect: () => Promise.resolve(items) };
}

function item(id: string, kind: ContextKind, content = 'x'.repeat(40)): ContextItem {
  return createContextItem({ id, kind, label: id, content, baseScore: 1 });
}

function engineWith(sources: readonly IContextSource[], sourceTimeoutMs = 1000): ContextEngine {
  return new ContextEngine({
    sources,
    clock: new FakeClock(),
    logger: nullLogger,
    sourceTimeoutMs,
  });
}

describe('ContextEngine', () => {
  it('collects from every source and renders the result', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection')]),
      source('diagnostics', [item('diag', 'diagnostics')]),
    ]);

    const result = await engine.collect();

    expect(result.included).toHaveLength(2);
    expect(result.text).toContain('## Workspace context');
    expect(result.failedSources).toEqual([]);
  });

  it('ranks the selection first in the rendered output', async () => {
    const engine = engineWith([
      source('open-editor', [item('other', 'open-editor', 'OTHER')]),
      source('selection', [item('sel', 'selection', 'SELECTED')]),
    ]);

    const result = await engine.collect();

    expect(result.text.indexOf('SELECTED')).toBeLessThan(result.text.indexOf('OTHER'));
  });

  it('drops items that do not fit the budget and reports them', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection', 'x'.repeat(400))]),
      source('open-editor', [item('big', 'open-editor', 'x'.repeat(4000))]),
    ]);

    const result = await engine.collect({ maxTokens: 200 });

    expect(result.included.map((entry) => entry.item.id)).toEqual(['sel']);
    expect(result.dropped.map((entry) => entry.item.id)).toEqual(['big']);
  });

  it('survives a source that throws, and names it', async () => {
    const engine = engineWith([
      source('selection', [item('sel', 'selection')]),
      { kind: 'git-diff', collect: () => Promise.reject(new Error('not a git repo')) },
    ]);

    const result = await engine.collect();

    expect(result.included).toHaveLength(1);
    expect(result.failedSources).toEqual(['git-diff']);
  });

  it('abandons a source that exceeds its deadline instead of stalling the prompt', async () => {
    const clock = new FakeClock();
    const never = createDeferred<ContextItem[]>();
    const engine = new ContextEngine({
      sources: [
        source('selection', [item('sel', 'selection')]),
        { kind: 'git-diff', collect: () => never.promise },
      ],
      clock,
      logger: nullLogger,
      sourceTimeoutMs: 500,
    });

    const collected = engine.collect();
    clock.advance(500);
    const result = await collected;

    expect(result.included.map((entry) => entry.item.id)).toEqual(['sel']);
    expect(result.failedSources).toEqual(['git-diff']);
  });

  it('returns an empty string when no source produced anything', async () => {
    const result = await engineWith([source('selection', [])]).collect();

    expect(result.text).toBe('');
    expect(result.tokensUsed).toBe(0);
  });
});
