import { describe, expect, it, vi } from 'vitest';

import { CommandRegistry } from './command-registry.js';
import { fakeCommandFs as fakeFs } from './fake-command-fs.js';

describe('CommandRegistry', () => {
  it('is usable before any disk is read', () => {
    // The sidebar renders immediately; a composer whose menu is empty until a
    // filesystem walk finishes reads as broken.
    const registry = new CommandRegistry({ fs: fakeFs({}), homeDirectory: '/h' });

    const names = registry.commands.map((command) => command.name);
    expect(names).toContain('plan');
    expect(names).toContain('context');
  });

  it('adds what it finds on disk without losing the built-ins', async () => {
    const registry = new CommandRegistry({
      fs: fakeFs(
        { '/w/.claude/commands': ['deploy.md'] },
        { '/w/.claude/commands/deploy.md': '---\ndescription: Ship it\n---\n' },
      ),
      workspaceRoot: '/w',
      homeDirectory: '/h',
    });

    await registry.refresh();

    const names = registry.commands.map((command) => command.name);
    expect(names).toContain('deploy');
    expect(names).toContain('plan');
    expect(names).toContain('cost');
  });

  it('announces the change so the webview can be re-sent the list', async () => {
    const onChanged = vi.fn();
    const registry = new CommandRegistry({ fs: fakeFs({}), homeDirectory: '/h', onChanged });

    await registry.refresh();

    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('stays silent when disposed mid-walk', async () => {
    // Closing the window during discovery must not post into a dead webview.
    const onChanged = vi.fn();
    const registry = new CommandRegistry({ fs: fakeFs({}), homeDirectory: '/h', onChanged });

    const walking = registry.refresh();
    registry.dispose();
    await walking;

    expect(onChanged).not.toHaveBeenCalled();
  });

  it('survives a machine with no command directories at all', async () => {
    const registry = new CommandRegistry({ fs: fakeFs({}), homeDirectory: '/h' });

    await expect(registry.refresh()).resolves.toBeUndefined();
    expect(registry.commands.length).toBeGreaterThan(0);
  });

  it('lets a workspace command shadow a plugin one, keeping a single entry', async () => {
    const registry = new CommandRegistry({
      fs: fakeFs(
        {
          '/w/.claude/commands': ['verify.md'],
          '/h/.claude/plugins/cache': ['m'],
          '/h/.claude/plugins/cache/m': ['verify'],
          '/h/.claude/plugins/cache/m/verify': ['1.0.0'],
          '/h/.claude/plugins/cache/m/verify/1.0.0': ['commands'],
          '/h/.claude/plugins/cache/m/verify/1.0.0/commands': ['verify.md'],
        },
        { '/w/.claude/commands/verify.md': '---\ndescription: Mine\n---\n' },
      ),
      workspaceRoot: '/w',
      homeDirectory: '/h',
    });

    await registry.refresh();

    const verify = registry.commands.filter((command) => command.name === 'verify');
    expect(verify).toHaveLength(1);
    expect(verify[0]?.description).toBe('Mine');
  });
});
