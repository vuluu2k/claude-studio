import { FakeProcessRunner } from '@claude-studio/core';
import { type ProposedEdit } from '@claude-studio/diff';
import { nullLogger, type ReviewFilePayload } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { Composer } from './composer.js';

function edit(path = '/repo/src/a.ts', oldText = 'a', newText = 'b'): ProposedEdit {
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
      workspaceRoot: '/repo',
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

    subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    expect(published.at(-1)).toHaveLength(2);
    expect(published.at(-1)?.[0]?.hunks[0]).toMatchObject({ removed: ['a'], added: ['b'] });
  });

  it('reports that rejection cannot be honoured when no checkpoint was taken', () => {
    const { subject } = composer();

    expect(subject.begin([edit('/repo/src/a.ts')], undefined)).toBe(false);
    expect(subject.begin([edit('/repo/src/a.ts')], 'sha')).toBe(true);
  });

  it('stays pending until every file is decided', () => {
    const { subject } = composer();
    subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    void subject.decide('accepted', '/repo/src/a.ts');

    expect(subject.hasPending).toBe(true);
  });

  it('restores only rejected paths once the review completes', async () => {
    const { runner, subject } = composer();
    subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    await subject.decide('accepted', '/repo/src/a.ts');
    const done = subject.decide('rejected', '/repo/src/b.ts');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(runner.lastHandle.spec.args).toEqual(['checkout', 'sha', '--', '/repo/src/b.ts']);
  });

  it('runs no git at all when everything was accepted', async () => {
    const { runner, subject } = composer();
    subject.begin([edit('/repo/src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(runner.handles).toHaveLength(0);
  });

  it('clears the review once complete, so the panel empties', async () => {
    const { published, subject } = composer();
    subject.begin([edit('/repo/src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });

  it('ignores a decision when no review is open', async () => {
    const { runner, subject } = composer();

    await subject.decide('rejected', '/repo/src/a.ts');

    expect(runner.handles).toHaveLength(0);
  });

  it('treats an empty proposal set as nothing to review', () => {
    const { published, subject } = composer();

    subject.begin([], 'sha');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });
});

describe('workspace scoping', () => {
  it('excludes an edit outside the workspace root from the review entirely', () => {
    const { published, subject } = composer();

    subject.begin([edit('/repo/src/a.ts'), edit('/etc/hosts')], 'sha');

    expect(published.at(-1)?.map((file) => file.path)).toEqual(['/repo/src/a.ts']);
  });

  it('treats a review of only out-of-scope edits as nothing to review', () => {
    const { subject } = composer();

    subject.begin([edit('/etc/hosts')], 'sha');

    expect(subject.hasPending).toBe(false);
  });
});
