import { describe, expect, it } from 'vitest';

import { ReviewSession } from './review.js';
import { type ProposedEdit } from './types.js';

function edit(path: string, id = path): ProposedEdit {
  return {
    toolUseId: id,
    tool: 'Edit',
    path,
    oldText: 'a',
    newText: 'b',
    replaceAll: false,
  };
}

describe('ReviewSession', () => {
  it('groups edits by file, in first-seen order', () => {
    const session = new ReviewSession([
      edit('src/a.ts', '1'),
      edit('src/b.ts', '2'),
      edit('src/a.ts', '3'),
    ]);

    expect(session.files().map((file) => file.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(session.files()[0]?.edits).toHaveLength(2);
  });

  it('starts every file pending — nothing is decided by default', () => {
    const session = new ReviewSession([edit('src/a.ts')]);

    expect(session.files()[0]?.decision).toBe('pending');
    expect(session.isComplete).toBe(false);
  });

  it('records a decision for one file without touching the others', () => {
    const session = new ReviewSession([edit('src/a.ts'), edit('src/b.ts')]);

    session.decide('src/a.ts', 'accepted');

    expect(session.files()[0]?.decision).toBe('accepted');
    expect(session.files()[1]?.decision).toBe('pending');
  });

  it('decides every file at once', () => {
    const session = new ReviewSession([edit('src/a.ts'), edit('src/b.ts')]);

    session.decideAll('rejected');

    expect(session.files().every((file) => file.decision === 'rejected')).toBe(true);
    expect(session.isComplete).toBe(true);
  });

  it('lists the paths that must be restored from the checkpoint', () => {
    const session = new ReviewSession([edit('src/a.ts'), edit('src/b.ts'), edit('src/c.ts')]);

    session.decide('src/a.ts', 'accepted');
    session.decide('src/b.ts', 'rejected');

    // Only what was explicitly rejected. A pending file has not been ruled on,
    // and reverting it would throw away work the user never looked at.
    expect(session.rejectedPaths).toEqual(['src/b.ts']);
  });

  it('counts what is still waiting on the user', () => {
    const session = new ReviewSession([edit('src/a.ts'), edit('src/b.ts')]);
    session.decide('src/a.ts', 'accepted');

    expect(session.pendingCount).toBe(1);
  });

  it('ignores a decision for a file it never saw', () => {
    const session = new ReviewSession([edit('src/a.ts')]);

    session.decide('src/nowhere.ts', 'rejected');

    expect(session.rejectedPaths).toEqual([]);
    expect(session.files()).toHaveLength(1);
  });

  it('is complete and empty when the run proposed nothing', () => {
    const session = new ReviewSession([]);

    expect(session.files()).toEqual([]);
    expect(session.isComplete).toBe(true);
  });
});
