import { FakeClock, createFakeIdGenerator, type EngineEvent } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { FakeProcessRunner } from '../testing/fake-process-runner.js';
import { CliClaudeEngine } from './cli-claude-engine.js';
import { createEngineConfig, type EngineConfig } from './engine-config.js';
import { type EngineRun } from './claude-engine.js';

const SESSION = '11111111-2222-4333-8444-555555555555';

function initLine(sessionId = SESSION): string {
  return `${JSON.stringify({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
    model: 'claude-opus-5',
    cwd: '/repo',
    permissionMode: 'plan',
    claude_code_version: '2.1.220',
  })}\n`;
}

function textLine(text: string): string {
  return `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })}\n`;
}

function resultLine(sessionId = SESSION, isError = false): string {
  return `${JSON.stringify({
    is_error: isError,
    result: 'done',
    session_id: sessionId,
    duration_ms: 1234,
    num_turns: 2,
    total_cost_usd: 0.5,
    usage: { input_tokens: 10, output_tokens: 20 },
    type: 'result',
  })}\n`;
}

function createEngine(overrides: Partial<EngineConfig> = {}): {
  engine: CliClaudeEngine;
  runner: FakeProcessRunner;
  clock: FakeClock;
} {
  const runner = new FakeProcessRunner();
  const clock = new FakeClock();
  const engine = new CliClaudeEngine({
    processRunner: runner,
    clock,
    ids: createFakeIdGenerator(),
    getConfig: () => createEngineConfig('/repo', overrides),
  });
  return { engine, runner, clock };
}

async function collect(run: EngineRun): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for await (const event of run.events) {
    events.push(event);
  }
  return events;
}

describe('CliClaudeEngine', () => {
  it('writes the prompt as a stream-json user line and closes stdin', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'What does this repo do?' });
    const handle = runner.lastHandle;

    expect(handle.stdinClosed).toBe(true);
    expect(handle.stdinWrites).toHaveLength(1);
    expect(JSON.parse(handle.stdinWrites[0]!)).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'What does this repo do?' }] },
    });

    handle.emitStdout(resultLine());
    handle.emitExit();
    await run.completed;
  });

  it('spawns the configured executable in the configured cwd', async () => {
    const { engine, runner } = createEngine({ executable: '/usr/local/bin/claude' });
    const run = engine.execute({ prompt: 'go' });

    expect(runner.lastHandle.spec.executable).toBe('/usr/local/bin/claude');
    expect(runner.lastHandle.spec.cwd).toBe('/repo');

    runner.lastHandle.emitExit();
    await run.completed;
  });

  it('streams normalised events and completes on the result line', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'hi' });
    const collected = collect(run);
    const handle = runner.lastHandle;

    handle.emitStdout(initLine());
    handle.emitStdout(textLine('Reading package.json'));
    handle.emitStdout(resultLine());
    handle.emitExit();

    const events = await collected;
    expect(events.map((event) => event.kind)).toEqual(['init', 'text', 'result']);

    const summary = await run.completed;
    expect(summary).toMatchObject({
      outcome: 'success',
      sessionId: SESSION,
      text: 'done',
      durationMs: 1234,
      totalCostUsd: 0.5,
    });
  });

  it('resolves sessionId as soon as the init line arrives, before the run ends', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'hi' });

    runner.lastHandle.emitStdout(initLine());

    await expect(run.sessionId).resolves.toBe(SESSION);
  });

  it('reassembles JSON lines split across stdout chunks', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'hi' });
    const collected = collect(run);
    const handle = runner.lastHandle;

    const line = textLine('split across chunks');
    handle.emitStdout(line.slice(0, 20));
    handle.emitStdout(line.slice(20));
    handle.emitStdout(resultLine());
    handle.emitExit();

    const events = await collected;
    expect(events).toContainEqual({ kind: 'text', text: 'split across chunks' });
  });

  it('parses a final line the process emitted without a trailing newline', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'hi' });
    const collected = collect(run);
    const handle = runner.lastHandle;

    handle.emitStdout(resultLine().trimEnd());
    handle.emitExit();

    expect((await collected).map((event) => event.kind)).toEqual(['result']);
    expect(await run.completed).toMatchObject({ outcome: 'success' });
  });

  it('surfaces stderr as events without trying to parse it', async () => {
    const { engine, runner } = createEngine();
    const run = engine.plan({ prompt: 'hi' });
    const collected = collect(run);
    const handle = runner.lastHandle;

    handle.emitStderr('warning: something\n');
    handle.emitStdout(resultLine());
    handle.emitExit();

    expect(await collected).toContainEqual({ kind: 'stderr', text: 'warning: something\n' });
  });

  it('fails the run when the process dies without a result line, quoting stderr', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });
    const handle = runner.lastHandle;

    handle.emitStderr('auth error: not logged in');
    handle.emitExit({ code: 1, signal: null });

    const summary = await run.completed;
    expect(summary.outcome).toBe('error');
    expect(summary.errorMessage).toContain('exited with code 1');
    expect(summary.errorMessage).toContain('auth error: not logged in');
  });

  it('reports an error outcome when the CLI itself reports one', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });

    runner.lastHandle.emitStdout(resultLine(SESSION, true));
    runner.lastHandle.emitExit();

    expect(await run.completed).toMatchObject({ outcome: 'error' });
  });

  it('cancel kills the child and settles as cancelled', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });
    runner.lastHandle.emitStdout(initLine());

    await engine.cancel(run.id);

    expect(runner.lastHandle.signals).toContain('SIGTERM');
    expect(await run.completed).toMatchObject({
      outcome: 'cancelled',
      errorMessage: 'Cancelled by user',
    });
  });

  it('kills a run that exceeds the timeout and reports it as an error, not a cancel', async () => {
    const { engine, runner, clock } = createEngine({ runTimeoutMs: 1000 });
    const run = engine.execute({ prompt: 'hi' });

    clock.advance(1000);

    const summary = await run.completed;
    expect(summary.outcome).toBe('error');
    expect(summary.errorMessage).toContain('exceeded 1000ms');
    expect(runner.lastHandle.signals).toContain('SIGTERM');
  });

  it('rejects sessionId when the run dies before reporting one', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });

    runner.lastHandle.emitExit({ code: 1, signal: null });

    await expect(run.sessionId).rejects.toThrow(/without reporting a session id/);
    await expect(run.completed).resolves.toMatchObject({ outcome: 'error' });
  });

  it('reports a spawn failure as a failed run instead of throwing', async () => {
    const { engine, runner } = createEngine();
    runner.spawnError = new Error('ENOENT: claude not found');

    const run = engine.execute({ prompt: 'hi' });

    expect(await run.completed).toMatchObject({
      outcome: 'error',
      errorMessage: 'ENOENT: claude not found',
    });
  });

  it('tracks active runs and clears them once settled', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });

    expect(engine.activeRuns).toEqual([run.id]);

    runner.lastHandle.emitStdout(resultLine());
    runner.lastHandle.emitExit();
    await run.completed;

    expect(engine.activeRuns).toEqual([]);
  });

  it('continue resumes the session id reported by the previous run', async () => {
    const { engine, runner } = createEngine();
    const first = engine.plan({ prompt: 'first' });
    runner.lastHandle.emitStdout(initLine());
    runner.lastHandle.emitStdout(resultLine());
    runner.lastHandle.emitExit();
    await first.completed;

    engine.continue({ prompt: 'second' });

    const args = runner.lastHandle.spec.args;
    expect(args).toContain('--resume');
    expect(args[args.indexOf('--resume') + 1]).toBe(SESSION);
  });

  it('continue throws when no session has been started yet', () => {
    const { engine } = createEngine();

    expect(() => engine.continue({ prompt: 'x' })).toThrow(/no session has been started/);
  });

  it('dispose cancels every in-flight run', async () => {
    const { engine, runner } = createEngine();
    const run = engine.execute({ prompt: 'hi' });

    engine.dispose();

    expect(runner.lastHandle.signals).toContain('SIGTERM');
    expect(await run.completed).toMatchObject({ outcome: 'cancelled' });
  });
});
