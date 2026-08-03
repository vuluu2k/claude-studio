/**
 * Files dropped from the VS Code Explorer, turned into `@mentions`.
 *
 * A drop of an OS file gives the webview bytes and no path — browsers do not
 * hand out filesystem locations, and a webview has no filesystem to resolve
 * them against. VS Code fills that gap: dragging from the Explorer puts the
 * resources on the drag as a `text/uri-list`, which is a path we can name even
 * though we cannot read it.
 *
 * So a dropped image becomes an attachment (its bytes are the point) and a
 * dropped anything-else becomes a mention (its path is the point, and the CLI
 * has a tool for reading paths). That split is not a limitation worked around;
 * it is the honest reading of what each drop actually carries.
 */

/** `text/uri-list` is newline-separated and may carry `#` comment lines. */
export function parseUriList(list: string): readonly string[] {
  return list
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * The path a `file:` URI names, relative to the workspace when it is inside it.
 *
 * Percent-decoding matters: a real project has directories with spaces in them,
 * and `@my%20folder/a.ts` is not a path the CLI can open.
 */
export function pathFromFileUri(
  uri: string,
  workspaceRoot: string | undefined,
): string | undefined {
  if (!uri.startsWith('file://')) {
    return undefined;
  }

  let path: string;
  try {
    path = decodeURIComponent(uri.slice('file://'.length));
  } catch {
    // A malformed escape sequence. Better to drop the file and say nothing
    // than to mention a path that is not the one the user dragged.
    return undefined;
  }
  if (path === '') {
    return undefined;
  }

  if (workspaceRoot === undefined) {
    return path;
  }
  const prefix = workspaceRoot.endsWith('/') ? workspaceRoot : `${workspaceRoot}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/**
 * Mentions for a drop, in drag order, without the ones already in the draft.
 *
 * Dropping the same file twice should not write it twice — the second mention
 * would add nothing and the CLI would read the file once regardless.
 */
export function mentionsForDrop(
  uriList: string,
  workspaceRoot: string | undefined,
  draft: string,
): readonly string[] {
  const paths: string[] = [];
  for (const uri of parseUriList(uriList)) {
    const path = pathFromFileUri(uri, workspaceRoot);
    if (path === undefined || paths.includes(path) || draft.includes(`@${path}`)) {
      continue;
    }
    paths.push(path);
  }
  return paths;
}

/** Appends mentions to a draft, keeping exactly one space between things. */
export function appendMentions(draft: string, paths: readonly string[]): string {
  if (paths.length === 0) {
    return draft;
  }
  const mentions = paths.map((path) => `@${path}`).join(' ');
  const trimmed = draft.trimEnd();
  return trimmed === '' ? `${mentions} ` : `${trimmed} ${mentions} `;
}
