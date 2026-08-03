import type { PromptAttachment } from '@claude-studio/shared';
import type { JSX } from 'react';

import { type Mention } from '../state/attachments.js';
import { SuggestionIcon } from './suggestion-icon.js';

/**
 * What this message is carrying, under the box you are typing in.
 *
 * A `<textarea>` renders one colour, so `@src/a.ts` sitting in the draft cannot
 * be tinted where it is written. Rather than replace the textarea with a
 * contenteditable — which would put caret handling, undo, and IME composition
 * for Vietnamese back on us — the mention is *also* drawn here, as a chip, with
 * the same coloured glyph the `@` menu used to offer it. The colour arrives one
 * line below where it would have been, and the input keeps working like an
 * input.
 *
 * Images sit in the same row because they are the same idea: a thing attached
 * to this message, removable, visible before you send rather than after.
 */
export function ComposerChips({
  mentions,
  attachments,
  onRemoveMention,
  onRemoveAttachment,
}: {
  readonly mentions: readonly Mention[];
  readonly attachments: readonly PromptAttachment[];
  readonly onRemoveMention: (mention: Mention) => void;
  readonly onRemoveAttachment: (id: string) => void;
}): JSX.Element | null {
  if (mentions.length === 0 && attachments.length === 0) {
    return null;
  }

  return (
    <div className="chips">
      {mentions.map((mention) => (
        // Position, not path: the same file can be mentioned twice, and the
        // key has to tell those two chips apart.
        <span key={`m:${String(mention.start)}`} className="chip">
          <SuggestionIcon kind={mention.isFolder ? 'folder' : 'file'} />
          <span className="chip__name" title={mention.path}>
            {basename(mention.path)}
          </span>
          <button
            type="button"
            className="chip__remove"
            aria-label={`Remove ${mention.path}`}
            onMouseDown={(event) => {
              // The composer must not lose focus: the caret position is what
              // the draft edit is computed against.
              event.preventDefault();
              onRemoveMention(mention);
            }}
          >
            ×
          </button>
        </span>
      ))}

      {attachments.map((attachment) => (
        <span key={attachment.id} className="chip chip--image">
          <img
            className="chip__thumb"
            src={`data:${attachment.mediaType};base64,${attachment.data}`}
            alt=""
          />
          <span className="chip__name" title={attachment.name}>
            {attachment.name}
          </span>
          <button
            type="button"
            className="chip__remove"
            aria-label={`Remove ${attachment.name}`}
            onMouseDown={(event) => {
              event.preventDefault();
              onRemoveAttachment(attachment.id);
            }}
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}

/** A folder mention keeps its trailing slash, which is what marks it as one. */
function basename(path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  const last = trimmed.split('/').at(-1) ?? trimmed;
  return path.endsWith('/') ? `${last}/` : last;
}
