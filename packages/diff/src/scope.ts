/**
 * Workspace scoping for proposed edits.
 *
 * The design spec says writes outside the workspace root must always be asked
 * about, never auto-applied. Nothing enforced that until now: an `Edit`
 * proposing a change to `/etc/hosts` would have been applied like any other.
 *
 * The check is a pure path comparison so the cases that matter are covered by
 * fast tests — in particular the sibling-prefix trap, where a naive
 * `startsWith` lets `/repo-secrets` pass as being inside `/repo`.
 */

import { isAbsolute, relative, resolve } from 'node:path';

import { type ProposedEdit } from './types.js';

export function isInsideWorkspace(root: string | undefined, path: string): boolean {
  // A relative path cannot be checked without assuming what it is relative to,
  // and guessing wrong here means writing to the wrong file.
  if (root === undefined || !isAbsolute(path)) {
    return false;
  }

  const between = relative(resolve(root), resolve(path));
  // Empty means the path *is* the root. A leading `..` means it climbs out.
  // An absolute result means the two are on different roots entirely.
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
}

export interface ScopedEdits {
  readonly inside: readonly ProposedEdit[];
  readonly outside: readonly ProposedEdit[];
}

/**
 * Splits proposals by whether they may be applied without asking.
 *
 * `outside` is not "rejected" — it is "needs a decision the automatic path is
 * not allowed to make". The caller surfaces it; it never silently drops it,
 * because an edit the user never hears about is indistinguishable from a bug.
 */
export function partitionByScope(
  root: string | undefined,
  edits: readonly ProposedEdit[],
): ScopedEdits {
  const inside: ProposedEdit[] = [];
  const outside: ProposedEdit[] = [];

  for (const edit of edits) {
    (isInsideWorkspace(root, edit.path) ? inside : outside).push(edit);
  }

  return { inside, outside };
}
