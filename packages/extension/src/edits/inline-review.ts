/**
 * Accept and reject, in the file itself.
 *
 * A panel that lists diffs is a second place to read code. The change is in the
 * editor already — the reader is looking at it — so the decision belongs there
 * too, at the granularity the change actually has: a hunk.
 *
 * Three scopes, and they are not three sizes of the same thing:
 *
 * - **Hunk** is the real unit. A run rarely produces one change you feel the
 *   same way about all the way through.
 * - **File** is a convenience for a file you have finished reading.
 * - **All** is for the case where you glanced and it is obviously right, or
 *   obviously not.
 *
 * Rejecting rewrites the file from the checkpoint with that hunk left out.
 * Accepting does nothing to disk — the change is already there — so it only
 * takes the decoration away. That asymmetry is the mechanism, not an oversight:
 * this reviews what has been written, not what might be.
 */

import { type ILogger, DisposableStore, type IDisposable } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { type Composer } from './composer.js';

export const INLINE_REVIEW_CONTEXT_KEY = 'claudeStudio.inlineReviewActive';

export interface InlineReviewDeps {
  readonly composer: Composer;
  readonly logger: ILogger;
  /** Absolute workspace root, for turning a review path into a document URI. */
  readonly workspaceRoot: string | undefined;
}

/** Commands the lenses invoke. Internal: they take positional arguments. */
const COMMANDS = {
  acceptHunk: 'claudeStudio.acceptHunk',
  rejectHunk: 'claudeStudio.rejectHunk',
  acceptFile: 'claudeStudio.acceptFileChanges',
  rejectFile: 'claudeStudio.rejectFileChanges',
} as const;

export function registerInlineReview(deps: InlineReviewDeps): IDisposable {
  const store = new DisposableStore();
  const logger = deps.logger.child('inline-review');
  const { composer } = deps;

  /**
   * Whole-line tints matching the diff editor's, so a reviewed change looks
   * like a diff rather than like a new kind of highlight.
   */
  const addedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.insertedTextBackground'),
    isWholeLine: true,
  });
  const rejectedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground'),
    isWholeLine: true,
    after: {
      contentText: '  left out',
      color: new vscode.ThemeColor('descriptionForeground'),
    },
  });
  store.add(addedStyle);
  store.add(rejectedStyle);

  const uriFor = (path: string): vscode.Uri =>
    deps.workspaceRoot === undefined || path.startsWith('/')
      ? vscode.Uri.file(path)
      : vscode.Uri.joinPath(vscode.Uri.file(deps.workspaceRoot), path);

  /** The review path a document corresponds to, if it is under review. */
  const pathFor = (document: vscode.TextDocument): string | undefined =>
    composer.paths.find((candidate) => uriFor(candidate).fsPath === document.uri.fsPath);

  const repaint = (): void => {
    for (const editor of vscode.window.visibleTextEditors) {
      const path = pathFor(editor.document);
      const diff = path === undefined ? undefined : composer.diffFor(path);
      if (path === undefined || diff === undefined) {
        editor.setDecorations(addedStyle, []);
        editor.setDecorations(rejectedStyle, []);
        continue;
      }

      const rejected = composer.rejectedHunks(path);
      const live: vscode.Range[] = [];
      const declined: vscode.Range[] = [];

      // Line numbers shift as hunks are rejected, so the file is re-diffed on
      // every change and the ranges are read from the *current* diff. Caching
      // them would paint the previous version's lines.
      for (const [index, hunk] of diff.hunks.entries()) {
        const start = Math.min(hunk.startLine, Math.max(0, editor.document.lineCount - 1));
        const length = Math.max(1, hunk.added.length);
        const end = Math.min(start + length - 1, editor.document.lineCount - 1);
        const range = new vscode.Range(start, 0, end, 0);
        (rejected.has(index) ? declined : live).push(range);
      }

      editor.setDecorations(addedStyle, live);
      editor.setDecorations(rejectedStyle, declined);
    }

    void vscode.commands.executeCommand(
      'setContext',
      INLINE_REVIEW_CONTEXT_KEY,
      composer.paths.length > 0,
    );
  };

  composer.onChanged(repaint);
  store.add(vscode.window.onDidChangeVisibleTextEditors(repaint));

  /**
   * One lens per hunk, plus a file-level pair on the first.
   *
   * CodeLens rather than a hover or a status bar item: it sits on the line the
   * change is on, it is keyboard reachable, and VS Code keeps it positioned as
   * the document moves under it.
   */
  const lenses: vscode.CodeLensProvider = {
    provideCodeLenses: (document) => {
      const path = pathFor(document);
      const diff = path === undefined ? undefined : composer.diffFor(path);
      if (path === undefined || diff === undefined || diff.hunks.length === 0) {
        return [];
      }

      const rejected = composer.rejectedHunks(path);
      const result: vscode.CodeLens[] = [];

      for (const [index, hunk] of diff.hunks.entries()) {
        const line = Math.min(hunk.startLine, Math.max(0, document.lineCount - 1));
        const range = new vscode.Range(line, 0, line, 0);
        const declined = rejected.has(index);

        result.push(
          new vscode.CodeLens(range, {
            title: declined ? '$(discard) Put back' : '$(check) Accept',
            command: declined ? COMMANDS.rejectHunk : COMMANDS.acceptHunk,
            arguments: [path, index, declined ? false : undefined],
          }),
        );
        if (!declined) {
          result.push(
            new vscode.CodeLens(range, {
              title: '$(x) Reject',
              command: COMMANDS.rejectHunk,
              arguments: [path, index, true],
            }),
          );
        }
        // File-level actions ride on the first hunk rather than getting a line
        // of their own, which would push the code down by one.
        if (index === 0 && diff.hunks.length > 1) {
          result.push(
            new vscode.CodeLens(range, {
              title: `$(check-all) Accept file (${String(diff.hunks.length)})`,
              command: COMMANDS.acceptFile,
              arguments: [path],
            }),
            new vscode.CodeLens(range, {
              title: '$(close-all) Reject file',
              command: COMMANDS.rejectFile,
              arguments: [path],
            }),
          );
        }
      }
      return result;
    },
  };

  store.add(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, lenses));

  const failSoft = (what: string, run: () => Promise<void>): void => {
    void run().catch((error: unknown) => {
      logger.error(`failed to ${what}`, error);
      void vscode.window.showErrorMessage(`Claude Studio could not ${what}.`);
    });
  };

  store.add(
    vscode.commands.registerCommand(COMMANDS.acceptHunk, (path: string, index: number) => {
      // Accepting is taking the rejection back if there was one, and otherwise
      // nothing at all: the change is already on disk.
      failSoft('accept that change', () => composer.decideHunk(path, index, false));
    }),
  );
  store.add(
    vscode.commands.registerCommand(
      COMMANDS.rejectHunk,
      // The third argument comes from a lens and is `unknown` at this boundary:
      // a command is invocable from the palette, where nobody passes it.
      (path: string, index: number, rejected?: unknown) => {
        const turnDown = rejected === undefined ? true : rejected === true;
        failSoft('reject that change', () => composer.decideHunk(path, index, turnDown));
      },
    ),
  );
  store.add(
    vscode.commands.registerCommand(COMMANDS.acceptFile, (path: string) => {
      failSoft('accept this file', () => composer.decideFileHunks(path, false));
    }),
  );
  store.add(
    vscode.commands.registerCommand(COMMANDS.rejectFile, (path: string) => {
      failSoft('reject this file', () => composer.decideFileHunks(path, true));
    }),
  );

  return store;
}
