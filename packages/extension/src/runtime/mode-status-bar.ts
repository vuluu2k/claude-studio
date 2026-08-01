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

/** Milestone 3 ships read-only, so this is where a fresh workspace starts. */
const DEFAULT_MODE: CliPermissionMode = 'plan';

export interface ModeStatusBarDeps {
  readonly context: vscode.ExtensionContext;
  readonly processRunner: IProcessRunner;
  readonly cwd: string;
  readonly logger: ILogger;
}

export interface ModeStatusBar extends vscode.Disposable {
  current(): CliPermissionMode;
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

    // Only take a checkpoint for modes that need one. Doing it unconditionally
    // would run git on every mode change, including read-only ones.
    let hasRestorePoint = false;
    if (REQUIRES_CHECKPOINT.has(picked.mode)) {
      const sha = await createCheckpoint(deps.processRunner, deps.cwd);
      hasRestorePoint = sha !== undefined;
      if (sha !== undefined) {
        logger.info('restore point created', { sha, mode: picked.mode });
      }
    }

    const verdict = canEnableMode(picked.mode, { hasRestorePoint });
    if (!verdict.allowed) {
      await vscode.window.showWarningMessage(verdict.reason ?? 'That mode is not available here.');
      return;
    }

    current = picked.mode;
    render();

    // Milestone 3 is read-only by design: the engine still runs every request
    // under its own read-only policy, so a write mode selected here changes
    // nothing yet. Saying so is not optional — a picker that silently ignores
    // the user's choice is worse than no picker at all.
    if (REQUIRES_CHECKPOINT.has(picked.mode)) {
      void vscode.window.showInformationMessage(
        `Mode set to '${picked.mode}', but Claude Studio still runs read-only. Writing turns on in Milestone 4.`,
      );
    }

    // Strong modes are session-only: selecting one must not quietly outlive the
    // window. Clearing the stored value is what makes the next launch safe.
    await deps.context.workspaceState.update(
      WORKSPACE_STATE_KEY,
      PERSISTABLE_MODES.has(current) ? current : undefined,
    );
  };

  store.add(vscode.commands.registerCommand(PICK_MODE_COMMAND, () => void select()));

  return {
    current: () => current,
    dispose: () => {
      store.dispose();
    },
  };
}
