/**
 * Claude Code CLI `--output-format stream-json` wire types.
 *
 * Derived from real output captured from `claude 2.1.220`, not from memory.
 * Two properties of the real stream drive the design here:
 *
 *  1. The `result` line puts `type` LAST in the object, so a reader must
 *     `JSON.parse` the whole line — prefix matching on `{"type":` silently
 *     misses the most important event.
 *  2. The CLI adds fields between versions. Every interface below is therefore
 *     a *partial* view: unknown fields are ignored, and unknown `type` values
 *     survive as `raw` events rather than being dropped.
 *
 * Nothing outside this folder should import these types — they are the
 * adapter's private vocabulary. The rest of the app consumes the normalised
 * `EngineEvent` union from `@claude-studio/shared`.
 */

export interface CliMcpServer {
  readonly name?: unknown;
  readonly status?: unknown;
}

export interface CliSystemInitLine {
  readonly type: 'system';
  readonly subtype: 'init';
  readonly session_id?: unknown;
  readonly cwd?: unknown;
  readonly model?: unknown;
  readonly permissionMode?: unknown;
  readonly tools?: unknown;
  readonly mcp_servers?: unknown;
  readonly claude_code_version?: unknown;
}

export interface CliSystemHookLine {
  readonly type: 'system';
  readonly subtype: 'hook_started' | 'hook_response';
  readonly hook_name?: unknown;
  readonly hook_event?: unknown;
  readonly outcome?: unknown;
}

export interface CliContentBlock {
  readonly type?: unknown;
  readonly text?: unknown;
  readonly thinking?: unknown;
  readonly id?: unknown;
  readonly name?: unknown;
  readonly input?: unknown;
  readonly tool_use_id?: unknown;
  readonly content?: unknown;
  readonly is_error?: unknown;
}

export interface CliAssistantLine {
  readonly type: 'assistant';
  readonly message?: { readonly content?: unknown };
  readonly parent_tool_use_id?: unknown;
  readonly session_id?: unknown;
}

/** Tool results come back on `user` lines, as `tool_result` content blocks. */
export interface CliUserLine {
  readonly type: 'user';
  readonly message?: { readonly content?: unknown };
  readonly parent_tool_use_id?: unknown;
  readonly session_id?: unknown;
}

export interface CliRateLimitLine {
  readonly type: 'rate_limit_event';
  readonly rate_limit_info?: {
    readonly status?: unknown;
    readonly resetsAt?: unknown;
  };
}

export interface CliUsage {
  readonly input_tokens?: unknown;
  readonly output_tokens?: unknown;
  readonly cache_read_input_tokens?: unknown;
  readonly cache_creation_input_tokens?: unknown;
}

export interface CliResultLine {
  readonly type: 'result';
  readonly subtype?: unknown;
  readonly is_error?: unknown;
  readonly result?: unknown;
  readonly session_id?: unknown;
  readonly duration_ms?: unknown;
  readonly num_turns?: unknown;
  readonly total_cost_usd?: unknown;
  readonly usage?: CliUsage;
  readonly api_error_status?: unknown;
}

/**
 * Partial-message envelope from `--include-partial-messages`.
 *
 * Captured from CLI 2.1.220, not written from memory:
 * {"type":"stream_event","event":{"type":"content_block_delta","index":0,
 *  "delta":{"type":"text_delta","text":"1"}},...}
 */
export interface CliStreamEventLine {
  readonly type: 'stream_event';
  readonly event?: {
    readonly type?: string;
    readonly index?: number;
    readonly delta?: { readonly type?: string; readonly text?: string };
  };
}

export type CliStreamLine =
  | CliSystemInitLine
  | CliSystemHookLine
  | CliAssistantLine
  | CliUserLine
  | CliRateLimitLine
  | CliStreamEventLine
  | CliResultLine;

/* ------------------------------------------------------------------ */
/* stdin (`--input-format stream-json`)                                */
/* ------------------------------------------------------------------ */

export interface CliTextInputBlock {
  readonly type: 'text';
  readonly text: string;
}

/**
 * An image, in the shape the CLI forwards to the model.
 *
 * Verified against CLI 2.1.220 on 2026-08-03 rather than assumed from the
 * Messages API: a `--input-format stream-json` line carrying this block for a
 * 1×1 red PNG came back described as "Red". The CLI does not document accepting
 * anything but text on stdin, so this is a probe result, not a contract — if a
 * release breaks it, the symptom will be the model saying it cannot see an
 * image, and this comment is where to start.
 */
export interface CliImageInputBlock {
  readonly type: 'image';
  readonly source: {
    readonly type: 'base64';
    readonly media_type: string;
    readonly data: string;
  };
}

export type CliInputBlock = CliTextInputBlock | CliImageInputBlock;

export interface CliUserInputLine {
  readonly type: 'user';
  readonly message: {
    readonly role: 'user';
    readonly content: readonly CliInputBlock[];
  };
}

export interface UserInputImage {
  readonly mediaType: string;
  /** Base64 payload with no `data:` prefix. */
  readonly data: string;
}

/**
 * Images first, then the text.
 *
 * The documented guidance is that images placed before the text they are asked
 * about perform better. Text after images is also what a person does when they
 * paste a screenshot and then says what they want done with it, so the wire
 * order and the typing order agree.
 */
export function createUserInputLine(
  text: string,
  images: readonly UserInputImage[] = [],
): CliUserInputLine {
  const content: CliInputBlock[] = images.map((image) => ({
    type: 'image',
    source: { type: 'base64', media_type: image.mediaType, data: image.data },
  }));
  content.push({ type: 'text', text });

  return { type: 'user', message: { role: 'user', content } };
}

/* ------------------------------------------------------------------ */
/* defensive readers                                                   */
/* ------------------------------------------------------------------ */

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/**
 * A plain object, or undefined.
 *
 * Unlike the readers above this has no fallback: the permission channel needs
 * to tell "absent" from "present but empty", because answering a request that
 * was never properly formed is worse than letting it time out.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    : [];
}
