import { FakeClock, createFakeIdGenerator } from '@claude-studio/shared';
import { describe, expect, it, vi } from 'vitest';

import { FakeProcessRunner } from '../testing/fake-process-runner.js';
import { CliClaudeEngine, type PermissionBroker } from './cli-claude-engine.js';
import { createEngineConfig, type EngineConfig } from './engine-config.js';
import { type PermissionRequest } from './control-protocol.js';

/** The shape probe V6 captured from CLI 2.1.220. */
function requestLine(requestId = 'req_1', toolName = 'Edit'): string {
  return `${JSON.stringify({
    type: 'control_request',
    request_id: requestId,
    request: {
      subtype: 'can_use_tool',
      tool_name: toolName,
      input: {
        file_path: '/repo/a.txt',
        old_string: 'alpha',
        new_string: 'beta',
      },
    },
  })}\n`;
}

function createEngine(
  broker?: PermissionBroker,
  overrides: Partial<EngineConfig> = {},
): { engine: CliClaudeEngine; runner: FakeProcessRunner } {
  const runner = new FakeProcessRunner();
  const engine = new CliClaudeEngine({
    processRunner: runner,
    clock: new FakeClock(),
    ids: createFakeIdGenerator(),
    getConfig: () => createEngineConfig('/repo', overrides),
    ...(broker === undefined ? {} : { permissionBroker: broker }),
  });
  return { engine, runner };
}

/** Everything written to stdin after the prompt itself. */
function answers(writes: readonly string[]): unknown[] {
  return writes.slice(1).map((line) => JSON.parse(line) as unknown);
}

describe('permission broker', () => {
  it('asks for the channel only when a broker can answer', () => {
    const { engine: without, runner: bare } = createEngine();
    without.edit({ prompt: 'edit it' });

    expect(bare.lastHandle.spec.args).not.toContain('--permission-prompt-tool');

    const { engine: with_, runner: brokered } = createEngine(() =>
      Promise.resolve({ behavior: 'allow' } as const),
    );
    with_.edit({ prompt: 'edit it' });

    expect(brokered.lastHandle.spec.args).toContain('--permission-prompt-tool');
    expect(brokered.lastHandle.spec.args).toContain('stdio');
  });

  it('does not ask for the channel under a mode that never blocks', () => {
    // `execute` runs under acceptEdits. Advertising a review step there would
    // promise the user a prompt that can never appear.
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    engine.execute({ prompt: 'go' });

    expect(runner.lastHandle.spec.args).not.toContain('--permission-prompt-tool');
  });

  it('hands the request to the broker with the edit intact', async () => {
    const seen: PermissionRequest[] = [];
    const broker = vi.fn((request: PermissionRequest) => {
      seen.push(request);
      return Promise.resolve({ behavior: 'allow' } as const);
    });
    const { engine, runner } = createEngine(broker);
    engine.edit({ prompt: 'edit it' });

    runner.lastHandle.emitStdout(requestLine());
    await vi.waitFor(() => {
      expect(broker).toHaveBeenCalledTimes(1);
    });

    expect(seen[0]?.toolName).toBe('Edit');
    expect(seen[0]?.input['old_string']).toBe('alpha');
  });

  it('answers allow on stdin, which is what unblocks the CLI', async () => {
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    handle.emitStdout(requestLine());
    await vi.waitFor(() => {
      expect(answers(handle.stdinWrites)).toHaveLength(1);
    });

    expect(answers(handle.stdinWrites)[0]).toEqual({
      type: 'control_response',
      response: { subtype: 'success', request_id: 'req_1', response: { behavior: 'allow' } },
    });
  });

  it('answers deny with the message the model will be shown', async () => {
    const { engine, runner } = createEngine(() =>
      Promise.resolve({
        behavior: 'deny',
        message: 'The user rejected this edit.',
      } as const),
    );
    engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    handle.emitStdout(requestLine());
    await vi.waitFor(() => {
      expect(answers(handle.stdinWrites)).toHaveLength(1);
    });

    const [answer] = answers(handle.stdinWrites) as [
      { response: { response: { behavior: string; message: string } } },
    ];
    expect(answer.response.response.behavior).toBe('deny');
    expect(answer.response.response.message).toBe('The user rejected this edit.');
  });

  it('survives a request it never asked for, without a broker to answer it', () => {
    // This asserted that an error response goes out, and it only passed because
    // the fake accepted writes into a closed pipe. With no broker the engine
    // closes stdin at once and never passes --permission-prompt-tool, so the
    // CLI has no way to ask: the case cannot arise, and there is no channel to
    // answer on if it somehow did. What is worth pinning is that a stray line
    // is absorbed rather than thrown.
    const { engine, runner } = createEngine();
    engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    expect(() => {
      handle.emitStdout(requestLine());
    }).not.toThrow();
  });

  it('reports a throwing broker as an error, not as a denial', async () => {
    // Deny is the user's answer. Turning a crash into one would have the model
    // explain that the user rejected an edit the user never saw.
    const { engine, runner } = createEngine(() => Promise.reject(new Error('sidebar gone')));
    engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    handle.emitStdout(requestLine());
    await vi.waitFor(() => {
      expect(answers(handle.stdinWrites)).toHaveLength(1);
    });

    const [answer] = answers(handle.stdinWrites) as [
      { response: { subtype: string; error: string } },
    ];
    expect(answer.response.subtype).toBe('error');
    expect(answer.response.error).toContain('sidebar gone');
  });

  it('answers each request of a multi-file run separately', async () => {
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    engine.edit({ prompt: 'edit both' });
    const handle = runner.lastHandle;

    handle.emitStdout(requestLine('req_1'));
    handle.emitStdout(requestLine('req_2'));
    await vi.waitFor(() => {
      expect(answers(handle.stdinWrites)).toHaveLength(2);
    });

    const ids = (answers(handle.stdinWrites) as { response: { request_id: string } }[]).map(
      (answer) => answer.response.request_id,
    );
    expect(ids).toEqual(['req_1', 'req_2']);
  });

  it('keeps stdin open, because that is the channel the answer goes back on', () => {
    // Probe V8 caught this against the real CLI: with stdin shut the CLI never
    // asks at all, it just blocks the write, and the review prompt that the
    // whole feature exists for never appears.
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    engine.edit({ prompt: 'edit it' });

    expect(runner.lastHandle.stdinClosed).toBe(false);
  });

  it('still closes stdin immediately when nothing can ask', () => {
    const { engine, runner } = createEngine();
    engine.edit({ prompt: 'edit it' });

    expect(runner.lastHandle.stdinClosed).toBe(true);
  });

  it('closes stdin at the result, so the CLI can exit', () => {
    // A live stdin makes the CLI wait for more input rather than exiting, so
    // the run would only end at the idle timeout.
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    expect(handle.stdinClosed).toBe(false);
    handle.emitStdout(
      `${JSON.stringify({ is_error: false, result: 'done', session_id: 's', type: 'result' })}\n`,
    );

    expect(handle.stdinClosed).toBe(true);
  });

  it('does not surface the control line as a chat event', async () => {
    // It is handled, not unknown, so it must not reach the transcript as `raw`.
    const { engine, runner } = createEngine(() => Promise.resolve({ behavior: 'allow' } as const));
    const run = engine.edit({ prompt: 'edit it' });
    const handle = runner.lastHandle;

    const events: string[] = [];
    const reading = (async () => {
      for await (const event of run.events) {
        events.push(event.kind);
      }
    })();

    handle.emitStdout(requestLine());
    handle.emitStdout(
      `${JSON.stringify({ is_error: false, result: 'done', session_id: 's', type: 'result' })}\n`,
    );
    handle.emitExit();
    await reading;

    expect(events).not.toContain('raw');
  });
});
