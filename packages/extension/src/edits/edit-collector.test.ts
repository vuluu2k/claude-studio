import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { mapCliLine } from '@claude-studio/core';
import type { EngineEvent } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { collectProposedEdits } from './edit-collector.js';

/** The real CLI output captured by spike V1, under `--permission-mode manual`. */
const fixturePath = fileURLToPath(
  new URL('../../../core/src/engine/__fixtures__/v1-manual-edit.ndjson', import.meta.url),
);

async function* replay(events: readonly EngineEvent[]): AsyncIterable<EngineEvent> {
  for (const event of events) {
    yield await Promise.resolve(event);
  }
}

function eventsFromFixture(): EngineEvent[] {
  return readFileSync(fixturePath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => mapCliLine(line));
}

describe('collectProposedEdits', () => {
  it('finds the edit the CLI proposed before its write was refused', async () => {
    const edits = await collectProposedEdits(replay(eventsFromFixture()));

    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({
      tool: 'Edit',
      oldText: 'the value is alpha',
      newText: 'the value is beta',
      replaceAll: false,
    });
  });

  it('reports each edit as it arrives, so a diff can render before the run ends', async () => {
    const seen: string[] = [];

    await collectProposedEdits(replay(eventsFromFixture()), (edit) => {
      seen.push(edit.tool);
    });

    expect(seen).toEqual(['Edit']);
  });

  it('returns nothing for a run that proposed no edits', async () => {
    const edits = await collectProposedEdits(
      replay([
        { kind: 'text', text: 'no changes needed' },
        { kind: 'tool_use', toolUseId: 'tu', name: 'Read', input: { file_path: '/a' } },
      ]),
    );

    expect(edits).toEqual([]);
  });
});
