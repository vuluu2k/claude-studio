/**
 * Where a hunk sits in the document, and what may be done to it there.
 *
 * Pure data, no VS Code — the same split `runtime/permission-mode.ts` makes.
 * `inline-review.ts` turns what comes back into `CodeLens` objects and
 * decoration ranges, and that mapping is thin enough to read. Everything that
 * could actually be wrong — which lines a hunk covers once the ones before it
 * have been turned down, which hunk the caret is in — is decided here, where a
 * test can reach it without an editor.
 */

import { COMMAND_ID_PREFIX, COMMAND_IDS } from '@claude-studio/shared';

/**
 * Command ids the lenses and keybindings invoke.
 *
 * The first four are local on purpose. They take a path and a hunk index, so
 * there is no sensible way to invoke them from the palette, and putting them in
 * `COMMAND_IDS` would oblige the manifest to advertise four actions that need
 * arguments nobody can type. The cursor pair is the opposite case and comes
 * from `shared`, where the manifest and the catalogue can be held to it.
 */
export const REVIEW_COMMANDS = {
  acceptHunk: `${COMMAND_ID_PREFIX}.acceptHunk`,
  rejectHunk: `${COMMAND_ID_PREFIX}.rejectHunk`,
  acceptFile: `${COMMAND_ID_PREFIX}.acceptFileChanges`,
  rejectFile: `${COMMAND_ID_PREFIX}.rejectFileChanges`,
  acceptAtCursor: COMMAND_IDS.acceptHunkAtCursor,
  rejectAtCursor: COMMAND_IDS.rejectHunkAtCursor,
} as const;

/** Only what placement needs. The full `DiffHunk` carries removals too. */
export interface PlaceableHunk {
  readonly startLine: number;
  readonly added: readonly string[];
}

export interface HunkPlacement {
  readonly index: number;
  readonly startLine: number;
  /** Inclusive, and never before `startLine`. */
  readonly endLine: number;
  readonly rejected: boolean;
}

/**
 * Clamps each hunk onto a document that may be shorter than the diff expects.
 *
 * Line numbers shift as hunks are rejected, so callers re-place on every change
 * rather than caching: a cached range paints the previous version's lines. A
 * pure deletion has no added lines and still needs somewhere to hang its
 * decision, which is why the span is at least one line.
 */
export function placeHunks(
  hunks: readonly PlaceableHunk[],
  rejected: ReadonlySet<number>,
  documentLineCount: number,
): readonly HunkPlacement[] {
  const lastLine = Math.max(0, documentLineCount - 1);

  return hunks.map((hunk, index) => {
    const startLine = Math.min(Math.max(0, hunk.startLine), lastLine);
    const span = Math.max(1, hunk.added.length);
    return {
      index,
      startLine,
      endLine: Math.min(startLine + span - 1, lastLine),
      rejected: rejected.has(index),
    };
  });
}

/**
 * The hunk the caret is inside, if it is inside one.
 *
 * Containment only — no nearest-match. A keystroke that reaches past the change
 * under the caret to reject a different one further down is the kind of help
 * nobody asks for twice, and the lenses are right there for the deliberate
 * case.
 */
export function hunkAtLine(placements: readonly HunkPlacement[], line: number): number | undefined {
  return placements.find((placement) => line >= placement.startLine && line <= placement.endLine)
    ?.index;
}

export interface LensSpec {
  readonly line: number;
  readonly title: string;
  readonly command: string;
  readonly arguments: readonly unknown[];
}

/**
 * What to offer, per hunk.
 *
 * A rejected hunk offers only its undo: "Reject" next to a change that is
 * already gone is a button for something that has happened.
 *
 * File-level actions ride on the first hunk rather than taking a line of their
 * own, and only appear when there is more than one hunk — on a single-hunk file
 * "Accept file" and "Accept" do the same thing, and offering both would ask the
 * user to tell apart two words for one outcome.
 */
export function lensSpecs(path: string, placements: readonly HunkPlacement[]): readonly LensSpec[] {
  const specs: LensSpec[] = [];

  for (const placement of placements) {
    const { index, startLine, rejected } = placement;

    if (rejected) {
      specs.push({
        line: startLine,
        title: '$(discard) Put back',
        command: REVIEW_COMMANDS.rejectHunk,
        arguments: [path, index, false],
      });
    } else {
      specs.push(
        {
          line: startLine,
          title: '$(check) Accept',
          command: REVIEW_COMMANDS.acceptHunk,
          arguments: [path, index],
        },
        {
          line: startLine,
          title: '$(x) Reject',
          command: REVIEW_COMMANDS.rejectHunk,
          arguments: [path, index, true],
        },
      );
    }

    if (index === 0 && placements.length > 1) {
      specs.push(
        {
          line: startLine,
          title: `$(check-all) Accept file (${String(placements.length)})`,
          command: REVIEW_COMMANDS.acceptFile,
          arguments: [path],
        },
        {
          line: startLine,
          title: '$(close-all) Reject file',
          command: REVIEW_COMMANDS.rejectFile,
          arguments: [path],
        },
      );
    }
  }

  return specs;
}
