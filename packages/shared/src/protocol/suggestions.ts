/**
 * What `@` offers.
 *
 * The menu used to be a list of paths: a glob over filenames, sorted
 * alphabetically. That matches filenames and nothing else, so typing the name
 * of a function returned nothing and the ordering had no relationship to what
 * the user was working on.
 *
 * A suggestion now carries what it is, so the menu can draw it — a class and a
 * file should not look the same — and the host ranks before sending, because
 * the webview has neither a filesystem nor a language server.
 *
 * The kinds are ours rather than VS Code's `SymbolKind`: `shared` must stay
 * free of editor types, and a stable vocabulary is what lets the webview map to
 * an icon without importing anything.
 */

export const SUGGESTION_KINDS = [
  'file',
  'folder',
  'class',
  'interface',
  'function',
  'method',
  'property',
  'variable',
  'constant',
  'enum',
  'type',
  'module',
] as const;

export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

export interface ContextSuggestion {
  /** Inserted into the prompt. A path, or `path#symbol` for a symbol. */
  readonly value: string;
  /** What the menu shows in the primary column. */
  readonly label: string;
  readonly kind: SuggestionKind;
  /** Where it lives, shown quietly beside the label. Absent for a bare file. */
  readonly detail?: string;
}

export function isSuggestionKind(value: unknown): value is SuggestionKind {
  return typeof value === 'string' && (SUGGESTION_KINDS as readonly string[]).includes(value);
}
