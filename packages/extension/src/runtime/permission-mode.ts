/**
 * Which permission modes may be selected, remembered, and under what condition.
 *
 * Pure policy, no VS Code and no git. The status bar asks these questions; it
 * does not answer them.
 */

import { type CliPermissionMode } from '@claude-studio/core';

/**
 * Modes that may be remembered as a workspace default.
 *
 * Every mode is selectable — the picker offers all six, because Claude Code
 * offers all six and hiding them would be less honest, not safer. The three
 * strong modes are simply session-only: you can turn them on, and nothing
 * dangerous survives closing the window without you choosing it again.
 */
export const PERSISTABLE_MODES: ReadonlySet<CliPermissionMode> = new Set<CliPermissionMode>([
  'plan',
  'manual',
  'acceptEdits',
]);

/**
 * Modes whose edits land without the user seeing them first.
 *
 * `manual` is deliberately absent. Spike V4 established that it blocks the
 * write and reports that permission has not been granted — every edit under it
 * is reviewed one at a time, which satisfies the rule on its own. Demanding git
 * for `manual` would break Cmd+K in any directory that is not a repository, for
 * no gain.
 */
export const REQUIRES_CHECKPOINT: ReadonlySet<CliPermissionMode> = new Set<CliPermissionMode>([
  'acceptEdits',
  'auto',
  'dontAsk',
  'bypassPermissions',
]);

export interface ModeVerdict {
  readonly allowed: boolean;
  /** Present only when `allowed` is false. Shown to the user verbatim. */
  readonly reason?: string;
}

export function canEnableMode(
  mode: CliPermissionMode,
  options: { readonly hasRestorePoint: boolean },
): ModeVerdict {
  if (!REQUIRES_CHECKPOINT.has(mode) || options.hasRestorePoint) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `'${mode}' applies edits without review, and this workspace has no restore point. Initialise a git repository with at least one commit first.`,
  };
}
