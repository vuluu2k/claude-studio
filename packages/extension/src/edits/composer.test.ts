import { FakeProcessRunner, type FakeProcessHandle } from '@claude-studio/core';
import { type ProposedEdit } from '@claude-studio/diff';
import { nullLogger, type ReviewFilePayload } from '@claude-studio/shared';
import { describe, expect, it } from 'vitest';

import { Composer } from './composer.js';

function edit(path = '/repo/src/a.ts', oldText = 'a', newText = 'b'): ProposedEdit {
  return { toolUseId: path, tool: 'Edit', path, oldText, newText, replaceAll: false };
}

/**
 * @param checkpoint What `git show <sha>:<path>` returns, by path. A path that
 * is absent answers as "not in the checkpoint", which is what git does for a
 * file the run created.
 */
function composer(checkpoint: Record<string, string> = {}): {
  runner: FakeProcessRunner;
  published: ReviewFilePayload[][];
  written: Record<string, string>;
  subject: Composer;
} {
  const runner = new FakeProcessRunner();
  const published: ReviewFilePayload[][] = [];
  const written: Record<string, string> = {};

  /*
   * `git show` is answered for the test; `git checkout` is left to it.
   *
   * Reading the checkpoint happens inside `begin`, so every test would
   * otherwise have to drive a process it does not care about. Restoring is the
   * opposite — it is the thing several tests are asserting on — so those
   * handles stay under the test's control.
   */
  const spawn = runner.spawn.bind(runner);
  runner.spawn = (spec) => {
    const handle = spawn(spec) as FakeProcessHandle;
    if (spec.args[0] === 'show') {
      // `git show <sha>:<path>` — the path is everything after the first colon.
      const target = spec.args[1] ?? '';
      const content = checkpoint[target.slice(target.indexOf(':') + 1)];
      queueMicrotask(() => {
        if (content === undefined) {
          handle.emitExit({ code: 1, signal: null });
          return;
        }
        handle.emitStdout(content);
        handle.emitExit({ code: 0, signal: null });
      });
    }
    return handle;
  };
  return {
    runner,
    published,
    written,
    subject: new Composer({
      processRunner: runner,
      cwd: '/repo',
      workspaceRoot: '/repo',
      logger: nullLogger,
      fs: {
        read: (path) => Promise.resolve(written[path]),
        write: (path, content) => {
          written[path] = content;
          return Promise.resolve();
        },
      },
      publish: (files) => {
        published.push([...files]);
      },
    }),
  };
}

describe('Composer', () => {
  it('publishes one entry per file, with hunks', async () => {
    const { published, subject } = composer();

    await subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    expect(published.at(-1)).toHaveLength(2);
    expect(published.at(-1)?.[0]?.hunks[0]).toMatchObject({ removed: ['a'], added: ['b'] });
  });

  it('reports that rejection cannot be honoured when no checkpoint was taken', async () => {
    const { subject } = composer();

    expect(await subject.begin([edit('/repo/src/a.ts')], undefined)).toBe(false);
    expect(await subject.begin([edit('/repo/src/a.ts')], 'sha')).toBe(true);
  });

  it('stays pending until every file is decided', async () => {
    const { subject } = composer();
    await subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    void subject.decide('accepted', '/repo/src/a.ts');

    expect(subject.hasPending).toBe(true);
  });

  it('restores only rejected paths once the review completes', async () => {
    const { runner, subject } = composer();
    await subject.begin([edit('/repo/src/a.ts'), edit('/repo/src/b.ts')], 'sha');

    await subject.decide('accepted', '/repo/src/a.ts');
    const done = subject.decide('rejected', '/repo/src/b.ts');
    runner.lastHandle.emitExit({ code: 0, signal: null });
    await done;

    expect(runner.lastHandle.spec.args).toEqual(['checkout', 'sha', '--', '/repo/src/b.ts']);
  });

  /**
   * Reading the checkpoint is a git call now, so "no git at all" would be the
   * wrong assertion. What must hold is narrower and is the thing that matters:
   * nothing is *restored* when the user kept everything.
   */
  it('restores nothing when everything was accepted', async () => {
    const { runner, subject } = composer();
    await subject.begin([edit('/repo/src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(runner.handles.map((handle) => handle.spec.args[0])).not.toContain('checkout');
  });

  it('clears the review once complete, so the panel empties', async () => {
    const { published, subject } = composer();
    await subject.begin([edit('/repo/src/a.ts')], 'sha');

    await subject.decide('accepted');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });

  it('ignores a decision when no review is open', async () => {
    const { runner, subject } = composer();

    await subject.decide('rejected', '/repo/src/a.ts');

    expect(runner.handles).toHaveLength(0);
  });

  it('treats an empty proposal set as nothing to review', async () => {
    const { published, subject } = composer();

    await subject.begin([], 'sha');

    expect(published.at(-1)).toEqual([]);
    expect(subject.hasPending).toBe(false);
  });
});

describe('workspace scoping', () => {
  it('excludes an edit outside the workspace root from the review entirely', async () => {
    const { published, subject } = composer();

    await subject.begin([edit('/repo/src/a.ts'), edit('/etc/hosts')], 'sha');

    expect(published.at(-1)?.map((file) => file.path)).toEqual(['/repo/src/a.ts']);
  });

  it('treats a review of only out-of-scope edits as nothing to review', async () => {
    const { subject } = composer();

    await subject.begin([edit('/etc/hosts')], 'sha');

    expect(subject.hasPending).toBe(false);
  });
});

/**
 * Per-hunk review, which is what the editor draws.
 *
 * `begin` diffs the checkpoint against what is on disk, so these drive both:
 * `original` is what `git show` returns, `written` is the file the run left.
 */
describe('per-hunk decisions', () => {
  function reviewing(original: string, current: string) {
    const harness = composer({ '/repo/a.ts': original });
    harness.written['/repo/a.ts'] = current;
    return harness;
  }

  const ORIGINAL = ['one', 'two', 'three'].join('\n');
  const CURRENT = ['ONE', 'two', 'THREE'].join('\n');

  it('numbers hunks against the file, not against a tool call fragment', async () => {
    const { subject } = reviewing(ORIGINAL, CURRENT);

    await subject.begin([edit('/repo/a.ts')], 'sha');

    // The second change is on line three of the file. Computed from the
    // `old_string` fragment it would have been line zero.
    expect(subject.diffFor('/repo/a.ts')?.hunks.map((hunk) => hunk.startLine)).toEqual([0, 2]);
  });

  it('rewrites the file with a rejected hunk left out', async () => {
    const { subject, written } = reviewing(ORIGINAL, CURRENT);
    await subject.begin([edit('/repo/a.ts')], 'sha');

    await subject.decideHunk('/repo/a.ts', 1, true);

    expect(written['/repo/a.ts']).toBe(['ONE', 'two', 'three'].join('\n'));
  });

  it('puts a hunk back when the rejection is taken back', async () => {
    const { subject, written } = reviewing(ORIGINAL, CURRENT);
    await subject.begin([edit('/repo/a.ts')], 'sha');

    await subject.decideHunk('/repo/a.ts', 1, true);
    await subject.decideHunk('/repo/a.ts', 1, false);

    expect(written['/repo/a.ts']).toBe(CURRENT);
  });

  it('reports which hunks are currently turned down', async () => {
    const { subject } = reviewing(ORIGINAL, CURRENT);
    await subject.begin([edit('/repo/a.ts')], 'sha');

    await subject.decideHunk('/repo/a.ts', 0, true);

    expect([...subject.rejectedHunks('/repo/a.ts')]).toEqual([0]);
  });

  it('restores the whole file when every hunk is rejected', async () => {
    const { subject, written } = reviewing(ORIGINAL, CURRENT);
    await subject.begin([edit('/repo/a.ts')], 'sha');

    await subject.decideFileHunks('/repo/a.ts', true);

    expect(written['/repo/a.ts']).toBe(ORIGINAL);
  });

  /**
   * Under `manual` the CLI announces an edit and its own write is refused, so
   * the file is untouched. Offering a decision about it would be asking the
   * user to rule on a change that never happened.
   */
  it('leaves out a file the run did not actually change', async () => {
    const { subject } = reviewing(ORIGINAL, ORIGINAL);

    await subject.begin([edit('/repo/a.ts')], 'sha');

    expect(subject.paths).toEqual([]);
  });

  it('refuses a hunk decision when there was no checkpoint to diff against', async () => {
    const { subject, written } = reviewing(ORIGINAL, CURRENT);
    await subject.begin([edit('/repo/a.ts')], undefined);

    await subject.decideHunk('/repo/a.ts', 0, true);

    // Untouched: rebuilding needs an original, and guessing one would write a
    // file nobody described.
    expect(written['/repo/a.ts']).toBe(CURRENT);
  });
});
