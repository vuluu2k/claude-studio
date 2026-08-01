import { describe, expect, it } from 'vitest';

import { allCommandRoots, pluginCommandRoots, projectCommandRoot } from './command-roots.js';
import { fakeCommandFs as fakeFs } from './fake-command-fs.js';

describe('projectCommandRoot', () => {
  it('points at the workspace convention', () => {
    expect(projectCommandRoot('/w').path).toBe('/w/.claude/commands');
  });
});

describe('pluginCommandRoots', () => {
  const tree = {
    '/h/.claude/plugins/cache': ['omc'],
    '/h/.claude/plugins/cache/omc': ['oh-my-claudecode'],
    '/h/.claude/plugins/cache/omc/oh-my-claudecode': ['4.15.3'],
    '/h/.claude/plugins/cache/omc/oh-my-claudecode/4.15.3': ['commands'],
    '/h/.claude/plugins/cache/omc/oh-my-claudecode/4.15.3/commands': ['verify.md'],
  };

  it('namespaces by the plugin, not by the marketplace', async () => {
    // `/oh-my-claudecode:verify` resolves; `/omc:verify` does not.
    const roots = await pluginCommandRoots(fakeFs(tree), '/h');

    expect(roots).toEqual([
      {
        path: '/h/.claude/plugins/cache/omc/oh-my-claudecode/4.15.3/commands',
        source: 'plugin',
        namespace: 'oh-my-claudecode',
      },
    ]);
  });

  it('returns nothing when no plugins are installed', async () => {
    expect(await pluginCommandRoots(fakeFs({}), '/h')).toEqual([]);
  });

  it('lists every cached version, leaving the duplicate names to the merge', async () => {
    const roots = await pluginCommandRoots(
      fakeFs({
        ...tree,
        '/h/.claude/plugins/cache/omc/oh-my-claudecode': ['4.15.3', '4.16.0'],
        '/h/.claude/plugins/cache/omc/oh-my-claudecode/4.16.0': ['commands'],
      }),
      '/h',
    );

    expect(roots).toHaveLength(2);
  });
});

describe('allCommandRoots', () => {
  it('omits the project root when there is no workspace open', async () => {
    const roots = await allCommandRoots(fakeFs({}), { homeDirectory: '/h' });

    expect(roots.map((root) => root.source)).toEqual(['user']);
  });

  it('puts the project root first', async () => {
    const roots = await allCommandRoots(fakeFs({}), { workspaceRoot: '/w', homeDirectory: '/h' });

    expect(roots[0]?.path).toBe('/w/.claude/commands');
  });
});
