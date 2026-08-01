import { describe, expect, it } from 'vitest';

import {
  commandNameFor,
  firstPromptLine,
  mergeCommands,
  parseCommandMetadata,
  studioCommands,
  type DiscoveredCommand,
} from './command-catalogue.js';

describe('parseCommandMetadata', () => {
  it('reads the description out of frontmatter', () => {
    expect(
      parseCommandMetadata('---\nname: x\ndescription: Ship it\n---\n\nBody').description,
    ).toBe('Ship it');
  });

  it('strips quotes, which are optional in YAML and used inconsistently', () => {
    // Both forms appear across the shipped plugins.
    expect(parseCommandMetadata('---\ndescription: "Ship it"\n---\n').description).toBe('Ship it');
    expect(parseCommandMetadata("---\ndescription: 'Ship it'\n---\n").description).toBe('Ship it');
  });

  it('reads argument-hint, the field meant for exactly this menu', () => {
    const parsed = parseCommandMetadata(
      '---\ndescription: Review\nargument-hint: [pr-number] [priority]\n---\n',
    );

    expect(parsed.argumentHint).toBe('[pr-number] [priority]');
  });

  it('leaves argumentHint absent when the command takes no arguments', () => {
    expect(parseCommandMetadata('---\ndescription: Ship it\n---\n').argumentHint).toBeUndefined();
  });

  it('finds nothing when there is no frontmatter at all', () => {
    expect(parseCommandMetadata('# Just a heading\n')).toEqual({});
  });

  it('finds nothing when frontmatter is never closed', () => {
    // A truncated file must not make the rest of the document look like keys.
    expect(parseCommandMetadata('---\ndescription: Ship it\n')).toEqual({});
  });

  it('ignores a description that appears in the body', () => {
    expect(parseCommandMetadata('---\nname: x\n---\ndescription: not this one\n')).toEqual({});
  });
});

describe('firstPromptLine', () => {
  it('summarises a bare command from its own first line', () => {
    // What the CLI itself falls back to, and far better than naming the source.
    expect(firstPromptLine('Review this code for security issues.\n\nMore.')).toBe(
      'Review this code for security issues.',
    );
  });

  it('skips the frontmatter block', () => {
    expect(firstPromptLine('---\nname: x\n---\n\nDo the thing.\n')).toBe('Do the thing.');
  });

  it('skips a leading heading, which is structure rather than summary', () => {
    expect(firstPromptLine('## Your Task\n\nClean up stale branches.\n')).toBe(
      'Clean up stale branches.',
    );
  });

  it('truncates a long opening line rather than flooding the row', () => {
    const line = firstPromptLine('x'.repeat(400));

    expect(line).toHaveLength(118);
    expect(line?.endsWith('…')).toBe(true);
  });

  it('returns undefined for an empty file', () => {
    expect(firstPromptLine('')).toBeUndefined();
  });
});

describe('commandNameFor', () => {
  it('drops the extension', () => {
    expect(commandNameFor('verify.md')).toBe('verify');
  });

  it('namespaces a subdirectory with a colon, as the CLI does', () => {
    // Measured, and it contradicts Claude Code's own command-development skill,
    // which says `git/commit.md` is invoked as `/commit` with `(project:git)`
    // only a label. Against CLI 2.1.220 a probe using a marker string got:
    //   /toplevel          -> ran
    //   /marker            -> "Unknown command: /marker"
    //   /probegroup:marker -> ran
    // The prefix is part of the name. Do not "fix" this to match the doc.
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
