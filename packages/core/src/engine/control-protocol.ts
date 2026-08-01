/**
 * The CLI's permission channel: `control_request` in, `control_response` out.
 *
 * Enabled by `--permission-prompt-tool stdio`, which `claude --help` does not
 * list. Probe V6 established that it exists and V7 what it does; both are
 * recorded in `docs/superpowers/findings/2026-07-31-cli-protocol.md`. Every
 * shape here is copied from captured output rather than from documentation,
 * because the documentation for this flag is the SDK bundle.
 *
 * Pure, and separate from the engine, for the same reason `stream-mapper` is:
 * schema drift in someone else's tool is the riskiest part of this integration
 * and it should be testable without a subprocess.
 */

import { asRecord, asString } from './cli-protocol.js';

/** What the CLI wants to do, and is waiting on an answer for. */
export interface PermissionRequest {
  readonly requestId: string;
  readonly toolName: string;
  /** The tool's arguments verbatim — for `Edit`, the full old/new strings. */
  readonly input: Readonly<Record<string, unknown>>;
}

export type PermissionDecision =
  | {
      readonly behavior: 'allow';
      /**
       * Replaces the tool's input.
       *
       * V7: authoritative — the file ends up with the host's version. It is
       * also a trap. The CLI still reports success to the model, which then
       * describes the edit it *asked* for, so a host that rewrites an edit
       * desynchronises the model's account from the file without telling it.
       */
      readonly updatedInput?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly behavior: 'deny';
      /**
       * Shown to the model as the tool result.
       *
       * V7: the model reads this and reports the action as declined, rather
       * than treating it as an infrastructure failure to work around. Word it
       * as the user's decision, because that is what it is.
       */
      readonly message: string;
      /** Ends the whole run rather than letting the model continue. */
      readonly interrupt?: boolean;
    };

/**
 * Recognises a permission request.
 *
 * Returns undefined for every other line, including other `control_request`
 * subtypes: answering a request shape we do not understand would be worse than
 * leaving it to time out.
 */
export function parsePermissionRequest(line: string): PermissionRequest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  const record = asRecord(parsed);
  if (record?.['type'] !== 'control_request') {
    return undefined;
  }
  const requestId = asString(record['request_id']);
  const request = asRecord(record['request']);
  if (requestId === '' || request === undefined) {
    return undefined;
  }
  if (request['subtype'] !== 'can_use_tool') {
    return undefined;
  }
  const toolName = asString(request['tool_name']);
  if (toolName === '') {
    return undefined;
  }
  return {
    requestId,
    toolName,
    input: asRecord(request['input']) ?? {},
  };
}

/** Serialises a decision into the line the CLI expects on stdin. */
export function buildPermissionResponse(requestId: string, decision: PermissionDecision): string {
  return `${JSON.stringify({
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: requestId,
      response: decision,
    },
  })}\n`;
}

/**
 * Reports that the host could not decide.
 *
 * Distinct from denying: a denial is the user's answer and the model is told
 * so, whereas this says the question could not be put to anyone. Sending
 * nothing at all would leave the CLI waiting until the run timeout.
 */
export function buildPermissionError(requestId: string, error: string): string {
  return `${JSON.stringify({
    type: 'control_response',
    response: { subtype: 'error', request_id: requestId, error },
  })}\n`;
}
