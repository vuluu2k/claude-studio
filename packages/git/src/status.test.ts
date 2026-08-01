import { describe, expect, it } from 'vitest';

import { parsePorcelain, summariseForCommitMessage } from './status.js';

describe('parsePorcelain', () => {
  it('reads a staged modification', () => {
    expect(parsePorcelain('M  src/a.ts\n')).toEqual([
      { path: 'src/a.ts', staged: true, unstaged: false, status: 'modified' },
    ]);
  });

  it('reads an unstaged modification', () => {
    expect(parsePorcelain(' M src/a.ts\n')).toEqual([
      { path: 'src/a.ts', staged: false, unstaged: true, status: 'modified' },
    ]);
  });

  it('reads a file that is both staged and further modified', () => {
    const [file] = parsePorcelain('MM src/a.ts\n');

    expect(file).toMatchObject({ staged: true, unstaged: true });
  });

  it('reads additions, deletions and renames', () => {
    expect(parsePorcelain('A  new.ts\nD  gone.ts\nR  old.ts -> new-name.ts\n')).toEqual([
      { path: 'new.ts', staged: true, unstaged: false, status: 'added' },
      { path: 'gone.ts', staged: true, unstaged: false, status: 'deleted' },
      { path: 'new-name.ts', staged: true, unstaged: false, status: 'renamed' },
    ]);
  });

  it('reads an untracked file', () => {
    expect(parsePorcelain('?? scratch.txt\n')).toEqual([
      { path: 'scratch.txt', staged: false, unstaged: true, status: 'untracked' },
    ]);
  });

  it('keeps paths containing spaces intact', () => {
    expect(parsePorcelain('M  src/my file.ts\n')[0]?.path).toBe('src/my file.ts');
  });

  it('returns nothing for a clean tree', () => {
    expect(parsePorcelain('')).toEqual([]);
  });

  it('skips a malformed line rather than throwing', () => {
    expect(parsePorcelain('x\nM  ok.ts\n')).toHaveLength(1);
  });
});

describe('summariseForCommitMessage', () => {
  it('lists only staged files, because only those would be committed', () => {
    const summary = summariseForCommitMessage(parsePorcelain('M  staged.ts\n M unstaged.ts\n'));

    expect(summary).toContain('staged.ts');
    expect(summary).not.toContain('unstaged.ts');
  });

  it('returns an empty string when nothing is staged', () => {
    expect(summariseForCommitMessage(parsePorcelain(' M unstaged.ts\n'))).toBe('');
  });
});
