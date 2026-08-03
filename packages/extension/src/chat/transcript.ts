/**
 * Reads Claude Code's own session transcripts.
 *
 * The CLI writes one `<sessionId>.jsonl` per conversation under
 * `~/.claude/projects/<slugified-cwd>/`. Nothing documents that file: it is not
 * the `stream-json` wire format, it has no version field, and it carries lines
 * the CLI invented for its own bookkeeping (`queue-operation`, `attachment`,
 * `last-prompt`). Reading it is how the history panel shows conversations that
 * were never started in this extension, and it is the one place in Studio that
 * depends on a shape nobody promised to keep.
 *
 * So every function here is written to degrade rather than fail. An unparseable
 * line is skipped, an unfamiliar line type is skipped, and a file that yields
 * nothing usable comes back as an empty transcript. A CLI upgrade that reshapes
 * this should cost the user their history list, never their session.
 *
 * Parsing is pure and takes lines, not a path, so all of that behaviour is
 * testable without a home directory. Measured against CLI 2.1.220.
 */

import { type ChatMessagePayload } from '@claude-studio/shared';

/**
 * How the CLI names a project directory: every character that is not a letter
 * or a digit becomes a dash. `/Users/me/src/web_cake` becomes
 * `-Users-me-src-web-cake`, leading dash and all.
 */
export function projectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * Wrappers the CLI puts around text that the user did not type.
 *
 * A slash command invocation is recorded as a `user` line whose content is
 * `<command-name>/clear</command-name>…`, and a session resumed from the
 * terminal opens with a `<local-command-caveat>` block. Both would otherwise
 * become the title of the conversation, which is how a history list ends up
 * reading "command-name clear" nine times.
 */
const SYNTHETIC_PREFIXES = ['<command-name>', '<command-message>', '<local-command-'] as const;

function isSynthetic(text: string): boolean {
  const trimmed = text.trimStart();
  return SYNTHETIC_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** Pulls the readable prose out of one `message.content`, which may be either shape. */
function contentText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block !== 'object' || block === null) {
      continue;
    }
    const { type, text } = block as { type?: unknown; text?: unknown };
    // `thinking` and `tool_use` are excluded deliberately. Reasoning was not
    // addressed to the user, and a tool call replayed as prose reads like the
    // agent narrating itself.
    if (type === 'text' && typeof text === 'string') {
      parts.push(text);
    }
  }
  return parts.join('\n');
}

interface TranscriptLine {
  readonly type?: unknown;
  readonly timestamp?: unknown;
  readonly sessionId?: unknown;
  readonly isMeta?: unknown;
  readonly isSidechain?: unknown;
  readonly message?: unknown;
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Turns transcript lines into the messages that were exchanged.
 *
 * Sidechain lines are dropped: those belong to subagents, and interleaving them
 * with the main conversation shows the user a dialogue they were never part of.
 */
export function parseTranscript(lines: readonly string[]): readonly ChatMessagePayload[] {
  const messages: ChatMessagePayload[] = [];

  for (const line of lines) {
    if (line.trim() === '') {
      continue;
    }
    // Parsed as `unknown` on purpose: a well-formed JSON line can still be a
    // number, a string or `null`, and asserting the shape before checking it
    // would turn the guard below into a lie the type system believes.
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const parsed = raw as TranscriptLine;

    const role = parsed.type;
    if (role !== 'user' && role !== 'assistant') {
      continue;
    }
    if (parsed.isMeta === true || parsed.isSidechain === true) {
      continue;
    }
    const message = parsed.message;
    if (typeof message !== 'object' || message === null) {
      continue;
    }

    const text = contentText((message as { content?: unknown }).content).trim();
    if (text === '' || isSynthetic(text)) {
      continue;
    }

    messages.push({
      role,
      text,
      timestamp: parseTimestamp(parsed.timestamp) ?? 0,
    });
  }

  return messages;
}

/** The last moment anything was said, for ordering the history list. */
export function lastActivity(messages: readonly ChatMessagePayload[]): number | undefined {
  let latest = 0;
  for (const message of messages) {
    if (message.timestamp > latest) {
      latest = message.timestamp;
    }
  }
  return latest === 0 ? undefined : latest;
}

/** Cap on a title, past which the history row would be truncated by CSS anyway. */
const TITLE_LIMIT = 60;

/**
 * The conversation's name: what the user asked first, on one line.
 *
 * Falls back to the assistant's opening only when the user's is unusable, and
 * to nothing at all when neither is — an untitled row is better than a row
 * titled with an XML wrapper.
 */
export function transcriptTitle(messages: readonly ChatMessagePayload[]): string | undefined {
  const first = messages.find((message) => message.role === 'user') ?? messages[0];
  if (first === undefined) {
    return undefined;
  }
  const oneLine = first.text.replace(/\s+/gu, ' ').trim();
  if (oneLine === '') {
    return undefined;
  }
  return oneLine.length > TITLE_LIMIT ? `${oneLine.slice(0, TITLE_LIMIT - 1)}…` : oneLine;
}
