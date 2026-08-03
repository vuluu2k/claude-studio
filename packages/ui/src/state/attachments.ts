/**
 * What the composer is carrying besides text.
 *
 * Two kinds of thing show up as a chip under the input, and they are not the
 * same kind of thing at all:
 *
 * - A **mention** is derived from the draft. `@src/a.ts` in the text *is* the
 *   chip; removing the chip removes the text. There is one source of truth and
 *   it is the textarea, which is what stops a chip surviving a mention the user
 *   deleted by hand.
 * - An **attachment** is held beside the draft, because a pasted screenshot has
 *   no representation in the text at all.
 *
 * A `<textarea>` cannot colour the text inside it, so the chips are where the
 * colour lives. That is a constraint of the element, not a preference.
 */

import {
  ATTACHMENT_MEDIA_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  isAttachmentMediaType,
  type PromptAttachment,
} from '@claude-studio/shared';

export interface Mention {
  /** The path as written, without the leading `@`. */
  readonly path: string;
  /** A trailing slash is how a folder mention announces itself. */
  readonly isFolder: boolean;
  /** Index of the `@` in the draft. */
  readonly start: number;
  /** Index one past the last character of the mention. */
  readonly end: number;
}

/**
 * Everything that may follow an `@`.
 *
 * Stops at whitespace, and at the punctuation that ends a sentence rather than
 * a path — `look at @src/a.ts, then...` should mention `src/a.ts`, not
 * `src/a.ts,`. A `@` must start the draft or follow whitespace, so an email
 * address in the middle of a word is not read as a mention.
 */
const MENTION = /(?:^|\s)@([^\s,;)\]}]+)/g;

export function parseMentions(draft: string): readonly Mention[] {
  const mentions: Mention[] = [];

  for (const match of draft.matchAll(MENTION)) {
    const path = match[1];
    if (path === undefined || path === '') {
      continue;
    }
    // `match.index` points at the whitespace the pattern consumed, not at the
    // `@`. Measuring from the end keeps the arithmetic true whether or not
    // there was any.
    const end = match.index + match[0].length;
    mentions.push({
      path,
      isFolder: path.endsWith('/'),
      start: end - path.length - 1,
      end,
    });
  }

  return mentions;
}

/**
 * The draft with one mention taken out.
 *
 * Removes a single leading space with it, so deleting the middle chip of
 * "a @x @y b" leaves "a @x b" rather than "a @x  b". Addressed by position
 * rather than by text: the same path can be mentioned twice, and only the one
 * whose chip was clicked should go.
 */
export function removeMention(draft: string, mention: Mention): string {
  const spaceBefore = mention.start > 0 && draft[mention.start - 1] === ' ' ? 1 : 0;
  return `${draft.slice(0, mention.start - spaceBefore)}${draft.slice(mention.end)}`;
}

export type AttachmentRejection =
  | { readonly reason: 'type'; readonly name: string }
  | { readonly reason: 'size'; readonly name: string; readonly bytes: number }
  | { readonly reason: 'count'; readonly name: string };

export interface AttachmentAdmission {
  readonly accepted: readonly PromptAttachment[];
  readonly rejected: readonly AttachmentRejection[];
}

export interface CandidateAttachment {
  readonly id: string;
  readonly name: string;
  readonly mediaType: string;
  readonly data: string;
}

/**
 * Approximate decoded size of a base64 payload.
 *
 * The published limit is on the base64-encoded form, so the encoded length is
 * the number to check and no decoding is needed to check it.
 */
export function base64Bytes(data: string): number {
  return data.length;
}

/**
 * Decides which candidates may join the ones already attached.
 *
 * Every rejection is reported rather than swallowed. An image that silently
 * fails to attach is the worst outcome available here: the user sends the
 * prompt believing the model can see something it cannot, and reads its answer
 * as if it had looked.
 */
export function admitAttachments(
  existing: readonly PromptAttachment[],
  candidates: readonly CandidateAttachment[],
): AttachmentAdmission {
  const accepted: PromptAttachment[] = [];
  const rejected: AttachmentRejection[] = [];

  for (const candidate of candidates) {
    if (!isAttachmentMediaType(candidate.mediaType)) {
      rejected.push({ reason: 'type', name: candidate.name });
      continue;
    }
    const bytes = base64Bytes(candidate.data);
    if (bytes > MAX_ATTACHMENT_BYTES) {
      rejected.push({ reason: 'size', name: candidate.name, bytes });
      continue;
    }
    if (existing.length + accepted.length >= MAX_ATTACHMENTS) {
      rejected.push({ reason: 'count', name: candidate.name });
      continue;
    }
    accepted.push({
      id: candidate.id,
      name: candidate.name,
      // Narrowed by `isAttachmentMediaType` at the top of the loop.
      mediaType: candidate.mediaType,
      data: candidate.data,
    });
  }

  return { accepted, rejected };
}

/** Shown verbatim, so it has to say what to do rather than only what failed. */
export function describeRejection(rejection: AttachmentRejection): string {
  switch (rejection.reason) {
    case 'type':
      return `${rejection.name} is not an image Claude can read. Supported: ${ATTACHMENT_MEDIA_TYPES.map(
        (type) => type.replace('image/', ''),
      ).join(', ')}.`;
    case 'size':
      return `${rejection.name} is ${formatBytes(rejection.bytes)}, over the ${formatBytes(
        MAX_ATTACHMENT_BYTES,
      )} limit for one image.`;
    case 'count':
      return `${rejection.name} was not attached — ${String(MAX_ATTACHMENTS)} images is the most one message can carry.`;
  }
}

function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${String(Math.ceil(bytes / 1024))} KB`;
}
