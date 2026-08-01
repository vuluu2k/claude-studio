/**
 * `tool_use` input → `ProposedEdit`.
 *
 * The CLI's tool input is someone else's schema and changes between versions,
 * so every field is read defensively and a shape we do not recognise returns
 * `undefined` rather than throwing. A malformed proposal must not take down the
 * turn that produced it — the user simply sees no diff for that tool call.
 */

import { EDIT_TOOLS, type EditTool, type ProposedEdit } from './types.js';

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function isEditTool(name: string): name is EditTool {
  return (EDIT_TOOLS as readonly string[]).includes(name);
}

export function toProposedEdit(
  toolUseId: string,
  name: string,
  input: unknown,
): ProposedEdit | undefined {
  if (!isEditTool(name) || typeof input !== 'object' || input === null) {
    return undefined;
  }

  const record = input as Record<string, unknown>;
  const path = asString(record['file_path']);
  if (path === undefined) {
    return undefined;
  }

  if (name === 'Write') {
    const content = asString(record['content']);
    // `Write` replaces the file wholesale, so there is no old text to show and
    // nothing partial to replace.
    return content === undefined
      ? undefined
      : { toolUseId, tool: 'Write', path, oldText: '', newText: content, replaceAll: true };
  }

  const oldText = asString(record['old_string']);
  const newText = asString(record['new_string']);
  if (oldText === undefined || newText === undefined) {
    return undefined;
  }

  return {
    toolUseId,
    tool: 'Edit',
    path,
    oldText,
    newText,
    replaceAll: record['replace_all'] === true,
  };
}
