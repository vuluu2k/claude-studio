/**
 * Opens a proposal in VS Code's own diff editor.
 *
 * Hand-rolling a diff view would mean reimplementing syntax highlighting,
 * folding, navigation and accessibility that the editor already has. The
 * decorations Cmd+K draws are for the *inline* experience; this is for looking
 * at a change properly.
 *
 * Both sides are virtual documents. Writing a temporary file would put a
 * proposal on disk before the user accepted it, which is the one thing
 * mechanism (iv) exists to avoid.
 */

import { applyEditToText, type ProposedEdit } from '@claude-studio/diff';
import { DisposableStore, type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { DIFF_SCHEME, DiffContentRegistry, diffKey } from './diff-content.js';

export interface DiffViewer extends vscode.Disposable {
  /** Opens the diff editor for one proposal. Resolves once it is showing. */
  show(edit: ProposedEdit, currentText: string): Promise<void>;
}

export function registerDiffViewer(logger: ILogger): DiffViewer {
  const store = new DisposableStore();
  const registry = new DiffContentRegistry();
  let nextId = 0;

  store.add(
    vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, {
      provideTextDocumentContent: (uri) => registry.get(uri.query) ?? '',
    }),
  );

  const show = async (edit: ProposedEdit, currentText: string): Promise<void> => {
    const after = applyEditToText(currentText, edit);
    if (after === undefined) {
      await vscode.window.showWarningMessage(
        'This proposal no longer matches the file, so there is nothing to compare.',
      );
      return;
    }

    const proposalId = `p${String(nextId)}`;
    nextId += 1;
    registry.register(proposalId, currentText, after);

    // The path rides in the URI path so the editor tab reads `a.ts`, not an id.
    const uriFor = (side: 'before' | 'after'): vscode.Uri =>
      vscode.Uri.parse(`${DIFF_SCHEME}:${edit.path}`).with({ query: diffKey(proposalId, side) });

    const label = `${vscode.workspace.asRelativePath(edit.path, false)} — proposed`;
    await vscode.commands.executeCommand('vscode.diff', uriFor('before'), uriFor('after'), label, {
      preview: true,
    });
    logger.debug('opened proposal diff', { path: edit.path, proposalId });
  };

  return {
    show,
    dispose: () => {
      // Contents outlive nothing: a reloaded window must not inherit proposals.
      registry.clear();
      store.dispose();
    },
  };
}
