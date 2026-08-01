import { describe, expect, it } from 'vitest';

import {
  commandNameFor,
  mergeCommands,
  parseCommandDescription,
  studioCommands,
  type DiscoveredCommand,
} from './command-catalogue.js';

describe('parseCommandDescription', () => {
  it('reads the description out of frontmatter', () => {
    expect(parseCommandDescription('---\nname: x\ndescription: Ship it\n---\n\nBody')).toBe(
      'Ship it',
    );
  });

  it('strips quotes, which are optional in YAML and used inconsistently', () => {
    expect(parseCommandDescription('---\ndescription: "Ship it"\n---\n')).toBe('Ship it');
    expect(parseCommandDescription("---\ndescription: 'Ship it'\n---\n")).toBe('Ship it');
  });

  it('returns undefined when there is no frontmatter at all', () => {
    expect(parseCommandDescription('# Just a heading\n')).toBeUndefined();
  });

  it('returns undefined when frontmatter is never closed', () => {
    // A truncated file must not make the rest of the document look like keys.
    expect(parseCommandDescription('---\ndescription: Ship it\n')).toBeUndefined();
  });

  it('ignores a description that appears in the body', () => {
    expect(
      parseCommandDescription('---\nname: x\n---\ndescription: not this one\n'),
    ).toBeUndefined();
  });
});

describe('commandNameFor', () => {
  it('drops the extension', () => {
    expect(commandNameFor('verify.md')).toBe('verify');
  });

  it('namespaces a subdirectory with a colon, as the CLI does', () => {
    expect(commandNameFor('git/commit.md')).toBe('git:commit');
  });

  it('prefixes a plugin namespace', () => {
    expect(commandNameFor('verify.md', 'omc')).toBe('omc:verify');
  });

  it('combines a plugin namespace with a subdirectory', () => {
    expect(commandNameFor('git/commit.md', 'omc')).toBe('omc:git:commit');
  });

  it('treats an empty namespace as none, not as a leading colon', () => {
    expect(commandNameFor('verify.md', '')).toBe('verify');
  });
});

describe('mergeCommands', () => {
  const at = (name: string, source: DiscoveredCommand['source']): DiscoveredCommand => ({
    name,
    description: source,
    source,
  });

  it('keeps the workspace copy when a name is defined twice', () => {
    // The CLI resolves it that way, so offering both would be a choice the user
    // does not actually have.
    const merged = mergeCommands([at('deploy', 'plugin'), at('deploy', 'project')]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.source).toBe('project');
  });

  it('ranks a user command above a plugin command', () => {
    const merged = mergeCommands([at('deploy', 'plugin'), at('deploy', 'user')]);

    expect(merged[0]?.source).toBe('user');
  });

  it("puts Studio's own verbs first, then groups by source", () => {
    const merged = mergeCommands([
      at('zeta', 'plugin'),
      at('alpha', 'user'),
      at('review', 'studio'),
      at('beta', 'project'),
    ]);

    expect(merged.map((command) => command.name)).toEqual(['review', 'beta', 'alpha', 'zeta']);
  });

  it('sorts alphabetically inside a source', () => {
    const merged = mergeCommands([at('b', 'user'), at('a', 'user'), at('c', 'user')]);

    expect(merged.map((command) => command.name)).toEqual(['a', 'b', 'c']);
  });
});

describe('studioCommands', () => {
  it('offers the verbs this extension actually implements', () => {
    expect(studioCommands().map((command) => command.name)).toContain('plan');
    expect(studioCommands().every((command) => command.source === 'studio')).toBe(true);
  });
});
