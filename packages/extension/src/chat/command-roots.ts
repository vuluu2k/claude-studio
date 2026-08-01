/**
 * Where slash commands live on a real machine.
 *
 * Two of these are fixed conventions. The third is not: plugins are cached at
 * `plugins/cache/<marketplace>/<plugin>/<version>/commands`, and the namespace
 * a command is invoked by is the *plugin* segment, not the marketplace —
 * `/oh-my-claudecode:verify`, not `/omc:verify`. Getting that wrong produces a
 * menu full of names that do not resolve, which is worse than a short menu.
 */

import { type CommandFileSystem, type CommandRoot } from './command-discovery.js';

export function projectCommandRoot(workspaceRoot: string): CommandRoot {
  return { path: `${workspaceRoot}/.claude/commands`, source: 'project' };
}

export function userCommandRoot(homeDirectory: string): CommandRoot {
  return { path: `${homeDirectory}/.claude/commands`, source: 'user' };
}

async function directoriesIn(fs: CommandFileSystem, path: string): Promise<readonly string[]> {
  try {
    return (await fs.readDirectory(path))
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * One root per installed plugin version that ships commands.
 *
 * A plugin may have several versions cached; each is listed, and `mergeCommands`
 * collapses the duplicate names afterwards.
 */
export async function pluginCommandRoots(
  fs: CommandFileSystem,
  homeDirectory: string,
): Promise<readonly CommandRoot[]> {
  const cache = `${homeDirectory}/.claude/plugins/cache`;
  const roots: CommandRoot[] = [];

  for (const marketplace of await directoriesIn(fs, cache)) {
    for (const plugin of await directoriesIn(fs, `${cache}/${marketplace}`)) {
      for (const version of await directoriesIn(fs, `${cache}/${marketplace}/${plugin}`)) {
        roots.push({
          path: `${cache}/${marketplace}/${plugin}/${version}/commands`,
          source: 'plugin',
          namespace: plugin,
        });
      }
    }
  }
  return roots;
}

export async function allCommandRoots(
  fs: CommandFileSystem,
  options: { readonly workspaceRoot?: string; readonly homeDirectory: string },
): Promise<readonly CommandRoot[]> {
  return [
    ...(options.workspaceRoot === undefined ? [] : [projectCommandRoot(options.workspaceRoot)]),
    userCommandRoot(options.homeDirectory),
    ...(await pluginCommandRoots(fs, options.homeDirectory)),
  ];
}
