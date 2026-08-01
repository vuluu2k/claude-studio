/**
 * Translates raw CLI `stream-json` lines into Claude Studio's normalised
 * {@link EngineEvent} union.
 *
 * This is a pure function — no I/O, no clock, no process — which is what makes
 * the riskiest part of the integration (schema drift in someone else's CLI)
 * cheap to test against captured fixtures.
 */

import type { EngineEvent, EngineMcpServerStatus, EngineUsage } from '@claude-studio/shared';

import {
  asBoolean,
  asNumber,
  asRecordArray,
  asString,
  asStringArray,
  type CliAssistantLine,
  type CliContentBlock,
  type CliResultLine,
  type CliStreamEventLine,
  type CliSystemHookLine,
  type CliSystemInitLine,
  type CliUserLine,
} from './cli-protocol.js';

/**
 * Parses one stdout line into zero or more engine events.
 *
 * Never throws: a malformed or unrecognised line becomes a `malformed` or
 * `raw` event so nothing is lost silently and the debug view can show it.
 */
export function mapCliLine(line: string): EngineEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (error) {
    return [
      {
        kind: 'malformed',
        line: truncate(line, 2000),
        reason: error instanceof Error ? error.message : 'JSON parse failed',
      },
    ];
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return [{ kind: 'malformed', line: truncate(line, 2000), reason: 'not a JSON object' }];
  }

  const record = parsed as Record<string, unknown>;
  // `type` is read from the parsed object, never from the raw text: the CLI's
  // `result` line places `type` last.
  const type = asString(record['type'], '<missing>');

  switch (type) {
    case 'system':
      return mapSystemLine(record);
    case 'assistant':
      return mapAssistantLine(record as unknown as CliAssistantLine);
    case 'user':
      return mapUserLine(record as unknown as CliUserLine);
    case 'rate_limit_event':
      return mapRateLimitLine(record);
    case 'stream_event':
      return mapStreamEventLine(record as unknown as CliStreamEventLine);
    case 'result':
      return mapResultLine(record as unknown as CliResultLine);
    default:
      return [{ kind: 'raw', type, payload: parsed }];
  }
}

/**
 * Partial-message chunks. Only text deltas become events: message_start,
 * content_block_start and the rest carry no content the UI can render, and
 * turning them into `raw` would flood the timeline with one entry per token.
 */
function mapStreamEventLine(line: CliStreamEventLine): EngineEvent[] {
  const event = line.event;
  if (event?.type !== 'content_block_delta' || event.delta?.type !== 'text_delta') {
    return [];
  }
  const text = event.delta.text;
  return text === undefined || text === '' ? [] : [{ kind: 'text_delta', text }];
}

function mapSystemLine(record: Record<string, unknown>): EngineEvent[] {
  const subtype = asString(record['subtype']);
  if (subtype === 'init') {
    const init = record as unknown as CliSystemInitLine;
    return [
      {
        kind: 'init',
        sessionId: asString(init.session_id),
        model: asString(init.model, 'unknown'),
        cwd: asString(init.cwd),
        permissionMode: asString(init.permissionMode, 'unknown'),
        tools: asStringArray(init.tools),
        mcpServers: asRecordArray(init.mcp_servers).map((server): EngineMcpServerStatus => ({
          name: asString(server['name'], 'unknown'),
          status: asString(server['status'], 'unknown'),
        })),
        cliVersion: asString(init.claude_code_version, 'unknown'),
      },
    ];
  }

  if (subtype === 'hook_started' || subtype === 'hook_response') {
    const hook = record as unknown as CliSystemHookLine;
    const outcome = asString(hook.outcome);
    return [
      {
        kind: 'hook',
        hookName: asString(hook.hook_name, 'unknown'),
        hookEvent: asString(hook.hook_event, 'unknown'),
        phase: subtype === 'hook_started' ? 'started' : 'completed',
        ...(outcome === '' ? {} : { outcome }),
      },
    ];
  }

  return [{ kind: 'raw', type: `system/${subtype}`, payload: record }];
}

function mapAssistantLine(line: CliAssistantLine): EngineEvent[] {
  const parentToolUseId = asString(line.parent_tool_use_id);
  const parent = parentToolUseId === '' ? {} : { parentToolUseId };

  return contentBlocks(line.message?.content).flatMap((block): EngineEvent[] => {
    switch (asString(block.type)) {
      case 'text': {
        const text = asString(block.text);
        return text === '' ? [] : [{ kind: 'text', text, ...parent }];
      }
      case 'thinking': {
        const text = asString(block.thinking);
        return text === '' ? [] : [{ kind: 'thinking', text }];
      }
      case 'tool_use':
        return [
          {
            kind: 'tool_use',
            toolUseId: asString(block.id, 'unknown'),
            name: asString(block.name, 'unknown'),
            input: block.input,
            ...parent,
          },
        ];
      default:
        return [];
    }
  });
}

function mapUserLine(line: CliUserLine): EngineEvent[] {
  return contentBlocks(line.message?.content).flatMap((block): EngineEvent[] => {
    if (asString(block.type) !== 'tool_result') {
      return [];
    }
    return [
      {
        kind: 'tool_result',
        toolUseId: asString(block.tool_use_id, 'unknown'),
        isError: asBoolean(block.is_error),
        content: flattenToolResultContent(block.content),
      },
    ];
  });
}

function mapRateLimitLine(record: Record<string, unknown>): EngineEvent[] {
  const info = record['rate_limit_info'];
  const infoRecord =
    typeof info === 'object' && info !== null ? (info as Record<string, unknown>) : {};
  const resetsAt = infoRecord['resetsAt'];
  return [
    {
      kind: 'rate_limit',
      status: asString(infoRecord['status'], 'unknown'),
      ...(typeof resetsAt === 'number' ? { resetsAtEpochSeconds: resetsAt } : {}),
    },
  ];
}

function mapResultLine(line: CliResultLine): EngineEvent[] {
  const isError = asBoolean(line.is_error);
  const apiErrorStatus = asString(line.api_error_status);
  const usage: EngineUsage = {
    inputTokens: asNumber(line.usage?.input_tokens),
    outputTokens: asNumber(line.usage?.output_tokens),
    cacheReadInputTokens: asNumber(line.usage?.cache_read_input_tokens),
    cacheCreationInputTokens: asNumber(line.usage?.cache_creation_input_tokens),
  };

  return [
    {
      kind: 'result',
      outcome: isError ? 'error' : 'success',
      sessionId: asString(line.session_id),
      text: asString(line.result),
      durationMs: asNumber(line.duration_ms),
      numTurns: asNumber(line.num_turns),
      totalCostUsd: asNumber(line.total_cost_usd),
      usage,
      ...(apiErrorStatus === '' ? {} : { apiErrorStatus }),
    },
  ];
}

function contentBlocks(content: unknown): CliContentBlock[] {
  if (!Array.isArray(content)) {
    return [];
  }
  return content.filter(
    (block): block is CliContentBlock => typeof block === 'object' && block !== null,
  );
}

/**
 * Tool results arrive either as a plain string or as an array of content
 * blocks. Flatten to text; the full payload is still recoverable from the
 * transcript, and the Timeline only ever renders a summary.
 */
function flattenToolResultContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((block): string => {
        if (typeof block === 'string') {
          return block;
        }
        if (typeof block === 'object' && block !== null) {
          return asString((block as CliContentBlock).text);
        }
        return '';
      })
      .filter((text) => text !== '')
      .join('\n');
  }
  return '';
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}… (${String(value.length)} chars)`;
}
