import { describe, expect, it } from 'vitest';

import { foldersFromPaths } from './suggestion-source.js';

describe('foldersFromPaths', () => {
  it('offers a directory once, however many files are inside it', () => {
    const folders = foldersFromPaths(
      ['src/engine/a.ts', 'src/engine/b.ts', 'src/engine/c.ts'],
      'engine',
    );

    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({ value: 'src/engine/', label: 'engine/', kind: 'folder' });
  });

  it('marks the value with a trailing slash so a mention reads as a directory', () => {
    expect(foldersFromPaths(['a/b.ts'], 'a')[0]?.value).toBe('a/');
  });

  it('shows the parent as the detail, and omits it at the top level', () => {
    const folders = foldersFromPaths(['packages/core/src/a.ts'], 'core');

    expect(folders[0]).toMatchObject({ value: 'packages/core/', detail: 'packages' });
    expect(foldersFromPaths(['core/a.ts'], 'core')[0]?.detail).toBeUndefined();
  });

  it('matches on part of the name, case-insensitively', () => {
    expect(foldersFromPaths(['src/Engine/a.ts'], 'eng')[0]?.value).toBe('src/Engine/');
  });

  it('never offers the file itself as a folder', () => {
    // `engine.ts` is the last segment, so it is a file however well it matches.
    expect(foldersFromPaths(['src/engine.ts'], 'engine')).toEqual([]);
  });

  it('offers every matching level of a nested path', () => {
    const folders = foldersFromPaths(['test/test-support/a.ts'], 'test');

    expect(folders.map((folder) => folder.value)).toEqual(['test/', 'test/test-support/']);
  });

  it('offers nothing for an empty query, rather than every directory there is', () => {
    expect(foldersFromPaths(['src/engine/a.ts'], '')).toEqual([]);
  });
});
