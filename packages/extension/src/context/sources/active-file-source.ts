import { createContextItem, type ContextItem, type IContextSource } from '@claude-studio/context';

import { type EditorFacade } from '../vscode-facade.js';

/**
 * Beyond this many characters a file is cut short. The budget stage would drop
 * an oversized item wholesale; truncating here means the user still gets the
 * top of the file instead of nothing.
 */
const MAX_FILE_CHARS = 20_000;

/** A truncated file is less trustworthy context, so it competes at a lower score. */
const TRUNCATED_SCORE = 0.6;

export class ActiveFileSource implements IContextSource {
  readonly kind = 'active-file' as const;

  constructor(private readonly editor: EditorFacade) {}

  // Takes the signal to match IContextSource even though it never needs it:
  // these sources read editor state already in memory and return instantly.
  collect(_signal: AbortSignal): Promise<ContextItem[]> {
    const document = this.editor.activeDocument();
    if (!document) {
      return Promise.resolve([]);
    }

    const truncated = document.text.length > MAX_FILE_CHARS;
    const content = truncated
      ? `${document.text.slice(0, MAX_FILE_CHARS)}\n… (truncated, ${String(document.lineCount)} lines total)`
      : document.text;

    return Promise.resolve([
      createContextItem({
        id: `active-file:${document.relativePath}`,
        kind: 'active-file',
        label: document.relativePath,
        content,
        path: document.relativePath,
        baseScore: truncated ? TRUNCATED_SCORE : 1,
      }),
    ]);
  }
}
