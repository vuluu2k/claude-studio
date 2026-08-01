import { describe, expect, it } from 'vitest';

import { type EditorFacade } from '../vscode-facade.js';
import { ActiveFileSource } from './active-file-source.js';
import { DiagnosticsSource } from './diagnostics-source.js';
import { OpenEditorsSource } from './open-editors-source.js';
import { SelectionSource } from './selection-source.js';

const signal = new AbortController().signal;

function facade(overrides: Partial<EditorFacade> = {}): EditorFacade {
  return {
    activeDocument: () => undefined,
    activeSelection: () => undefined,
    visibleDocuments: () => [],
    diagnostics: () => [],
    workspaceRoot: () => '/repo',
    ...overrides,
  };
}

describe('SelectionSource', () => {
  it('produces one item for a non-empty selection', async () => {
    const source = new SelectionSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'full',
          lineCount: 10,
        }),
        activeSelection: () => ({ startLine: 2, endLine: 4, text: 'const a = 1;', isEmpty: false }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item).toMatchObject({
      kind: 'selection',
      label: 'src/a.ts:3-5',
      content: 'const a = 1;',
    });
  });

  it('produces nothing when the selection is empty', async () => {
    const source = new SelectionSource(
      facade({ activeSelection: () => ({ startLine: 0, endLine: 0, text: '', isEmpty: true }) }),
    );

    expect(await source.collect(signal)).toEqual([]);
  });

  it('produces nothing when no editor is open', async () => {
    expect(await new SelectionSource(facade()).collect(signal)).toEqual([]);
  });
});

describe('ActiveFileSource', () => {
  it('includes the whole file when it is small', async () => {
    const source = new ActiveFileSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'small file',
          lineCount: 1,
        }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item?.content).toBe('small file');
    expect(item?.baseScore).toBe(1);
  });

  it('truncates a large file and lowers its confidence', async () => {
    const source = new ActiveFileSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/big.ts',
          languageId: 'typescript',
          text: 'x'.repeat(50_000),
          lineCount: 2000,
        }),
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content.length).toBeLessThan(50_000);
    expect(item!.content).toContain('truncated');
    expect(item!.baseScore).toBeLessThan(1);
  });
});

describe('DiagnosticsSource', () => {
  it('reports errors above warnings and caps the count', async () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      relativePath: 'src/a.ts',
      line: index,
      severity: 'warning' as const,
      message: `w${String(index)}`,
    }));
    const source = new DiagnosticsSource(
      facade({
        diagnostics: () => [
          ...many,
          { relativePath: 'src/a.ts', line: 99, severity: 'error', message: 'boom' },
        ],
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content.split('\n')[0]).toContain('boom');
    expect(item!.content.split('\n').length).toBeLessThanOrEqual(20);
  });

  it('produces nothing when the workspace is clean', async () => {
    expect(await new DiagnosticsSource(facade()).collect(signal)).toEqual([]);
  });
});

describe('OpenEditorsSource', () => {
  it('lists other visible files without their full contents', async () => {
    const source = new OpenEditorsSource(
      facade({
        activeDocument: () => ({
          relativePath: 'src/a.ts',
          languageId: 'typescript',
          text: 'a',
          lineCount: 1,
        }),
        visibleDocuments: () => [
          { relativePath: 'src/a.ts', languageId: 'typescript', text: 'a', lineCount: 1 },
          { relativePath: 'src/b.ts', languageId: 'typescript', text: 'b', lineCount: 1 },
        ],
      }),
    );

    const [item] = await source.collect(signal);

    expect(item!.content).toContain('src/b.ts');
    expect(item!.content).not.toContain('src/a.ts');
  });
});
