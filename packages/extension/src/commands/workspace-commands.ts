/**
 * Commands that put the Milestone 5 packages to work.
 *
 * Each is deliberately a QuickPick rather than a webview panel. A panel is the
 * nicer surface, but it is also weeks of React that cannot be unit-tested; the
 * logic worth protecting already lives in the packages these call, and this is
 * the thinnest honest way to reach it.
 */

import { type ClaudeEngine, type IProcessRunner } from '@claude-studio/core';
import {
  changedFiles,
  commit,
  currentBranch,
  stagedDiff,
  summariseForCommitMessage,
} from '@claude-studio/git';
import { parseMcpList } from '@claude-studio/mcp';
import { DisposableStore, type Clock, type ILogger } from '@claude-studio/shared';
import { TerminalCommand } from '@claude-studio/terminal';
import { type TimelineStore } from '@claude-studio/timeline';
import * as vscode from 'vscode';

export interface WorkspaceCommandDeps {
  readonly processRunner: IProcessRunner;
  readonly clock: Clock;
  readonly engine: ClaudeEngine;
  readonly timeline: TimelineStore;
  readonly cwd: string;
  readonly executable: string;
  readonly logger: ILogger;
}

/** How many timeline entries the picker shows. Newest first. */
const TIMELINE_PAGE = 200;

export function registerWorkspaceCommands(deps: WorkspaceCommandDeps): vscode.Disposable {
  const store = new DisposableStore();
  const logger = deps.logger.child('workspace');

  const showTimeline = async (): Promise<void> => {
    const entries = [...deps.timeline.entries()].reverse().slice(0, TIMELINE_PAGE);
    if (entries.length === 0) {
      await vscode.window.showInformationMessage('Nothing has run yet.');
      return;
    }
    await vscode.window.showQuickPick(
      entries.map((entry) => ({
        label: entry.event.kind,
        description: new Date(entry.timestamp).toLocaleTimeString(),
        detail: 'text' in entry.event ? entry.event.text.slice(0, 200) : entry.taskId,
      })),
      { title: 'Claude Studio timeline', matchOnDetail: true },
    );
  };

  const showMcpServers = async (): Promise<void> => {
    const command = new TerminalCommand({
      runner: deps.processRunner,
      clock: deps.clock,
      executable: deps.executable,
      args: ['mcp', 'list'],
      cwd: deps.cwd,
    });
    await command.start();

    const servers = parseMcpList(command.output);
    if (servers.length === 0) {
      await vscode.window.showInformationMessage('The CLI reports no MCP servers.');
      return;
    }
    await vscode.window.showQuickPick(
      servers.map((server) => ({
        label: `${server.status === 'connected' ? '$(check)' : '$(warning)'} ${server.name}`,
        description: server.status,
        detail: server.detail ?? server.command,
      })),
      { title: 'MCP servers (owned by the Claude Code CLI)' },
    );
  };

  const gitCommit = async (): Promise<void> => {
    const branch = await currentBranch(deps.processRunner, deps.cwd);
    if (branch === undefined) {
      await vscode.window.showWarningMessage('This workspace is not a git repository.');
      return;
    }

    const files = await changedFiles(deps.processRunner, deps.cwd);
    const staged = summariseForCommitMessage(files);
    if (staged === '') {
      await vscode.window.showInformationMessage('Nothing is staged. Stage something first.');
      return;
    }

    const diff = await stagedDiff(deps.processRunner, deps.cwd);
    const run = deps.engine.plan({
      prompt:
        'Write a commit message for the staged changes below. Reply with the message only — ' +
        'a concise subject line, then a blank line, then the reasoning. No preamble.',
      systemPromptAppend: `Branch: ${branch}\n\nStaged files:\n${staged}\n\nStaged diff:\n${diff.slice(0, 20_000)}`,
    });

    let suggestion = '';
    for await (const event of run.events) {
      if (event.kind === 'text') {
        suggestion += event.text;
      }
    }
    await run.completed;

    const message = await vscode.window.showInputBox({
      title: `Commit on ${branch}`,
      prompt: 'Review the message. Editing it is expected.',
      value: suggestion.trim(),
    });
    if (message === undefined || message.trim() === '') {
      return;
    }

    // The dialog is the confirmation the rule requires. `commit` cannot be
    // reached without it: its request type demands `confirmedByUser: true`.
    const confirmed = await vscode.window.showWarningMessage(
      `Commit ${String(files.filter((file) => file.staged).length)} staged file(s) on ${branch}?`,
      { modal: true },
      'Commit',
    );
    if (confirmed !== 'Commit') {
      return;
    }

    const ok = await commit(deps.processRunner, deps.cwd, { message, confirmedByUser: true });
    logger.info('commit attempted', { branch, ok });
    await (ok
      ? vscode.window.showInformationMessage(`Committed on ${branch}.`)
      : vscode.window.showErrorMessage('git commit failed. See the git output for details.'));
  };

  store.add(
    vscode.commands.registerCommand('claudeStudio.showTimeline', () => void showTimeline()),
  );
  store.add(
    vscode.commands.registerCommand('claudeStudio.showMcpServers', () => void showMcpServers()),
  );
  store.add(vscode.commands.registerCommand('claudeStudio.gitCommit', () => void gitCommit()));

  return store;
}
