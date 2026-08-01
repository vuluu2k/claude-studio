/**
 * An in-memory command directory tree, for tests.
 *
 * Shared by the discovery, roots and registry suites so all three agree on what
 * "this directory does not exist" looks like: a rejected promise, exactly as
 * `node:fs` reports it. A fake that resolved to an empty array instead would
 * make the missing-directory paths untestable — and those are the common case
 * on a real machine.
 */

import { type CommandFileSystem } from './command-discovery.js';

export function fakeCommandFs(
  /** Keyed by directory path; the value lists that directory's entries. */
  tree: Readonly<Record<string, readonly string[]>>,
  files: Readonly<Record<string, string>> = {},
): CommandFileSystem {
  return {
    // Not `async`: these resolve immediately, and an async function with no
    // await is a lint error rather than a style preference here.
    readDirectory: (path) => {
      const entries = tree[path];
      return entries === undefined
        ? Promise.reject(new Error(`ENOENT: ${path}`))
        : Promise.resolve(
            entries.map((name) => ({
              name,
              isDirectory: tree[`${path}/${name}`] !== undefined,
            })),
          );
    },
    readFile: (path) => {
      const content = files[path];
      return content === undefined
        ? Promise.reject(new Error(`ENOENT: ${path}`))
        : Promise.resolve(content);
    },
  };
}
