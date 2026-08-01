/**
 * Proposed edits.
 *
 * Spike V1 established that the CLI emits a `tool_use` block carrying
 * `file_path`, `old_string` and `new_string` **before** attempting the write,
 * and that the write is then refused. That block is a structured diff handed
 * over for free — nothing here parses model prose.
 */

/** The tools that change a file. `Write` is included because V4 saw the model reach for it. */
export const EDIT_TOOLS = ['Edit', 'Write'] as const;
export type EditTool = (typeof EDIT_TOOLS)[number];

export interface ProposedEdit {
  /** Ties the proposal back to the CLI turn that produced it. */
  readonly toolUseId: string;
  readonly tool: EditTool;
  readonly path: string;
  /** Empty for `Write`, which replaces the file wholesale. */
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll: boolean;
}

export interface DiffHunk {
  /** Zero-based line in the original text where the hunk starts. */
  readonly startLine: number;
  readonly removed: readonly string[];
  readonly added: readonly string[];
}
