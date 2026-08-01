import { FakeProcessRunner } from '@claude-studio/core';
import { FakeClock } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { TerminalCommand } from './command.js';

function command(argv: readonly string[] = ['ls']): {
  runner: FakeProcessRunner;
  clock: FakeClock;
  cmd: TerminalCommand;
} {
  const runner = new FakeProcessRunner();
  const clock = new FakeClock();
  const [executable = 'ls', ...args] = argv;
  return {
    runner,
    clock,
    cmd: new TerminalCommand({ runner, clock, executable, args, cwd: '/repo' }),
  };
}

describe('TerminalCommand', () => {
  it('starts idle and has produced nothing', () => {
    const { cmd } = command();

    expect(cmd.state).toBe('idle');
    expect(cmd.output).toBe('');
  });

  it('reports running once started', () => {
    const { cmd } = command();

    void cmd.start();

    expect(cmd.state).toBe('running');
  });

  it('accumulates stdout and stderr in arrival order', async () => {
    const { runner, cmd } = command();

    const done = cmd.start();
    runner.lastHandle.emitStdout('out ');
    runner.lastHandle.emitStderr('err');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(cmd.output).toBe('out err');
  });

  it('completes on exit zero', async () => {
    const { runner, cmd } = command();

    const done = cmd.start();
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(cmd.state).toBe('completed');
  });

  it('fails on a non-zero exit, and keeps the code', async () => {
    const { runner, cmd } = command();

    const done = cmd.start();
    runner.lastHandle.emitExit({ code: 2, signal: null });
    await done;

    expect(cmd.state).toBe('failed');
    expect(cmd.exitCode).toBe(2);
  });

  it('measures elapsed time from the injected clock, not the wall', async () => {
    const { runner, clock, cmd } = command();

    const done = cmd.start();
    clock.advance(1500);
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(cmd.elapsedMs).toBe(1500);
  });

  it('cancels by signalling the child, and says so', async () => {
    const { runner, cmd } = command();

    const done = cmd.start();
    cmd.cancel();
    await done;

    expect(runner.lastHandle.signals).toContain('SIGTERM');
    expect(cmd.state).toBe('cancelled');
  });

  it('caps retained output so a chatty command cannot grow the heap forever', async () => {
    const runner = new FakeProcessRunner();
    const cmd = new TerminalCommand({
      runner,
      clock: new FakeClock(),
      executable: 'yes',
      args: [],
      cwd: '/repo',
      maxOutputChars: 10,
    });

    const done = cmd.start();
    runner.lastHandle.emitStdout('0123456789ABCDEF');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(cmd.output).toHaveLength(10);
    // The tail is what matters: the end of a failing build is the useful part.
    expect(cmd.output).toBe('6789ABCDEF');
  });
});

describe('disposal', () => {
  it('kills a still-running child, so disposing cannot orphan a process', async () => {
    const { runner, cmd } = command();

    const done = cmd.start();
    cmd.dispose();
    await done;

    expect(runner.lastHandle.signals).toContain('SIGTERM');
  });

  it('is safe to dispose before it ever started', () => {
    const { cmd } = command();

    expect(() => {
      cmd.dispose();
    }).not.toThrow();
  });
});
