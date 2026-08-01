/**
 * Builds the CLI argument vector.
 *
 * Kept pure and separate from process spawning so the exact flags we depend on
 * are asserted in unit tests. Every flag used here was verified against
 * `claude --help` on 2.1.220.
 */

import { StudioError, isUuidV4 } from '@claude-studio/shared';

import { type EngineConfig, type EngineMode } from './engine-config.js';

export interface CliInvocation {
  /** Session continuation: resume an existing Claude Code session by id. */
  readonly resumeSessionId?: string;
  /** New session with a caller-chosen id, so a run is addressable before it starts. */
  readonly sessionId?: string;
  readonly mode: EngineMode;
  /** Extra system prompt text on top of the mode policy (e.g. workspace memory). */
  readonly systemPromptAppend?: string;
}

export function buildCliArgs(invocation: CliInvocation, config: EngineConfig): string[] {
  const policy = config.modePolicies[invocation.mode];

  // The picker may raise a write-capable intent to a stronger mode, but it can
  // never make a read-only one writable. That asymmetry is the invariant.
  const permissionMode =
    policy.permissionMode !== 'plan' && config.permissionModeOverride !== undefined
      ? config.permissionModeOverride
      : policy.permissionMode;

  const args: string[] = [
    '--print',
    // stream-json in both directions: realtime output, and stdin that stays
    // open so follow-up turns reuse the same process.
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    // The CLI requires --verbose for stream-json in print mode.
    '--verbose',
    '--permission-mode',
    permissionMode,
  ];

  const systemPromptAppend = [policy.systemPromptAppend, invocation.systemPromptAppend ?? '']
    .filter((part) => part.trim() !== '')
    .join('\n\n');
  if (systemPromptAppend !== '') {
    args.push('--append-system-prompt', systemPromptAppend);
  }

  if (config.model !== '') {
    args.push('--model', config.model);
  }

  if (invocation.resumeSessionId !== undefined && invocation.sessionId !== undefined) {
    throw new StudioError(
      'config.invalid',
      'Cannot pass both --resume and --session-id: choose either resuming an existing session or starting a new one',
    );
  }

  if (invocation.resumeSessionId !== undefined) {
    assertUuid(invocation.resumeSessionId, 'resumeSessionId');
    args.push('--resume', invocation.resumeSessionId);
  } else if (invocation.sessionId !== undefined) {
    assertUuid(invocation.sessionId, 'sessionId');
    args.push('--session-id', invocation.sessionId);
  }

  for (const directory of config.additionalDirectories) {
    args.push('--add-dir', directory);
  }

  if (config.strictMcpConfig) {
    args.push('--strict-mcp-config');
  }

  if (config.includeHookEvents) {
    args.push('--include-hook-events');
  }

  if (config.includePartialMessages) {
    args.push('--include-partial-messages');
  }

  return args;
}

function assertUuid(value: string, field: string): void {
  if (!isUuidV4(value)) {
    throw new StudioError(
      'config.invalid',
      `${field} must be a v4 UUID; the Claude Code CLI rejects anything else`,
      { details: { field, value } },
    );
  }
}
