import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';

import { type EditorFacade } from '../vscode-facade.js';

/**
 * Paths only, never contents.
 *
 * Knowing which files someone has open is a useful hint about what they are
 * working on. Sending those files costs the whole budget for almost no signal —
 * the active file and the selection already carry the code that matters.
 */
export class OpenEditorsSource implements IContextSource {
  readonly kind = 'open-editor' as const;

  constructor(private readonly editor: EditorFacade) {}

  // Takes the signal to match IContextSource even though it never needs it:
  // these sources read editor state already in memory and return instantly.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const active = this.editor.activeDocument();
    const others = this.editor
      .visibleDocuments()
      .filter((document) => document.relativePath !== active?.relativePath);

    if (others.length === 0) {
      return Promise.resolve([]);
    }

    return Promise.resolve([
      createContextItem({
        id: 'open-editors',
        kind: 'open-editor',
        label: `${String(others.length)} other open editor(s)`,
        content: others.map((document) => document.relativePath).join('\n'),
        baseScore: 1,
      }),
    ]);
  }
}
