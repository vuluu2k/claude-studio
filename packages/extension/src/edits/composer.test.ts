import { FakeProcessRunner } from '@claude-studio/core';
import { type ProposedEdit } from '@claude-studio/diff';
import { nullLogger, type ReviewFilePayload } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { Composer } from './composer.js';

function edit(path: string, oldText = 'a', newText = 'b'): ProposedEdit {
  return { toolUseId: path, tool: 'Edit', path, oldText, newText, replaceAll: false };
}

function composer(): {
  runner: FakeProcessRunner;
  published: ReviewFilePayload[][];
  subject: Composer;
} {
  const runner = new FakeProcessRunner();
  const published: ReviewFilePayload[][] = [];
  return {
    runner,
    published,
    subject: new Composer({
      processRunner: runner,
      cwd: '/repo',
      logger: nullLogger,
      publish: (files) => {
        published.push([...files]);
      },
    }),
  };
}

describe('Composer', () => {
  it('publishes one entry per file, with hunks', () => {
    const { published, subject } = composer();

    subject.begin([edit('src/a.ts'), edit('src/b.ts')], 'sha');

    expect(published.at(-1)).toHaveLength(2);
    expect(published.at(-1)?.[0]?.hunks[0]).toMatchObject({ removed: ['a'], added: ['b'] });
  });

  it('reports that rejection cannot be honoured when no checkpoint was taken', () => {
    const { subject } = composer();

    expect(subject.begin([edit('src/a.ts')], undefined)).toBe(false);
    expect(subject.begin([edit('src/a.ts')], 'sha')).toBe(true);
  });

  it('stays pending until every file is decided', () => {
    const { subject } = composer();
    subject.begin([edit('src/a.ts'), edit('src/b.ts')], 'sha');

    void subject.decide('accepted', 'src/a.ts');

    expect(subject.hasPending).toBe(true);
  });

  it('restores only rejected paths once the review completes', async () => {
    const { runner, subject } = composer();
    subject.begin([edit('src/a.ts'), edit('src/b.ts')], 'sha');

    await subject.decide('accepted', 'src/a.ts');
    const done = subject.decide('rejected', 'src/b.ts');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(runner.lastHandle.spec.args).toEqual(['checkout', 'sha', '--', 'src/b.ts']);
  });

  it('runs no git at all when everything was accepted', async () => {
    const { runner, subject } = composer();
    subject.begin([edit('src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(runner.handles).toHaveLength(0);
  });

  it('clears the review once complete, so the panel empties', async () => {
    const { published, subject } = composer();
    subject.begin([edit('src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });

  it('ignores a decision when no review is open', async () => {
    const { runner, subject } = composer();

    await subject.decide('rejected', 'src/a.ts');

    expect(runner.handles).toHaveLength(0);
  });

  it('treats an empty proposal set as nothing to review', () => {
    const { published, subject } = composer();

    subject.begin([], 'sha');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });
});
