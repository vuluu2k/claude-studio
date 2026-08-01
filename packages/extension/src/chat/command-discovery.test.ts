import { describe, expect, it } from 'vitest';

import { discoverCommands } from './command-discovery.js';
import { fakeCommandFs as fakeFs } from './fake-command-fs.js';

describe('discoverCommands', () => {
  it('finds a markdown command and reads its description', async () => {
    const fs = fakeFs(
      { '/w/.claude/commands': ['deploy.md'] },
      { '/w/.claude/commands/deploy.md': '---\ndescription: Ship the build\n---\n' },
    );

    const found = await discoverCommands(fs, [{ path: '/w/.claude/commands', source: 'project' }]);

    expect(found).toEqual([{ name: 'deploy', description: 'Ship the build', source: 'project' }]);
  });

  it('is quiet when the directory does not exist', async () => {
    // Most workspaces have no `.claude/commands`. That is not a problem to report.
    const found = await discoverCommands(fakeFs({}), [{ path: '/nope', source: 'project' }]);

    expect(found).toEqual([]);
  });

  it('recurses, and namespaces by directory', async () => {
    const fs = fakeFs(
      {
        '/r': ['git', 'top.md'],
        '/r/git': ['commit.md'],
      },
      {
        '/r/top.md': '---\ndescription: Top\n---\n',
        '/r/git/commit.md': '---\ndescription: Commit\n---\n',
      },
    );

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found.map((command) => command.name).sort()).toEqual(['git:commit', 'top']);
  });

  it('ignores files that are not markdown', async () => {
    const fs = fakeFs({ '/r': ['readme.txt', 'a.md', 'notes.json'] }, { '/r/a.md': '' });

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found.map((command) => command.name)).toEqual(['a']);
  });

  it('describes a bare command by its own first line', async () => {
    // Plenty of real commands are a bare prompt. Dropping them would hide
    // working commands because they lacked an optional header, and labelling
    // them "user command" described every one of them identically.
    const fs = fakeFs({ '/r': ['bare.md'] }, { '/r/bare.md': 'Clean up stale branches.' });

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found[0]?.name).toBe('bare');
    expect(found[0]?.description).toBe('Clean up stale branches.');
  });

  it('carries the argument hint through to the menu', async () => {
    const fs = fakeFs(
      { '/r': ['deploy.md'] },
      { '/r/deploy.md': '---\ndescription: Deploy\nargument-hint: [env] [--force]\n---\n' },
    );

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found[0]?.argumentHint).toBe('[env] [--force]');
  });

  it('falls back to naming the source only when the file says nothing at all', async () => {
    const fs = fakeFs({ '/r': ['empty.md'] }, { '/r/empty.md': '' });

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found[0]?.description).toBe('user command');
  });

  it('keeps a command whose file cannot be read', async () => {
    const fs = fakeFs({ '/r': ['locked.md'] }, {});

    const found = await discoverCommands(fs, [{ path: '/r', source: 'user' }]);

    expect(found.map((command) => command.name)).toEqual(['locked']);
  });

  it('applies the plugin namespace to everything under that root', async () => {
    const fs = fakeFs({ '/p/commands': ['verify.md'] }, { '/p/commands/verify.md': '' });

    const found = await discoverCommands(fs, [
      { path: '/p/commands', source: 'plugin', namespace: 'omc' },
    ]);

    expect(found[0]?.name).toBe('omc:verify');
  });

  it('stops descending before a symlink loop can run away', async () => {
    // Every level contains a directory of the same shape, so an unbounded walk
    // would not terminate.
    const tree: Record<string, readonly string[]> = {};
    let path = '/r';
    for (let depth = 0; depth < 12; depth += 1) {
      tree[path] = ['deeper', `f${String(depth)}.md`];
      path = `${path}/deeper`;
    }

    const found = await discoverCommands(fakeFs(tree), [{ path: '/r', source: 'user' }]);

    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThan(12);
  });

  it('reads several roots in one pass', async () => {
    const fs = fakeFs({ '/a': ['one.md'], '/b': ['two.md'] }, { '/a/one.md': '', '/b/two.md': '' });

    const found = await discoverCommands(fs, [
      { path: '/a', source: 'project' },
      { path: '/b', source: 'user' },
    ]);

    expect(found.map((command) => command.name).sort()).toEqual(['one', 'two']);
  });
});
