import { FakeProcessRunner } from '@claude-studio/core';
import { describe, expect, it } from 'vitest';

import { createCheckpoint, restoreFromCheckpoint } from './checkpoint.js';

describe('createCheckpoint', () => {
  it('creates a commit object without touching the working tree', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/repo');
    runner.lastHandle.emitStdout('9f2c1ab0000000000000000000000000000000aa\n');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await created).toBe('9f2c1ab0000000000000000000000000000000aa');
    expect(runner.lastHandle.spec.args).toEqual(['stash', 'create']);
    expect(runner.lastHandle.spec.cwd).toBe('/repo');
  });

  it('never runs a command that moves the user changes', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/repo');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await created;

    // `stash push` would yank the working tree out from under the user. A
    // safety net they can feel is not a safety net.
    expect(runner.lastHandle.spec.args).not.toContain('push');
    expect(runner.lastHandle.spec.args).not.toContain('save');
  });

  it('returns undefined outside a git repository', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/tmp');
    runner.lastHandle.emitStderr('fatal: not a git repository');
    runner.lastHandle.emitExit({ code: 128, signal: null });

    expect(await created).toBeUndefined();
  });

  it('returns undefined when the tree is clean, because there is nothing to restore', async () => {
    const runner = new FakeProcessRunner();

    const created = createCheckpoint(runner, '/repo');
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await created).toBeUndefined();
  });
});

describe('restoreFromCheckpoint', () => {
  it('restores only the paths it was given', async () => {
    const runner = new FakeProcessRunner();

    const restored = restoreFromCheckpoint(runner, '/repo', 'abc123', ['src/a.ts', 'src/b.ts']);
    runner.lastHandle.emitExit({ code: 0, signal: null });

    expect(await restored).toBe(true);
    expect(runner.lastHandle.spec.args).toEqual([
      'checkout',
      'abc123',
      '--',
      'src/a.ts',
      'src/b.ts',
    ]);
  });

  it('does nothing at all when no path was rejected', async () => {
    const runner = new FakeProcessRunner();

    expect(await restoreFromCheckpoint(runner, '/repo', 'abc123', [])).toBe(true);
    // Spawning git with an empty pathspec would restore the whole tree.
    expect(runner.handles).toHaveLength(0);
  });

  it('reports failure rather than pretending the revert worked', async () => {
    const runner = new FakeProcessRunner();

    const restored = restoreFromCheckpoint(runner, '/repo', 'abc123', ['src/a.ts']);
    runner.lastHandle.emitStderr('error: pathspec did not match');
    runner.lastHandle.emitExit({ code: 1, signal: null });

    expect(await restored).toBe(false);
  });
});
