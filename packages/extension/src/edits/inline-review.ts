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
 * - **File** is how you finish with a file: it settles the file's place in the
 *   review, which is what the sidebar bar counts down.
 * - **All** lives in the sidebar, because it is about the run rather than about
 *   anything you can point at in a document.
 *
 * Rejecting rewrites the file from the checkpoint with that hunk left out.
 * Accepting does nothing to disk — the change is already there — so it only
 * takes the decoration away. That asymmetry is the mechanism, not an oversight:
 * this reviews what has been written, not what might be.
 *
 * Placement and lens content live in `hunk-lenses.ts`. What is left here is the
 * editor wiring: decorations, a provider, four commands and two keybindings.
 */

import { type ILogger, DisposableStore, type IDisposable } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { type Composer } from './composer.js';
import { hunkAtLine, lensSpecs, placeHunks, REVIEW_COMMANDS } from './hunk-lenses.js';

export const INLINE_REVIEW_CONTEXT_KEY = 'claudeStudio.inlineReviewActive';

export interface InlineReviewDeps {
  readonly composer: Composer;
  readonly logger: ILogger;
  /** Absolute workspace root, for turning a review path into a document URI. */
  readonly workspaceRoot: string | undefined;
  /** Where the gutter icons are shipped. */
  readonly extensionUri: vscode.Uri;
}

export function registerInlineReview(deps: InlineReviewDeps): IDisposable {
  const store = new DisposableStore();
  const logger = deps.logger.child('inline-review');
  const { composer } = deps;

  const iconFor = (theme: 'light' | 'dark', name: string): vscode.Uri =>
    vscode.Uri.joinPath(deps.extensionUri, 'resources', 'review', theme, `${name}.svg`);

  /**
   * Whole-line tints matching the diff editor's, so a reviewed change looks
   * like a diff rather than like a new kind of highlight.
   *
   * The gutter bar and the overview ruler answer a different question from the
   * tint: not "what is this line" but "where are the others". A gutter icon is
   * an image file and cannot read a `ThemeColor`, which is why these ship in
   * light and dark rather than being tinted at runtime.
   */
  const addedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.insertedTextBackground'),
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.addedForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Left,
    light: { gutterIconPath: iconFor('light', 'pending'), gutterIconSize: 'contain' },
    dark: { gutterIconPath: iconFor('dark', 'pending'), gutterIconSize: 'contain' },
  });
  const rejectedStyle = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground'),
    isWholeLine: true,
    after: {
      contentText: '  left out',
      color: new vscode.ThemeColor('descriptionForeground'),
    },
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.deletedForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Left,
    light: { gutterIconPath: iconFor('light', 'rejected'), gutterIconSize: 'contain' },
    dark: { gutterIconPath: iconFor('dark', 'rejected'), gutterIconSize: 'contain' },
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

  /**
   * Where every hunk of a document currently sits.
   *
   * Recomputed rather than cached: rejecting a hunk rewrites the file, so every
   * line number after it moves.
   */
  const placementsFor = (document: vscode.TextDocument) => {
    const path = pathFor(document);
    const diff = path === undefined ? undefined : composer.diffFor(path);
    if (path === undefined || diff === undefined) {
      return undefined;
    }
    return {
      path,
      placements: placeHunks(diff.hunks, composer.rejectedHunks(path), document.lineCount),
    };
  };

  const repaint = (): void => {
    for (const editor of vscode.window.visibleTextEditors) {
      const found = placementsFor(editor.document);
      if (found === undefined) {
        editor.setDecorations(addedStyle, []);
        editor.setDecorations(rejectedStyle, []);
        continue;
      }

      const live: vscode.Range[] = [];
      const declined: vscode.Range[] = [];
      for (const placement of found.placements) {
        const range = new vscode.Range(placement.startLine, 0, placement.endLine, 0);
        (placement.rejected ? declined : live).push(range);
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
   * CodeLens rather than a hover or a status bar item: it sits on the line the
   * change is on, it is keyboard reachable, and VS Code keeps it positioned as
   * the document moves under it.
   */
  const lenses: vscode.CodeLensProvider = {
    provideCodeLenses: (document) => {
      const found = placementsFor(document);
      if (found === undefined) {
        return [];
      }
      return lensSpecs(found.path, found.placements).map(
        (spec) =>
          new vscode.CodeLens(new vscode.Range(spec.line, 0, spec.line, 0), {
            title: spec.title,
            command: spec.command,
            arguments: [...spec.arguments],
          }),
      );
    },
  };

  store.add(vscode.languages.registerCodeLensProvider({ scheme: 'file' }, lenses));

  const failSoft = (what: string, run: () => Promise<void>): void => {
    void run().catch((error: unknown) => {
      logger.error(`failed to ${what}`, error);
      void vscode.window.showErrorMessage(`Claude Studio could not ${what}.`);
    });
  };

  /**
   * Runs a hunk decision for whatever the caret is currently inside.
   *
   * Nothing under the caret is reported rather than guessed at: a keystroke
   * that silently reaches for the nearest change would eventually reject one
   * the user was not looking at.
   */
  const decideAtCursor = (rejected: boolean): void => {
    const editor = vscode.window.activeTextEditor;
    const found = editor === undefined ? undefined : placementsFor(editor.document);
    if (editor === undefined || found === undefined) {
      void vscode.window.showInformationMessage('This file has no changes under review.');
      return;
    }

    const index = hunkAtLine(found.placements, editor.selection.active.line);
    if (index === undefined) {
      void vscode.window.showInformationMessage('Put the caret on a change first.');
      return;
    }

    failSoft(rejected ? 'reject that change' : 'accept that change', () =>
      composer.decideHunk(found.path, index, rejected),
    );
  };

  store.add(
    vscode.commands.registerCommand(REVIEW_COMMANDS.acceptHunk, (path: string, index: number) => {
      // Accepting is taking the rejection back if there was one, and otherwise
      // nothing at all: the change is already on disk.
      failSoft('accept that change', () => composer.decideHunk(path, index, false));
    }),
  );
  store.add(
    vscode.commands.registerCommand(
      REVIEW_COMMANDS.rejectHunk,
      // The third argument comes from a lens and is `unknown` at this boundary:
      // a command is invocable from the palette, where nobody passes it.
      (path: string, index: number, rejected?: unknown) => {
        const turnDown = rejected === undefined ? true : rejected === true;
        failSoft('reject that change', () => composer.decideHunk(path, index, turnDown));
      },
    ),
  );
  store.add(
    vscode.commands.registerCommand(REVIEW_COMMANDS.acceptFile, (path: string) => {
      // Only the file's standing in the review changes. The hunks the user
      // turned down stay down: "accept this file" means keep it as it now
      // reads, not undo the reading that got it there.
      failSoft('accept this file', () => composer.decide('accepted', path));
    }),
  );
  store.add(
    vscode.commands.registerCommand(REVIEW_COMMANDS.rejectFile, (path: string) => {
      failSoft('reject this file', async () => {
        // Turned down hunk by hunk first, so the file visibly reverts now
        // rather than at the end of the review, and then settled so the
        // sidebar stops counting it.
        await composer.decideFileHunks(path, true);
        await composer.decide('rejected', path);
      });
    }),
  );
  store.add(
    vscode.commands.registerCommand(REVIEW_COMMANDS.acceptAtCursor, () => {
      decideAtCursor(false);
    }),
  );
  store.add(
    vscode.commands.registerCommand(REVIEW_COMMANDS.rejectAtCursor, () => {
      decideAtCursor(true);
    }),
  );

  return store;
}
