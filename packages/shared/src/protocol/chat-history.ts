/**
 * Past conversations.
 *
 * The CLI has no way to list its own sessions — `claude --help` offers
 * `--resume <id>` and `--continue`, and `claude project` only offers `purge`.
 * So the list is assembled from two sources of different trustworthiness, and
 * the vocabulary here keeps that difference visible rather than flattening it:
 *
 * - `studio` chats were started in this extension. Their ids came from the
 *   CLI's own `system/init` line, so resuming them is exact.
 * - `cli` chats were found by reading `~/.claude/projects/<slug>/*.jsonl`, a
 *   private on-disk format with no compatibility promise. They are a best
 *   effort: a CLI upgrade may change the shape, and the reader is written to
 *   drop what it cannot understand rather than take the list down with it.
 */

export const CHAT_ORIGINS = ['studio', 'cli'] as const;
export type ChatOrigin = (typeof CHAT_ORIGINS)[number];

/** One row in the history panel. */
export interface ChatSummary {
  /** The CLI session id. What `--resume` takes. */
  readonly sessionId: string;
  /** First thing the user asked, trimmed. Falls back to the id when unknown. */
  readonly title: string;
  /** Epoch ms of the last activity, which is what the list sorts by. */
  readonly updatedAt: number;
  readonly origin: ChatOrigin;
}

/**
 * A restored message.
 *
 * Deliberately thin: the transcript on disk holds tool calls, attachments, hook
 * output and queue bookkeeping, none of which can be replayed faithfully into a
 * live timeline. Reopening a chat shows what was said; it does not pretend to
 * reconstruct what was done.
 */
export interface ChatMessagePayload {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly timestamp: number;
}
