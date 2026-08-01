import { createContextItem, type ContextItem } from '@claude-studio/context';

/**
 * A `ChatPromptReference` after the vscode-facing adapter has narrowed it.
 *
 * The API types `value` as `unknown` — it may be a Uri, a Location, a string,
 * or another extension's object. Narrowing happens at the seam so this module
 * stays testable without a VS Code instance, the same shape as `EditorFacade`.
 */
export type NarrowedReference =
  | { readonly kind: 'file'; readonly id: string; readonly path: string; readonly text: string }
  | {
      readonly kind: 'range';
      readonly id: string;
      readonly path: string;
      readonly startLine: number;
      readonly endLine: number;
      readonly text: string;
    }
  | { readonly kind: 'unsupported'; readonly id: string; readonly description: string };

/**
 * Returns `undefined` for anything that would waste budget: a reference shape
 * we cannot read, or an empty file. Dropping is right — an unsupported
 * reference rendered as its own JSON teaches the model nothing about the code.
 */
export function mapReference(reference: NarrowedReference): ContextItem | undefined {
  if (reference.kind === 'unsupported' || reference.text.trim() === '') {
    return undefined;
  }

  const label =
    reference.kind === 'range'
      ? `${reference.path}:${String(reference.startLine + 1)}-${String(reference.endLine + 1)}`
      : reference.path;

  return createContextItem({
    // The label is part of the id so attaching a whole file and a range within
    // it are two items, not one silently overwriting the other.
    id: `reference:${reference.id}:${label}`,
    kind: 'reference',
    label,
    content: reference.text,
    path: reference.path,
    // The user picked it. There is nothing to be unsure about.
    baseScore: 1,
  });
}
