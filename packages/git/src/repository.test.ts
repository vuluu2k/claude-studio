import { FakeProcessRunner } from '@claude-studio/core';
import { describe, expect, it } from 'vitest';

import { changedFiles, commit, currentBranch, stagedDiff } from './repository.js';

describe('currentBranch', () => {
  it('reads the branch name', async () => {
    const runner = new FakeProcessRunner();

    const result = currentBranch(runner, '/repo');
    runner.lastHandle.emitStdout('main\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await result).toBe('main');
    expect(runner.lastHandle.spec.args).toEqual(['rev-parse', '--abbrev-ref', 'HEAD']);
  });

  it('returns undefined outside a repository instead of throwing', async () => {
    const runner = new FakeProcessRunner();

    const result = currentBranch(runner, '/tmp');
    runner.lastHandle.emitStderr('fatal: not a git repository');
    runner.lastHandle.emitExit({ code: 128, signal: null });

    expect(await result).toBeUndefined();
  });
});

describe('changedFiles', () => {
  it('parses porcelain output into files', async () => {
    const runner = new FakeProcessRunner();

    const result = changedFiles(runner, '/repo');
    runner.lastHandle.emitStdout('M  src/a.ts\n?? scratch.txt\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await result).toHaveLength(2);
    expect(runner.lastHandle.spec.args).toEqual(['status', '--porcelain=v1']);
  });
});

describe('stagedDiff', () => {
  it('asks only for what is staged', async () => {
    const runner = new FakeProcessRunner();

    const result = stagedDiff(runner, '/repo');
    runner.lastHandle.emitStdout('diff --git a/a b/a\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    await result;
    expect(runner.lastHandle.spec.args).toContain('--cached');
  });
});

describe('commit', () => {
  it('commits with the given message', async () => {
    const runner = new FakeProcessRunner();

    const result = commit(runner, '/repo', { message: 'feat: x', confirmedByUser: true });
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await result).toBe(true);
    expect(runner.lastHandle.spec.args).toEqual(['commit', '-m', 'feat: x']);
  });

  it('refuses an empty message without spawning git at all', async () => {
    const runner = new FakeProcessRunner();

    expect(await commit(runner, '/repo', { message: '   ', confirmedByUser: true })).toBe(false);
    expect(runner.handles).toHaveLength(0);
  });

  it('reports failure rather than claiming a commit that did not happen', async () => {
    const runner = new FakeProcessRunner();

    const result = commit(runner, '/repo', { message: 'feat: x', confirmedByUser: true });
    runner.lastHandle.emitExit({ code: 1, signal: null });

    expect(await result).toBe(false);
  });
});
