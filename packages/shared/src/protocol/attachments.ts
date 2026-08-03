/**
 * Images that ride along with a prompt.
 *
 * The CLI accepts an image content block on its stream-json stdin — probe on
 * 2026-08-03 against CLI 2.1.220 sent a 1×1 red PNG and got "Red" back — so an
 * attachment is passed through as the CLI's own vocabulary rather than being
 * described to it in prose. Nothing here talks to the Anthropic API; the CLI
 * owns that, which is the rule this package exists to keep.
 *
 * Only images. A text file the user drops is a file that already exists on
 * disk, and the right thing to send is its path: the CLI reads what it needs
 * with the tool it has for reading, instead of us pasting the whole file into
 * every turn of the conversation.
 */

/**
 * What the model accepts.
 *
 * From the vision documentation, checked 2026-08-03. Animation is not
 * supported — a GIF is read as its first frame, which is worth knowing before
 * someone attaches a screen recording and wonders why only the start of it was
 * described.
 */
export const ATTACHMENT_MEDIA_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
] as const;

export type AttachmentMediaType = (typeof ATTACHMENT_MEDIA_TYPES)[number];

/**
 * Ten megabytes per image, base64-encoded, is the documented ceiling for the
 * Claude API used directly. Bedrock and Vertex stop at five, but which backend
 * the CLI is talking to is not ours to see, so the limit here is the one that
 * is true for the default path and a rejection says which number it hit.
 */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/**
 * Twenty, not the hundred the API would take.
 *
 * Past twenty image blocks in one request a stricter per-image dimension limit
 * kicks in — 2000px on a side — and an image that was fine on its own starts
 * being refused for the company it keeps. Stopping at twenty means an
 * attachment that was accepted stays accepted.
 */
export const MAX_ATTACHMENTS = 20;

export interface PromptAttachment {
  /** Stable within one composer draft; only ever used to address a chip. */
  readonly id: string;
  /** What the chip reads. A filename, or a stand-in for a pasted image. */
  readonly name: string;
  readonly mediaType: AttachmentMediaType;
  /** Base64, without the `data:` prefix — the CLI wants the payload alone. */
  readonly data: string;
}

export function isAttachmentMediaType(value: unknown): value is AttachmentMediaType {
  return typeof value === 'string' && (ATTACHMENT_MEDIA_TYPES as readonly string[]).includes(value);
}
