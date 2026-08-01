/**
 * Cmd+K inline edit.
 *
 * Mechanism (iv), established by spike V1: the engine runs under `manual`, so
 * the CLI announces each edit as a `tool_use` block and its own write is
 * refused. This module renders the proposal in the buffer and applies a
 * `WorkspaceEdit` only once the user presses Tab.
 *
 * The file is never touched before that. Esc leaves it exactly as it was.
 */

import { type ClaudeEngine } from '@claude-studio/core';
import {
  applyEditToText,
  isInsideWorkspace,
  locateEdit,
  type ProposedEdit,
} from '@claude-studio/diff';
import { DisposableStore, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { registerDiffViewer } from './diff-viewer.js';
import { collectProposedEdits } from './edit-collector.js';

const INLINE_EDIT_COMMAND = 'claudeStudio.inlineEdit';
const ACCEPT_COMMAND = 'claudeStudio.acceptInlineEdit';
const REJECT_COMMAND = 'claudeStudio.rejectInlineEdit';
const SHOW_DIFF_COMMAND = 'claudeStudio.showProposedDiff';
/** Gates the Tab/Esc keybindings so they only bind while a proposal is showing. */
const ACTIVE_CONTEXT_KEY = 'claudeStudio.inlineEditActive';

export interface InlineEditDeps {
  readonly engine: ClaudeEngine;
  readonly logger: ILogger;
}

/**
 * One Cmd+K turn: its decorations, its run, and the proposals it produced.
 *
 * Everything allocated here is disposed together. A leaked
 * `TextEditorDecorationType` keeps painting over the editor after the session
 * that made it is gone.
 */
class InlineEditSession {
  readonly #store = new DisposableStore();
  readonly #edits: ProposedEdit[] = [];
  readonly #document: vscode.TextDocument;

  readonly removedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground'),
    isWholeLine: true,
  });
  readonly addedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.insertedTextBackground'),
    isWholeLine: true,
    after: {
      contentText: '  ⇥ accept · esc discard',
      color: new vscode.ThemeColor('descriptionForeground'),
    },
  });

  constructor(document: vscode.TextDocument) {
    this.#document = document;
    this.#store.add(this.removedStyle);
    this.#store.add(this.addedStyle);
  }

  get edits(): readonly ProposedEdit[] {
    return this.#edits;
  }

  add(disposable: vscode.Disposable): void {
    this.#store.add(disposable);
  }

  /** Paints the region the edit would replace. Nothing is written yet. */
  show(edit: ProposedEdit, editor: vscode.TextEditor): void {
    this.#edits.push(edit);

    const ranges = locateEdit(this.#document.getText(), edit).map(
      (range) =>
        new vscode.Range(
          this.#document.positionAt(range.start),
          this.#document.positionAt(range.end),
        ),
    );
    editor.setDecorations(this.removedStyle, ranges);
    editor.setDecorations(this.addedStyle, ranges.slice(0, 1));
  }

  clear(editor: vscode.TextEditor): void {
    editor.setDecorations(this.removedStyle, []);
    editor.setDecorations(this.addedStyle, []);
  }

  dispose(): void {
    this.#store.dispose();
  }
}

export function registerInlineEdit(deps: InlineEditDeps): vscode.Disposable {
  const store = new DisposableStore();
  const logger = deps.logger.child('inline-edit');
  let session: InlineEditSession | undefined;

  const setActive = (active: boolean): void => {
    void vscode.commands.executeCommand('setContext', ACTIVE_CONTEXT_KEY, active);
  };

  const end = (): void => {
    const editor = vscode.window.activeTextEditor;
    if (session && editor) {
      session.clear(editor);
    }
    session?.dispose();
    session = undefined;
    setActive(false);
  };

  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const diffViewer = registerDiffViewer(logger);
  store.add(diffViewer);

  const start = async (): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      await vscode.window.showInformationMessage('Open a file first.');
      return;
    }

    const instruction = await vscode.window.showInputBox({
      title: 'Claude Studio — inline edit',
      prompt: 'What should change?',
      placeHolder: 'e.g. extract this into a helper',
    });
    if (instruction === undefined || instruction.trim() === '') {
      return;
    }

    end(); // A second Cmd+K replaces the first proposal rather than stacking.
    const active = new InlineEditSession(editor.document);
    session = active;

    const selected = editor.document.getText(editor.selection);
    const run = deps.engine.edit({
      prompt: instruction,
      systemPromptAppend: [
        `File: ${vscode.workspace.asRelativePath(editor.document.uri, false)}`,
        selected === '' ? '' : `Selected code:\n\`\`\`\n${selected}\n\`\`\``,
      ]
        .filter((part) => part !== '')
        .join('\n\n'),
    });
    active.add(run);

    try {
      await collectProposedEdits(run.events, (edit) => {
        // The spec requires that a write outside the workspace root is never
        // applied automatically. Refusing here rather than at accept time means
        // the user is never shown a diff they are not allowed to take.
        if (!isInsideWorkspace(workspaceRoot, edit.path)) {
          logger.warn('refused an edit outside the workspace root', { path: edit.path });
          void vscode.window.showWarningMessage(
            `Claude proposed a change to ${edit.path}, which is outside this workspace. It was not applied.`,
          );
          return;
        }
        active.show(edit, editor);
        setActive(true);
      });
      const summary = await run.completed;
      if (active.edits.length === 0) {
        await vscode.window.showInformationMessage(
          summary.outcome === 'success'
            ? 'Claude proposed no changes.'
            : `Inline edit failed: ${summary.errorMessage ?? 'unknown error'}`,
        );
        end();
      }
    } catch (error) {
      logger.error('inline edit failed', {
        reason: error instanceof Error ? error.message : String(error),
      });
      end();
    }
  };

  const accept = async (): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    if (!session || !editor) {
      return;
    }

    const workspaceEdit = new vscode.WorkspaceEdit();
    let applied = 0;
    let stale = 0;

    for (const edit of session.edits) {
      const text = editor.document.getText();
      const next = applyEditToText(text, edit);
      if (next === undefined) {
        // The document moved on since the proposal. Refusing is the only safe
        // answer: overwriting the closest-looking region corrupts the file.
        stale += 1;
        continue;
      }
      workspaceEdit.replace(
        editor.document.uri,
        new vscode.Range(editor.document.positionAt(0), editor.document.positionAt(text.length)),
        next,
      );
      applied += 1;
    }

    end();
    if (applied > 0) {
      await vscode.workspace.applyEdit(workspaceEdit);
    }
    if (stale > 0) {
      await vscode.window.showWarningMessage(
        `${String(stale)} proposed edit(s) no longer match this file and were not applied.`,
      );
    }
  };

  // Decorations are the inline experience; this is for looking at the change
  // properly, in the editor's own diff view.
  const showDiff = async (): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    const proposed = session?.edits[0];
    if (!editor || proposed === undefined) {
      await vscode.window.showInformationMessage('There is no proposed change to show.');
      return;
    }
    await diffViewer.show(proposed, editor.document.getText());
  };

  store.add(vscode.commands.registerCommand(SHOW_DIFF_COMMAND, () => void showDiff()));
  store.add(vscode.commands.registerCommand(INLINE_EDIT_COMMAND, () => void start()));
  store.add(vscode.commands.registerCommand(ACCEPT_COMMAND, () => void accept()));
  store.add(
    vscode.commands.registerCommand(REJECT_COMMAND, () => {
      end();
    }),
  );
  store.add({ dispose: end });

  return store;
}
