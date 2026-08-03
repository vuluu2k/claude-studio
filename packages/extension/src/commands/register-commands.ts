/**
 * Wires the command catalogue to behaviour, then bridges it to VS Code.
 *
 * Every command follows the same shape: gather a prompt, attach the current
 * editor context, enqueue a task. The queue and engine do the rest, so adding
 * a command means adding a row to `COMMAND_PROMPTS`, not a new code path.
 */

import {
  type CommandBus,
  type CommandDescriptor,
  Commands,
  type PromptPayload,
  type TaskQueue,
} from '@claude-studio/core';
import {
  DisposableStore,
  type IDisposable,
  type ILogger,
  type TaskKind,
  type TaskState,
} from '@claude-studio/shared';
import { type ContextEngine } from '@claude-studio/context';
import * as vscode from 'vscode';

import { CONFIG_SECTION } from '../vscode/configuration.js';
import { deriveTaskTitle } from '../runtime/task-title.js';
import { type SidebarViewProvider } from '../views/sidebar-view-provider.js';

interface PromptSpec {
  readonly kind: TaskKind;
  /** Shown when the command is invoked without a prompt. */
  readonly inputPrompt: string;
  /** Wraps the user's words into the actual instruction sent to the engine. */
  readonly instruction: (userInput: string) => string;
  /** Commands that operate on the editor refuse to run without one. */
  readonly requiresEditor: boolean;
}

interface PromptCommand {
  readonly descriptor: CommandDescriptor<PromptPayload, void>;
  readonly spec: PromptSpec;
}

const PROMPT_COMMANDS: readonly PromptCommand[] = [
  {
    descriptor: Commands.ask,
    spec: {
      kind: 'ask',
      inputPrompt: 'Ask Claude about this workspace',
      instruction: (input) => input,
      requiresEditor: false,
    },
  },
  {
    descriptor: Commands.edit,
    spec: {
      kind: 'edit',
      inputPrompt: 'Describe the change you want',
      instruction: (input) => `Propose an edit for the selection or active file: ${input}`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.explain,
    spec: {
      kind: 'explain',
      inputPrompt: 'What should Claude explain? (optional)',
      instruction: (input) =>
        input === ''
          ? 'Explain the selected code, or the active file if nothing is selected.'
          : `Explain the selected code, focusing on: ${input}`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.refactor,
    spec: {
      kind: 'refactor',
      inputPrompt: 'What should the refactor achieve?',
      instruction: (input) => `Propose a refactor of the selection or active file: ${input}`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.generateTest,
    spec: {
      kind: 'test',
      inputPrompt: 'Anything specific the tests should cover? (optional)',
      instruction: (input) =>
        `Propose tests for the selected code or active file.${input === '' ? '' : ` Focus on: ${input}`} Match the existing test framework and conventions in this repository.`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.optimize,
    spec: {
      kind: 'optimize',
      inputPrompt: 'What should be optimised? (optional)',
      instruction: (input) =>
        `Find performance problems in the selected code or active file and propose fixes.${input === '' ? '' : ` Focus on: ${input}`}`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.review,
    spec: {
      kind: 'review',
      inputPrompt: 'What should the review focus on? (optional)',
      instruction: (input) =>
        `Review the current changes for correctness, edge cases and regressions.${input === '' ? '' : ` Focus on: ${input}`}`,
      requiresEditor: false,
    },
  },
  {
    descriptor: Commands.searchContext,
    spec: {
      kind: 'ask',
      inputPrompt: 'What are you looking for?',
      instruction: (input) =>
        `Find where '${input}' lives in this workspace. Report file paths with line numbers and a one-line summary of each hit.`,
      requiresEditor: false,
    },
  },
  {
    descriptor: Commands.fixDiagnostics,
    spec: {
      kind: 'edit',
      inputPrompt: 'Anything to add about the errors? (optional)',
      instruction: (input) =>
        `Diagnose the reported problems in the active file and propose fixes.${input === '' ? '' : ` Additional context: ${input}`}`,
      requiresEditor: true,
    },
  },
  {
    descriptor: Commands.explainError,
    spec: {
      kind: 'explain',
      inputPrompt: 'Paste the error, or leave empty to use the current diagnostics',
      instruction: (input) =>
        input === ''
          ? 'Explain the diagnostics reported in the active file and what causes them.'
          : `Explain this error and what causes it:\n\n${input}`,
      requiresEditor: false,
    },
  },
];

export interface RegisterCommandsDeps {
  readonly commandBus: CommandBus;
  readonly taskQueue: TaskQueue;
  readonly sidebar: SidebarViewProvider;
  readonly contextEngine: ContextEngine;
  readonly logger: ILogger;
  /** Injected so tests can drive the commands without VS Code's UI. */
  readonly askForInput?: (prompt: string) => Promise<string | undefined>;
}

export function registerCommands(deps: RegisterCommandsDeps): IDisposable {
  const store = new DisposableStore();
  const { commandBus, taskQueue, sidebar, logger } = deps;
  const askForInput =
    deps.askForInput ??
    ((prompt: string): Promise<string | undefined> =>
      Promise.resolve(vscode.window.showInputBox({ prompt, ignoreFocusOut: true })));

  /** Shared body for every prompt-driven command. */
  const runPromptCommand = async (spec: PromptSpec, payload: PromptPayload): Promise<void> => {
    if (spec.requiresEditor && vscode.window.activeTextEditor === undefined) {
      sidebar.notify('warning', 'Open a file first — this command works on the active editor.');
      return;
    }

    let userInput = payload.prompt;
    if (userInput === undefined) {
      const answer = await askForInput(spec.inputPrompt);
      if (answer === undefined) {
        return; // User dismissed the box.
      }
      userInput = answer;
    }

    const trimmed = userInput.trim();
    // Ranked and budgeted, not a dump. A failed source never fails the prompt.
    const context = await deps.contextEngine.collect();
    const contextText = context.text;
    const prompt = spec.instruction(trimmed);

    taskQueue.enqueue({
      kind: spec.kind,
      title: deriveTaskTitle(trimmed === '' ? spec.inputPrompt : trimmed),
      prompt,
      ...(contextText === '' ? {} : { systemPromptAppend: contextText }),
    });
    await sidebar.reveal();
  };

  for (const { descriptor, spec } of PROMPT_COMMANDS) {
    store.add(
      commandBus.register(descriptor, (payload: PromptPayload) => runPromptCommand(spec, payload)),
    );
  }

  store.add(
    commandBus.register(Commands.continue, async (payload) => {
      const prompt = payload.prompt ?? (await askForInput('Continue with…'));
      if (prompt === undefined || prompt.trim() === '') {
        return;
      }
      const latest = taskQueue.snapshots.find((task) => task.sessionId !== undefined);
      if (!latest?.sessionId) {
        sidebar.notify('warning', 'No previous session to continue in this workspace.');
        return;
      }
      taskQueue.enqueue({
        kind: 'ask',
        title: deriveTaskTitle(prompt),
        prompt,
        resumeSessionId: latest.sessionId,
      });
      await sidebar.reveal();
    }),
  );

  store.add(
    commandBus.register(Commands.resume, async ({ sessionId, prompt }) => {
      taskQueue.enqueue({
        kind: 'ask',
        title: deriveTaskTitle(prompt),
        prompt,
        resumeSessionId: sessionId,
      });
      await sidebar.reveal();
    }),
  );

  store.add(
    commandBus.register(Commands.cancel, ({ runId }) => {
      const cancellable = taskQueue.snapshots.filter(
        (task) => task.runId !== undefined && !TERMINAL.has(task.state),
      );
      const targets =
        runId === undefined ? cancellable : cancellable.filter((task) => task.runId === runId);

      if (targets.length === 0) {
        sidebar.notify('info', 'Nothing is running.');
        return;
      }
      for (const task of targets) {
        taskQueue.cancel(task.id);
      }
      logger.info('cancelled tasks', { count: targets.length });
    }),
  );

  store.add(
    commandBus.register(Commands.workspaceSummary, async () => {
      taskQueue.enqueue({
        kind: 'ask',
        title: 'Workspace summary',
        prompt:
          'Summarise this workspace: its purpose, stack, entry points, and how the main packages relate. Read only what you need.',
      });
      await sidebar.reveal();
    }),
  );

  store.add(
    commandBus.register(Commands.openSettings, async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', CONFIG_SECTION);
    }),
  );

  store.add(
    commandBus.register(Commands.openMemory, async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (folder === undefined) {
        sidebar.notify('warning', 'Open a folder before editing workspace memory.');
        return;
      }
      const memory = vscode.Uri.joinPath(folder.uri, 'CLAUDE.md');
      // Opened even when absent: an untitled-but-named document is how VS Code
      // lets you create a file by saving it, and refusing here would mean the
      // command only works for workspaces that already have memory.
      const document = await vscode.workspace
        .openTextDocument(memory)
        .then(undefined, async () => vscode.workspace.openTextDocument({ language: 'markdown' }));
      await vscode.window.showTextDocument(document);
    }),
  );

  // Bridge every registered command into VS Code's palette and keybindings.
  for (const descriptor of commandBus.registered) {
    store.add(
      vscode.commands.registerCommand(descriptor.id, (payload: unknown) =>
        commandBus.executeById(descriptor.id, payload ?? {}),
      ),
    );
  }

  return store;
}

const TERMINAL: ReadonlySet<TaskState> = new Set<TaskState>(['completed', 'failed', 'cancelled']);
