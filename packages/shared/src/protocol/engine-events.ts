/**
 * Normalised engine events.
 *
 * These are Claude Studio's own vocabulary, deliberately *not* the CLI's wire
 * format. `packages/core` translates `stream-json` into this union, so the CLI
 * schema can change (or be replaced by a Gemini/OpenAI adapter) without
 * touching the UI, timeline, or task layers.
 */

export type EngineRunId = string;

/** How a run terminated. Mirrors what the UI must render. */
export type RunOutcome = 'success' | 'error' | 'cancelled';

export interface EngineInitEvent {
  readonly kind: 'init';
  readonly sessionId: string;
  readonly model: string;
  readonly cwd: string;
  readonly permissionMode: string;
  readonly tools: readonly string[];
  readonly mcpServers: readonly EngineMcpServerStatus[];
  readonly cliVersion: string;
}

export interface EngineMcpServerStatus {
  readonly name: string;
  readonly status: string;
}

export interface EngineTextEvent {
  readonly kind: 'text';
  readonly text: string;
  /** Set when the text came from a subagent rather than the main loop. */
  readonly parentToolUseId?: string;
}

/**
 * A token-level fragment of assistant text, from `--include-partial-messages`.
 *
 * Deltas are additive within a content block; the final `text` event for the
 * same block carries the whole block and supersedes them.
 */
export interface EngineTextDeltaEvent {
  readonly kind: 'text_delta';
  readonly text: string;
}

export interface EngineThinkingEvent {
  readonly kind: 'thinking';
  readonly text: string;
}

export interface EngineToolUseEvent {
  readonly kind: 'tool_use';
  readonly toolUseId: string;
  readonly name: string;
  readonly input: unknown;
  readonly parentToolUseId?: string;
}

export interface EngineToolResultEvent {
  readonly kind: 'tool_result';
  readonly toolUseId: string;
  readonly isError: boolean;
  /** Flattened to text; the raw payload stays in `raw` events for debugging. */
  readonly content: string;
}

export interface EngineHookEvent {
  readonly kind: 'hook';
  readonly hookName: string;
  readonly hookEvent: string;
  readonly phase: 'started' | 'completed';
  readonly outcome?: string;
}

export interface EngineRateLimitEvent {
  readonly kind: 'rate_limit';
  readonly status: string;
  readonly resetsAtEpochSeconds?: number;
}

export interface EngineUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
}

export interface EngineResultEvent {
  readonly kind: 'result';
  readonly outcome: RunOutcome;
  readonly sessionId: string;
  readonly text: string;
  readonly durationMs: number;
  readonly numTurns: number;
  readonly totalCostUsd: number;
  readonly usage: EngineUsage;
  /** Present when the CLI reported an API-level error. */
  readonly apiErrorStatus?: string;
}

/** A line we could parse as JSON but do not model yet. Kept for the debug view. */
export interface EngineRawEvent {
  readonly kind: 'raw';
  readonly type: string;
  readonly payload: unknown;
}

/** A line we could not parse at all. Never thrown away silently. */
export interface EngineMalformedEvent {
  readonly kind: 'malformed';
  readonly line: string;
  readonly reason: string;
}

export interface EngineStderrEvent {
  readonly kind: 'stderr';
  readonly text: string;
}

export type EngineEvent =
  | EngineInitEvent
  | EngineTextEvent
  | EngineTextDeltaEvent
  | EngineThinkingEvent
  | EngineToolUseEvent
  | EngineToolResultEvent
  | EngineHookEvent
  | EngineRateLimitEvent
  | EngineResultEvent
  | EngineRawEvent
  | EngineMalformedEvent
  | EngineStderrEvent;

export type EngineEventKind = EngineEvent['kind'];

/** Envelope used when an event crosses the extension/webview boundary. */
export interface EngineEventEnvelope {
  readonly runId: EngineRunId;
  readonly seq: number;
  readonly timestamp: number;
  readonly event: EngineEvent;
}
