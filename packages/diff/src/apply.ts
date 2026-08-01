/**
 * Locating and applying a proposed edit.
 *
 * Pure string work, deliberately: this is the step that decides what actually
 * changes on someone's disk, so it must be testable without an editor.
 *
 * Nothing here is fuzzy. If the document has moved on since the edit was
 * proposed — the user typed, a formatter ran, another edit landed first — the
 * match fails and the caller is told, rather than the closest-looking region
 * being overwritten. A wrong guess here silently corrupts a file.
 */

import { type ProposedEdit } from './types.js';

export interface EditRange {
  readonly start: number;
  readonly end: number;
}

export function locateEdit(documentText: string, edit: ProposedEdit): EditRange[] {
  // `Write` replaces the file wholesale; there is no anchor to search for.
  if (edit.tool === 'Write') {
    return [{ start: 0, end: documentText.length }];
  }
  if (edit.oldText === '') {
    return [];
  }

  const ranges: EditRange[] = [];
  let index = documentText.indexOf(edit.oldText);
  while (index !== -1) {
    ranges.push({ start: index, end: index + edit.oldText.length });
    if (!edit.replaceAll) {
      break;
    }
    index = documentText.indexOf(edit.oldText, index + edit.oldText.length);
  }
  return ranges;
}

/** Returns `undefined` when the edit no longer matches — never a best guess. */
export function applyEditToText(documentText: string, edit: ProposedEdit): string | undefined {
  const ranges = locateEdit(documentText, edit);
  if (ranges.length === 0) {
    return undefined;
  }

  // Applied back to front so earlier offsets stay valid as later ones shift.
  let result = documentText;
  for (const range of [...ranges].reverse()) {
    result = result.slice(0, range.start) + edit.newText + result.slice(range.end);
  }
  return result;
}
