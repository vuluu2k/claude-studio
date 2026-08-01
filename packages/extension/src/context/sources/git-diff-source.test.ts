import { FakeProcessRunner } from '@claude-studio/core';
import { describe, expect, it } from 'vitest';

import { GitDiffSource } from './git-diff-source.js';

const signal = new AbortController().signal;

describe('GitDiffSource', () => {
  it('runs git diff in the workspace root and returns the patch', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitStdout('diff --git a/a.ts b/a.ts\n+added line\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    const [item] = await collected;

    expect(runner.lastHandle.spec.args).toContain('diff');
    expect(runner.lastHandle.spec.cwd).toBe('/repo');
    expect(item).toMatchObject({ kind: 'git-diff' });
    expect(item!.content).toContain('+added line');
  });

  it('produces nothing when the tree is clean', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await collected).toEqual([]);
  });

  it('produces nothing outside a git repository instead of failing the prompt', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/tmp');

    const collected = source.collect(signal);
    runner.lastHandle.emitStderr('fatal: not a git repository');
    runner.lastHandle.emitExit({ code: 128, signal: null });

    expect(await collected).toEqual([]);
  });

  it('truncates a very large diff', async () => {
    const runner = new FakeProcessRunner();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(signal);
    runner.lastHandle.emitStdout('x'.repeat(40_000));
    runner.lastHandle.emitExit({ code: 0, signal: null });
    const [item] = await collected;

    expect(item!.content).toContain('truncated');
    expect(item!.content.length).toBeLessThan(40_000);
  });

  it('kills the child when the engine deadline aborts', async () => {
    const runner = new FakeProcessRunner();
    const controller = new AbortController();
    const source = new GitDiffSource(runner, '/repo');

    const collected = source.collect(controller.signal);
    controller.abort(new Error('deadline'));

    expect(await collected).toEqual([]);
    expect(runner.lastHandle.signals).toContain('SIGTERM');
  });
});
