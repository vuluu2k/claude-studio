/**
 * The permission mode picker.
 *
 * Claude Code shows its mode on a Shift+Tab indicator; this is the same idea in
 * a status bar item. The principle it exists to serve: **the mode is never
 * hidden state.** A user must be able to see, without asking, whether the thing
 * they are talking to can write to their disk.
 *
 * Policy lives in `permission-mode.ts` and the restore point in `checkpoint.ts`.
 * This module asks; it does not decide.
 */

import {
  CLI_PERMISSION_MODES,
  type CliPermissionMode,
  type IProcessRunner,
} from '@claude-studio/core';
import { DisposableStore, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { createCheckpoint } from './checkpoint.js';
import { canEnableMode, PERSISTABLE_MODES, REQUIRES_CHECKPOINT } from './permission-mode.js';

const WORKSPACE_STATE_KEY = 'claudeStudio.permissionMode';
const PICK_MODE_COMMAND = 'claudeStudio.pickPermissionMode';

/**
 * Descriptions come from the spike V4 behaviour table, not from documentation.
 *
 * `auto` and `acceptEdits` share a description on purpose: the spike could not
 * demonstrate a difference between them, and the picker must not claim one it
 * cannot show.
 */
const MODE_DESCRIPTIONS: Readonly<Record<CliPermissionMode, string>> = {
  plan: 'Read-only. Cannot modify a file even if it decides to.',
  manual: 'Asks before each edit. Blocked until you approve.',
  acceptEdits: 'Applies edits without asking. Needs a git restore point.',
  auto: 'Applies edits without asking. Needs a git restore point.',
  dontAsk: 'Refuses instead of asking, and may try other tools. Needs a restore point.',
  bypassPermissions: 'Skips every permission check. Session only; needs a restore point.',
};

/**
 * Where a fresh workspace starts.
 *
 * `manual` rather than `plan`: it is the mode Cmd+K needs, and it still cannot
 * write anything the user has not seen. A new user gets the inline-edit loop
 * working without having to find the picker first.
 */
const DEFAULT_MODE: CliPermissionMode = 'manual';

export interface ModeStatusBarDeps {
  readonly context: vscode.ExtensionContext;
  readonly processRunner: IProcessRunner;
  readonly cwd: string;
  readonly logger: ILogger;
}

export interface ModeStatusBar extends vscode.Disposable {
  current(): CliPermissionMode;
  /**
   * Sets the mode from another surface, e.g. the composer dropdown.
   *
   * Goes through the same checkpoint and policy gate as the status bar's own
   * picker, and resolves to whether the mode was actually taken — a caller that
   * renders the mode must echo {@link current} back rather than assume its
   * request landed.
   */
  set(mode: CliPermissionMode): Promise<boolean>;
}

export function registerModeStatusBar(deps: ModeStatusBarDeps): ModeStatusBar {
  const store = new DisposableStore();
  const logger = deps.logger.child('mode');

  const persisted = deps.context.workspaceState.get<string>(WORKSPACE_STATE_KEY);
  let current: CliPermissionMode =
    persisted !== undefined && (PERSISTABLE_MODES as ReadonlySet<string>).has(persisted)
      ? (persisted as CliPermissionMode)
      : DEFAULT_MODE;

  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.command = PICK_MODE_COMMAND;
  store.add(item);

  const render = (): void => {
    item.text = `$(law) Claude: ${current}`;
    item.tooltip = MODE_DESCRIPTIONS[current];
    item.show();
  };
  render();

  /**
   * The one road into `current`.
   *
   * Every surface that offers the mode — the status bar picker, the composer
   * dropdown, `/permissions` — arrives here, so the restore-point rule is a
   * property of changing the mode rather than of one particular button. The
   * composer used to assign `current` directly and skipped the gate entirely,
   * which is exactly the shape of bug this collapses.
   */
  const apply = async (mode: CliPermissionMode): Promise<boolean> => {
    // Only take a checkpoint for modes that need one. Doing it unconditionally
    // would run git on every mode change, including read-only ones.
    let hasRestorePoint = false;
    if (REQUIRES_CHECKPOINT.has(mode)) {
      const sha = await createCheckpoint(deps.processRunner, deps.cwd);
      hasRestorePoint = sha !== undefined;
      if (sha !== undefined) {
        logger.info('restore point created', { sha, mode });
      }
    }

    const verdict = canEnableMode(mode, { hasRestorePoint });
    if (!verdict.allowed) {
      await vscode.window.showWarningMessage(verdict.reason ?? 'That mode is not available here.');
      return false;
    }

    current = mode;
    render();

    // Strong modes are session-only: selecting one must not quietly outlive the
    // window. Clearing the stored value is what makes the next launch safe.
    await deps.context.workspaceState.update(
      WORKSPACE_STATE_KEY,
      PERSISTABLE_MODES.has(current) ? current : undefined,
    );
    return true;
  };

  const select = async (): Promise<void> => {
    const picked = await vscode.window.showQuickPick(
      CLI_PERMISSION_MODES.map((mode) => ({
        label: mode,
        description: mode === current ? '(current)' : '',
        detail: MODE_DESCRIPTIONS[mode],
        mode,
      })),
      { title: 'Claude Studio permission mode', placeHolder: 'How much may Claude do on its own?' },
    );
    if (!picked) {
      return;
    }
    await apply(picked.mode);
  };

  store.add(vscode.commands.registerCommand(PICK_MODE_COMMAND, () => void select()));

  return {
    current: () => current,
    set: (mode) => apply(mode),
    dispose: () => {
      store.dispose();
    },
  };
}
