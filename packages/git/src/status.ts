/**
 * `git status --porcelain=v1` parsing.
 *
 * Porcelain v1 is a stable, documented format — that is the whole reason to use
 * it rather than scraping human output. Two status characters, a space, then
 * the path: index state first, working-tree state second.
 *
 * Parsing is pure so the interesting cases (staged *and* modified, renames,
 * paths with spaces) are covered by fast tests rather than by a repository
 * someone has to construct.
 */

export type FileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked';

export interface ChangedFile {
  readonly path: string;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly status: FileStatus;
}

const STATUS_BY_CODE: Readonly<Record<string, FileStatus>> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'added',
};

export function parsePorcelain(output: string): ChangedFile[] {
  const files: ChangedFile[] = [];

  for (const line of output.split('\n')) {
    // Two status characters, a space, then at least one character of path.
    if (line.length < 4) {
      continue;
    }
    const index = line[0] ?? ' ';
    const worktree = line[1] ?? ' ';
    let path = line.slice(3);

    if (index === '?' && worktree === '?') {
      files.push({ path, staged: false, unstaged: true, status: 'untracked' });
      continue;
    }

    const status = STATUS_BY_CODE[index] ?? STATUS_BY_CODE[worktree];
    if (status === undefined) {
      continue;
    }
    // A rename reads `old -> new`. The new name is the one that exists now.
    if (status === 'renamed' && path.includes(' -> ')) {
      path = path.slice(path.indexOf(' -> ') + 4);
    }

    files.push({
      path,
      staged: index !== ' ' && index !== '?',
      unstaged: worktree !== ' ' && worktree !== '?',
      status,
    });
  }

  return files;
}

/**
 * The file list an AI commit message should describe.
 *
 * Staged only. A message that describes unstaged work would claim the commit
 * contains changes it does not.
 */
export function summariseForCommitMessage(files: readonly ChangedFile[]): string {
  return files
    .filter((file) => file.staged)
    .map((file) => `${file.status}: ${file.path}`)
    .join('\n');
}
