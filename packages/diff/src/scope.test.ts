import { describe, expect, it } from 'vitest';

import { isInsideWorkspace, partitionByScope } from './scope.js';
import { type ProposedEdit } from './types.js';

function edit(path: string): ProposedEdit {
  return { toolUseId: path, tool: 'Edit', path, oldText: 'a', newText: 'b', replaceAll: false };
}

describe('isInsideWorkspace', () => {
  it('accepts a file inside the workspace', () => {
    expect(isInsideWorkspace('/repo', '/repo/src/a.ts')).toBe(true);
  });

  it('accepts the workspace root itself', () => {
    expect(isInsideWorkspace('/repo', '/repo')).toBe(true);
  });

  it('rejects a sibling directory that merely shares a prefix', () => {
    // The trap a naive startsWith check falls into.
    expect(isInsideWorkspace('/repo', '/repo-secrets/a.ts')).toBe(false);
  });

  it('rejects a path that climbs out with ..', () => {
    expect(isInsideWorkspace('/repo', '/repo/../etc/passwd')).toBe(false);
  });

  it('rejects an unrelated absolute path', () => {
    expect(isInsideWorkspace('/repo', '/etc/hosts')).toBe(false);
  });

  it('rejects a relative path, because it cannot be checked without guessing', () => {
    expect(isInsideWorkspace('/repo', 'src/a.ts')).toBe(false);
  });

  it('normalises a redundant root', () => {
    expect(isInsideWorkspace('/repo/', '/repo/src/a.ts')).toBe(true);
  });

  it('rejects everything when there is no workspace at all', () => {
    expect(isInsideWorkspace(undefined, '/repo/src/a.ts')).toBe(false);
  });
});

describe('partitionByScope', () => {
  it('separates edits inside the workspace from those outside', () => {
    const { inside, outside } = partitionByScope('/repo', [
      edit('/repo/src/a.ts'),
      edit('/etc/hosts'),
      edit('/repo/src/b.ts'),
    ]);

    expect(inside.map((entry) => entry.path)).toEqual(['/repo/src/a.ts', '/repo/src/b.ts']);
    expect(outside.map((entry) => entry.path)).toEqual(['/etc/hosts']);
  });

  it('treats every edit as outside when there is no workspace', () => {
    const { inside, outside } = partitionByScope(undefined, [edit('/repo/src/a.ts')]);

    expect(inside).toEqual([]);
    expect(outside).toHaveLength(1);
  });

  it('handles an empty proposal set', () => {
    expect(partitionByScope('/repo', [])).toEqual({ inside: [], outside: [] });
  });
});
