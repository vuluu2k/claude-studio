import { describe, expect, it } from 'vitest';

import { buildCliArgs } from './cli-args.js';
import { createEngineConfig, type EngineConfig } from './engine-config.js';

const UUID = '11111111-2222-4333-8444-555555555555';

function config(overrides: Partial<EngineConfig> = {}): EngineConfig {
  return createEngineConfig('/repo', overrides);
}

/** Reads the value that follows `flag`, so assertions do not depend on flag order. */
function valueAfter(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

describe('buildCliArgs', () => {
  it('always requests bidirectional stream-json with verbose print mode', () => {
    const args = buildCliArgs({ mode: 'execute' }, config());

    expect(args).toContain('--print');
    expect(args).toContain('--verbose');
    expect(valueAfter(args, '--input-format')).toBe('stream-json');
    expect(valueAfter(args, '--output-format')).toBe('stream-json');
  });

  it('runs read-only modes under the CLI plan permission mode', () => {
    expect(valueAfter(buildCliArgs({ mode: 'plan' }, config()), '--permission-mode')).toBe('plan');
    expect(valueAfter(buildCliArgs({ mode: 'review' }, config()), '--permission-mode')).toBe(
      'plan',
    );
  });

  it('runs edit under manual, so the host reviews before anything lands', () => {
    // Mechanism (iv): the CLI announces the edit and its write is refused, so
    // Cmd+K can render the diff and apply it only on accept. Milestone 1 had
    // this as acceptEdits, from before spike V1 established how the CLI
    // actually behaves.
    expect(valueAfter(buildCliArgs({ mode: 'edit' }, config()), '--permission-mode')).toBe(
      'manual',
    );
  });

  it('runs execute under acceptEdits, which is Composer mechanism (ii)', () => {
    // Multi-file agentic work cannot use mechanism (iv): the model is told each
    // edit failed and stops making progress. Composer lets the writes land and
    // reviews against a checkpoint instead.
    expect(valueAfter(buildCliArgs({ mode: 'execute' }, config()), '--permission-mode')).toBe(
      'acceptEdits',
    );
  });

  it('merges the mode policy prompt with the caller-supplied append', () => {
    const args = buildCliArgs(
      { mode: 'plan', systemPromptAppend: 'Workspace uses Vue 3.' },
      config(),
    );

    const append = valueAfter(args, '--append-system-prompt') ?? '';
    expect(append).toContain('PLAN mode');
    expect(append).toContain('Workspace uses Vue 3.');
  });

  it('omits --model when no model is configured', () => {
    expect(buildCliArgs({ mode: 'execute' }, config())).not.toContain('--model');
    expect(
      valueAfter(buildCliArgs({ mode: 'execute' }, config({ model: 'opus' })), '--model'),
    ).toBe('opus');
  });

  it('passes a new session id through --session-id', () => {
    const args = buildCliArgs({ mode: 'execute', sessionId: UUID }, config());

    expect(valueAfter(args, '--session-id')).toBe(UUID);
    expect(args).not.toContain('--resume');
  });

  it('resumes through --resume instead of --session-id', () => {
    const args = buildCliArgs({ mode: 'execute', resumeSessionId: UUID }, config());

    expect(valueAfter(args, '--resume')).toBe(UUID);
    expect(args).not.toContain('--session-id');
  });

  it('rejects passing both a resume id and a new session id', () => {
    expect(() =>
      buildCliArgs({ mode: 'execute', sessionId: UUID, resumeSessionId: UUID }, config()),
    ).toThrow(/both --resume and --session-id/);
  });

  it('rejects a session id that is not a v4 UUID, because the CLI does', () => {
    expect(() => buildCliArgs({ mode: 'execute', sessionId: 'not-a-uuid' }, config())).toThrow(
      /v4 UUID/,
    );
  });

  it('emits one --add-dir per additional directory', () => {
    const args = buildCliArgs({ mode: 'execute' }, config({ additionalDirectories: ['/a', '/b'] }));

    expect(args.filter((arg) => arg === '--add-dir')).toHaveLength(2);
    expect(args).toContain('/a');
    expect(args).toContain('/b');
  });

  it('gates optional flags behind their config switches', () => {
    const off = buildCliArgs({ mode: 'execute' }, config());
    expect(off).not.toContain('--strict-mcp-config');
    expect(off).not.toContain('--include-hook-events');

    const on = buildCliArgs(
      { mode: 'execute' },
      config({ strictMcpConfig: true, includeHookEvents: true }),
    );
    expect(on).toContain('--strict-mcp-config');
    expect(on).toContain('--include-hook-events');
  });
});

describe('partial messages', () => {
  it('asks for partial messages when the config enables it', () => {
    const args = buildCliArgs({ mode: 'plan' }, createEngineConfig('/repo'));

    expect(args).toContain('--include-partial-messages');
  });

  it('omits the flag when the config disables it', () => {
    const args = buildCliArgs(
      { mode: 'plan' },
      createEngineConfig('/repo', { includePartialMessages: false }),
    );

    expect(args).not.toContain('--include-partial-messages');
  });
});

describe('mechanism (iv) invariants', () => {
  it('runs edit mode under manual so the CLI cannot write unseen', () => {
    const args = buildCliArgs({ mode: 'edit' }, createEngineConfig('/repo'));

    expect(args).toContain('--permission-mode');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('manual');
  });

  it('never runs edit mode under dontAsk, which invites tool workarounds', () => {
    const args = buildCliArgs({ mode: 'edit' }, createEngineConfig('/repo'));

    expect(args).not.toContain('dontAsk');
  });

  it('keeps plan and review read-only', () => {
    for (const mode of ['plan', 'review'] as const) {
      const args = buildCliArgs({ mode }, createEngineConfig('/repo'));
      expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    }
  });
});

describe('the mode picker override', () => {
  it('raises a write-capable intent to the mode the user picked', () => {
    const args = buildCliArgs(
      { mode: 'edit' },
      createEngineConfig('/repo', { permissionModeOverride: 'acceptEdits' }),
    );

    expect(valueAfter(args, '--permission-mode')).toBe('acceptEdits');
  });

  it('cannot make a read-only intent writable, whatever the picker says', () => {
    for (const mode of ['plan', 'review'] as const) {
      const args = buildCliArgs(
        { mode },
        createEngineConfig('/repo', { permissionModeOverride: 'bypassPermissions' }),
      );

      expect(valueAfter(args, '--permission-mode')).toBe('plan');
    }
  });

  it('falls back to the mode policy when the user has picked nothing', () => {
    expect(
      valueAfter(buildCliArgs({ mode: 'edit' }, createEngineConfig('/repo')), '--permission-mode'),
    ).toBe('manual');
  });
});
