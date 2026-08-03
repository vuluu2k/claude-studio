/**
 * Anthropic Messages API stream → `EngineEvent`.
 *
 * The sibling of `stream-mapper.ts`, which does the same job for the CLI's
 * `stream-json` output. Both exist so the rest of Claude Studio speaks one
 * vocabulary: the Timeline, the chat transcript and the review surface cannot
 * tell which engine produced an event, and that is the whole point of
 * `ClaudeEngine` being an interface.
 *
 * The two wire formats are not equally trustworthy. The CLI's is undocumented
 * and changes between versions, which is why its mapper turns unknown lines
 * into `raw` rather than dropping them. This one reads a published, versioned
 * SDK type — but it is still someone else's shape, so the same rule applies.
 *
 * Stateful because the API streams a block in pieces: `content_block_start`
 * opens it, deltas append, `content_block_stop` closes it. Text is emitted
 * twice on purpose — as `text_delta` while it arrives, then once as `text` when
 * the block closes — because that is the contract the webview reducer already
 * implements for the CLI (`store.ts` supersedes deltas with the final block).
 */

import { type EngineEvent, type EngineUsage } from '@claude-studio/shared';

/** The subset of a stream event this reads. Structural, so the SDK's own types satisfy it. */
export interface ApiStreamEvent {
  readonly type: string;
  readonly index?: number;
  readonly content_block?: {
    readonly type: string;
    readonly id?: string;
    readonly name?: string;
    readonly text?: string;
  };
  readonly delta?: {
    readonly type?: string;
    readonly text?: string;
    readonly thinking?: string;
    readonly partial_json?: string;
    readonly stop_reason?: string | null;
  };
  readonly message?: {
    readonly id?: string;
    readonly model?: string;
    readonly usage?: Record<string, number | null | undefined>;
  };
  readonly usage?: Record<string, number | null | undefined>;
}

/** A block being assembled from deltas. */
interface OpenBlock {
  readonly kind: 'text' | 'thinking' | 'tool_use';
  readonly toolUseId: string;
  readonly name: string;
  text: string;
  /** `input_json_delta` fragments, concatenated. Parsed only when the block closes. */
  json: string;
}

const EMPTY_USAGE: EngineUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
};

function readUsage(raw: Record<string, number | null | undefined> | undefined): EngineUsage {
  if (raw === undefined) {
    return EMPTY_USAGE;
  }
  return {
    inputTokens: raw['input_tokens'] ?? 0,
    outputTokens: raw['output_tokens'] ?? 0,
    cacheReadInputTokens: raw['cache_read_input_tokens'] ?? 0,
    cacheCreationInputTokens: raw['cache_creation_input_tokens'] ?? 0,
  };
}

/** Adds two usages. A tool loop makes several requests; the run reports the total. */
export function addUsage(left: EngineUsage, right: EngineUsage): EngineUsage {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadInputTokens: left.cacheReadInputTokens + right.cacheReadInputTokens,
    cacheCreationInputTokens: left.cacheCreationInputTokens + right.cacheCreationInputTokens,
  };
}

/** What one request in the tool loop produced, beyond the events it emitted. */
export interface ApiTurnOutcome {
  readonly text: string;
  readonly usage: EngineUsage;
  readonly stopReason: string | undefined;
  /** Tool calls the model asked for, in arrival order. Empty ends the loop. */
  readonly toolUses: readonly { id: string; name: string; input: unknown }[];
}

export class ApiStreamMapper {
  readonly #open = new Map<number, OpenBlock>();
  readonly #toolUses: { id: string; name: string; input: unknown }[] = [];
  #text = '';
  #usage: EngineUsage = EMPTY_USAGE;
  #stopReason: string | undefined;

  /**
   * Translates one stream event into zero or more engine events.
   *
   * Zero is the common case: `message_start`, `content_block_start` and
   * `content_block_stop` mostly move internal state.
   */
  push(event: ApiStreamEvent): readonly EngineEvent[] {
    switch (event.type) {
      case 'message_start': {
        // Usage arrives here as well as on `message_delta`; the first carries
        // the input side, which is where cache reads show up.
        this.#usage = addUsage(this.#usage, readUsage(event.message?.usage));
        return [];
      }

      case 'content_block_start': {
        const block = event.content_block;
        if (block === undefined || event.index === undefined) {
          return [];
        }
        const kind =
          block.type === 'tool_use' ? 'tool_use' : block.type === 'thinking' ? 'thinking' : 'text';
        this.#open.set(event.index, {
          kind,
          toolUseId: block.id ?? '',
          name: block.name ?? '',
          text: block.text ?? '',
          json: '',
        });
        return [];
      }

      case 'content_block_delta': {
        const open = event.index === undefined ? undefined : this.#open.get(event.index);
        const delta = event.delta;
        if (open === undefined || delta === undefined) {
          return [];
        }
        if (delta.type === 'text_delta' && delta.text !== undefined) {
          open.text += delta.text;
          return [{ kind: 'text_delta', text: delta.text }];
        }
        if (delta.type === 'thinking_delta' && delta.thinking !== undefined) {
          open.text += delta.thinking;
          // Emitted per fragment, like the CLI does: the webview coalesces
          // consecutive reasoning into one block.
          return [{ kind: 'thinking', text: delta.thinking }];
        }
        if (delta.type === 'input_json_delta' && delta.partial_json !== undefined) {
          // Accumulated, never emitted piecemeal — half a JSON object is not
          // something any consumer can act on.
          open.json += delta.partial_json;
        }
        return [];
      }

      case 'content_block_stop': {
        const open = event.index === undefined ? undefined : this.#open.get(event.index);
        if (open === undefined || event.index === undefined) {
          return [];
        }
        this.#open.delete(event.index);

        if (open.kind === 'text') {
          this.#text += open.text;
          return [{ kind: 'text', text: open.text }];
        }
        if (open.kind === 'thinking') {
          // Already emitted as it arrived. Emitting it again here would double
          // the reasoning in the transcript.
          return [];
        }

        const input = parseToolInput(open.json);
        this.#toolUses.push({ id: open.toolUseId, name: open.name, input });
        return [{ kind: 'tool_use', toolUseId: open.toolUseId, name: open.name, input }];
      }

      case 'message_delta': {
        this.#usage = addUsage(this.#usage, readUsage(event.usage));
        this.#stopReason = event.delta?.stop_reason ?? this.#stopReason;
        return [];
      }

      default:
        // A block type or event this version does not model. Surfaced rather
        // than dropped, for the same reason the CLI mapper does it: a silently
        // discarded line is a bug nobody can see.
        return [{ kind: 'raw', type: event.type, payload: event }];
    }
  }

  /** What the turn amounted to, once its stream has ended. */
  outcome(): ApiTurnOutcome {
    return {
      text: this.#text,
      usage: this.#usage,
      stopReason: this.#stopReason,
      toolUses: [...this.#toolUses],
    };
  }
}

/**
 * A tool call's accumulated JSON.
 *
 * `{}` for an empty or unparseable body rather than a throw: the model asked
 * for a tool, and answering "your arguments were malformed" is a better turn
 * than killing the run. A tool that needs arguments will report the gap itself.
 */
function parseToolInput(json: string): unknown {
  if (json.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}
