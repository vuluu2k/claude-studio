/**
 * The composer's mode picker and the status bar's picker are two doors into one
 * setting, and the interesting question is whether they are locked alike.
 *
 * They were not: `set` — the composer's door — assigned the mode directly, with
 * no checkpoint and no policy check, so `bypassPermissions` could be selected
 * from the chat box in a directory with no git and no way back. The rule in
 * CLAUDE.md is that a write-capable mode needs a restore point to exist; these
 * tests hold that rule against the door that broke it.
 */

import {
  FakeProcessHandle,
  type IProcessRunner,
  type ProcessHandle,
  type ProcessSpec,
} from '@claude-studio/core';
import { nullLogger } from '@claude-studio/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';

import { registerModeStatusBar, type ModeStatusBar } from './mode-status-bar.js';
import { resetVscodeStub, shownWarnings, statusBarItems } from '../test-support/vscode-stub.js';

/** Answers `git stash create` with `sha`, or with nothing for a clean tree. */
class GitRunner implements IProcessRunner {
  readonly spawned: ProcessSpec[] = [];

  constructor(private readonly sha: string) {}

  spawn(spec: ProcessSpec): ProcessHandle {
    this.spawned.push(spec);
    const handle = new FakeProcessHandle(spec);
    // After the caller has subscribed: `createCheckpoint` registers its stdout
    // listener synchronously, before it awaits.
    queueMicrotask(() => {
      if (this.sha !== '') {
        handle.emitStdout(`${this.sha}\n`);
      }
      handle.emitExit({ code: 0, signal: null });
    });
    return handle;
  }
}

function makeContext(): { context: vscode.ExtensionContext; stored: Map<string, unknown> } {
  const stored = new Map<string, unknown>();
  const context = {
    workspaceState: {
      get: (key: string) => stored.get(key),
      update: (key: string, value: unknown) => {
        if (value === undefined) {
          stored.delete(key);
        } else {
          stored.set(key, value);
        }
        return Promise.resolve();
      },
    },
  } as unknown as vscode.ExtensionContext;
  return { context, stored };
}

function makeBar(sha: string): {
  bar: ModeStatusBar;
  runner: GitRunner;
  stored: Map<string, unknown>;
} {
  const runner = new GitRunner(sha);
  const { context, stored } = makeContext();
  const bar = registerModeStatusBar({
    context,
    processRunner: runner,
    cwd: '/repo',
    logger: nullLogger,
  });
  return { bar, runner, stored };
}

let bars: ModeStatusBar[] = [];

beforeEach(() => {
  resetVscodeStub();
  bars = [];
});

afterEach(() => {
  for (const bar of bars) {
    bar.dispose();
  }
});

function track(made: { bar: ModeStatusBar }): void {
  bars.push(made.bar);
}

describe('setting the mode from the composer', () => {
  it('refuses a write-without-review mode when there is no restore point', async () => {
    // The clean tree / not-a-repository case: `git stash create` prints nothing.
    const made = makeBar('');
    track(made);

    const taken = await made.bar.set('bypassPermissions');

    expect(taken).toBe(false);
    expect(made.bar.current()).toBe('manual');
    expect(shownWarnings).toHaveLength(1);
    expect(shownWarnings[0]).toContain('no restore point');
  });

  it('takes the same mode once a restore point exists', async () => {
    const made = makeBar('abc123');
    track(made);

    const taken = await made.bar.set('bypassPermissions');

    expect(taken).toBe(true);
    expect(made.bar.current()).toBe('bypassPermissions');
    expect(shownWarnings).toEqual([]);
    expect(made.runner.spawned[0]?.args).toEqual(['stash', 'create']);
  });

  it('runs no git for a mode that cannot write unreviewed', async () => {
    // `manual` reviews every edit one at a time, so demanding a repository for
    // it would break Cmd+K in any folder that is not one.
    const made = makeBar('');
    track(made);

    expect(await made.bar.set('plan')).toBe(true);
    expect(await made.bar.set('manual')).toBe(true);
    expect(made.runner.spawned).toEqual([]);
  });

  it('does not let a strong mode survive the window', async () => {
    const made = makeBar('abc123');
    track(made);

    await made.bar.set('acceptEdits');
    expect(made.stored.get('claudeStudio.permissionMode')).toBe('acceptEdits');

    await made.bar.set('bypassPermissions');
    // Session-only: nothing stored, so the next launch starts safe.
    expect(made.stored.has('claudeStudio.permissionMode')).toBe(false);
  });

  it('shows the mode it actually took, not the one that was asked for', async () => {
    const made = makeBar('');
    track(made);

    await made.bar.set('acceptEdits');

    // The status bar is the promise that the mode is never hidden state; a
    // refused request must not leave it reading as though the mode was granted.
    expect(statusBarItems[0]?.text).toBe('$(law) Claude: manual');
  });
});
