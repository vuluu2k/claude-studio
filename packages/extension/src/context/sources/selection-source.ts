import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';

import { type EditorFacade } from '../vscode-facade.js';

/** The strongest signal there is: what the user actually highlighted. */
export class SelectionSource implements IContextSource {
  readonly kind = 'selection' as const;

  constructor(private readonly editor: EditorFacade) {}

  // Takes the signal to match IContextSource even though it never needs it:
  // these sources read editor state already in memory and return instantly.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const document = this.editor.activeDocument();
    const selection = this.editor.activeSelection();
    if (!document || !selection || selection.isEmpty) {
      return Promise.resolve([]);
    }

    return Promise.resolve([
      createContextItem({
        id: `selection:${document.relativePath}`,
        kind: 'selection',
        label: `${document.relativePath}:${String(selection.startLine + 1)}-${String(selection.endLine + 1)}`,
        content: selection.text,
        path: document.relativePath,
        baseScore: 1,
      }),
    ]);
  }
}
