import type { EngineEvent } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { proposedEditFromEvent } from './from-events.js';

function toolUse(name: string, input: unknown): EngineEvent {
  return { kind: 'tool_use', toolUseId: 'tu_1', name, input };
}

describe('proposedEditFromEvent', () => {
  it('turns an Edit tool_use into a proposal', () => {
    const edit = proposedEditFromEvent(
      toolUse('Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }),
    );

    expect(edit).toMatchObject({ tool: 'Edit', path: '/repo/a.ts', oldText: 'a', newText: 'b' });
  });

  it('turns a Write tool_use into a proposal', () => {
    const edit = proposedEditFromEvent(toolUse('Write', { file_path: '/repo/n.ts', content: 'x' }));

    expect(edit).toMatchObject({ tool: 'Write', path: '/repo/n.ts' });
  });

  it('ignores events that are not tool calls', () => {
    expect(proposedEditFromEvent({ kind: 'text', text: 'hello' })).toBeUndefined();
    expect(proposedEditFromEvent({ kind: 'text_delta', text: 'h' })).toBeUndefined();
  });

  it('ignores tool calls that do not change a file', () => {
    expect(proposedEditFromEvent(toolUse('Read', { file_path: '/a' }))).toBeUndefined();
  });

  it('ignores a malformed edit rather than throwing', () => {
    expect(proposedEditFromEvent(toolUse('Edit', { nonsense: true }))).toBeUndefined();
  });
});
