/**
 * Engine events → proposed edits.
 *
 * This is the whole of mechanism (iv) on the reading side. Spike V1 established
 * that the CLI announces an edit as an ordinary `tool_use` block *before*
 * attempting it, and that the write is then refused. So watching the event
 * stream is enough: no permission channel, no prose parsing, no race with a
 * write that already happened.
 */

import { type EngineEvent } from '@claude-studio/shared';

import { toProposedEdit } from './tool-edit.js';
import { type ProposedEdit } from './types.js';

export function proposedEditFromEvent(event: EngineEvent): ProposedEdit | undefined {
  return event.kind === 'tool_use'
    ? toProposedEdit(event.toolUseId, event.name, event.input)
    : undefined;
}
