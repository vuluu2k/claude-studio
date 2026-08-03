/**
 * Command ids.
 *
 * They live in `shared` because three places need them and none of those places
 * may depend on the others: the extension host registers them, the webview
 * invokes them by id, and `core` builds typed descriptors around them. Keeping
 * them here is what lets the UI avoid importing `core` (which pulls in
 * `node:child_process` and cannot be bundled into a webview).
 */

export const COMMAND_ID_PREFIX = 'claudeStudio';

export const COMMAND_IDS = {
  ask: `${COMMAND_ID_PREFIX}.ask`,
  edit: `${COMMAND_ID_PREFIX}.edit`,
  explain: `${COMMAND_ID_PREFIX}.explain`,
  refactor: `${COMMAND_ID_PREFIX}.refactor`,
  generateTest: `${COMMAND_ID_PREFIX}.generateTest`,
  optimize: `${COMMAND_ID_PREFIX}.optimize`,
  review: `${COMMAND_ID_PREFIX}.review`,
  continue: `${COMMAND_ID_PREFIX}.continue`,
  resume: `${COMMAND_ID_PREFIX}.resume`,
  cancel: `${COMMAND_ID_PREFIX}.cancel`,
  searchContext: `${COMMAND_ID_PREFIX}.searchContext`,
  workspaceSummary: `${COMMAND_ID_PREFIX}.workspaceSummary`,
  fixDiagnostics: `${COMMAND_ID_PREFIX}.fixDiagnostics`,
  explainError: `${COMMAND_ID_PREFIX}.explainError`,
  openSettings: `${COMMAND_ID_PREFIX}.openSettings`,
  openMemory: `${COMMAND_ID_PREFIX}.openMemory`,
  newChatPanel: `${COMMAND_ID_PREFIX}.newChatPanel`,
  // Cmd+K. Accept and discard are keyboard-only — the manifest hides them from
  // the palette, where they would offer an action with nothing to act on.
  inlineEdit: `${COMMAND_ID_PREFIX}.inlineEdit`,
  acceptInlineEdit: `${COMMAND_ID_PREFIX}.acceptInlineEdit`,
  rejectInlineEdit: `${COMMAND_ID_PREFIX}.rejectInlineEdit`,
  showTimeline: `${COMMAND_ID_PREFIX}.showTimeline`,
  showMcpServers: `${COMMAND_ID_PREFIX}.showMcpServers`,
  gitCommit: `${COMMAND_ID_PREFIX}.gitCommit`,
  showProposedDiff: `${COMMAND_ID_PREFIX}.showProposedDiff`,
  // Inline review, on whatever the caret is inside. Listed here — unlike the
  // four commands the review lenses invoke — because these two take no
  // arguments and so are the only ones the palette and a keybinding can offer.
  acceptHunkAtCursor: `${COMMAND_ID_PREFIX}.acceptHunkAtCursor`,
  rejectHunkAtCursor: `${COMMAND_ID_PREFIX}.rejectHunkAtCursor`,
} as const;

export type CommandKey = keyof typeof COMMAND_IDS;
export type CommandId = (typeof COMMAND_IDS)[CommandKey];
