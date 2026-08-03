/**
 * The command catalogue — one typed descriptor per user-facing action.
 *
 * Ids come from `@claude-studio/shared` so the webview can reference them
 * without depending on this package; the payload/result types are added here,
 * where the handlers live. `definitions.test.ts` keeps both in sync with the
 * extension manifest.
 */

import { COMMAND_IDS, type EngineRunId } from '@claude-studio/shared';

import { defineCommand } from './command-bus.js';

export { COMMAND_ID_PREFIX, COMMAND_IDS } from '@claude-studio/shared';

export interface PromptPayload {
  /** When omitted, the handler asks the user. */
  readonly prompt?: string;
}

export interface ResumePayload {
  readonly sessionId: string;
  readonly prompt: string;
}

export interface CancelPayload {
  /** When omitted, every active run is cancelled. */
  readonly runId?: EngineRunId;
}

export const Commands = {
  ask: defineCommand<PromptPayload>(COMMAND_IDS.ask, 'Ask'),
  edit: defineCommand<PromptPayload>(COMMAND_IDS.edit, 'Edit'),
  explain: defineCommand<PromptPayload>(COMMAND_IDS.explain, 'Explain'),
  refactor: defineCommand<PromptPayload>(COMMAND_IDS.refactor, 'Refactor'),
  generateTest: defineCommand<PromptPayload>(COMMAND_IDS.generateTest, 'Generate Test'),
  optimize: defineCommand<PromptPayload>(COMMAND_IDS.optimize, 'Optimize'),
  review: defineCommand<PromptPayload>(COMMAND_IDS.review, 'Review'),
  continue: defineCommand<PromptPayload>(COMMAND_IDS.continue, 'Continue'),
  resume: defineCommand<ResumePayload>(COMMAND_IDS.resume, 'Resume'),
  cancel: defineCommand<CancelPayload>(COMMAND_IDS.cancel, 'Cancel'),
  searchContext: defineCommand<PromptPayload>(COMMAND_IDS.searchContext, 'Search Context'),
  workspaceSummary: defineCommand(COMMAND_IDS.workspaceSummary, 'Workspace Summary'),
  fixDiagnostics: defineCommand<PromptPayload>(COMMAND_IDS.fixDiagnostics, 'Fix Diagnostics'),
  explainError: defineCommand<PromptPayload>(COMMAND_IDS.explainError, 'Explain Error'),
  openSettings: defineCommand(COMMAND_IDS.openSettings, 'Open Settings'),
  openMemory: defineCommand(COMMAND_IDS.openMemory, 'Edit Workspace Memory'),
  newChatPanel: defineCommand(COMMAND_IDS.newChatPanel, 'New Chat in Editor'),
  inlineEdit: defineCommand(COMMAND_IDS.inlineEdit, 'Inline Edit'),
  acceptInlineEdit: defineCommand(COMMAND_IDS.acceptInlineEdit, 'Accept Inline Edit'),
  rejectInlineEdit: defineCommand(COMMAND_IDS.rejectInlineEdit, 'Discard Inline Edit'),
  showTimeline: defineCommand(COMMAND_IDS.showTimeline, 'Show Timeline'),
  showMcpServers: defineCommand(COMMAND_IDS.showMcpServers, 'Show MCP Servers'),
  gitCommit: defineCommand(COMMAND_IDS.gitCommit, 'Commit with Claude'),
  showProposedDiff: defineCommand(COMMAND_IDS.showProposedDiff, 'Show Proposed Diff'),
  acceptHunkAtCursor: defineCommand(COMMAND_IDS.acceptHunkAtCursor, 'Accept Change at Cursor'),
  rejectHunkAtCursor: defineCommand(COMMAND_IDS.rejectHunkAtCursor, 'Reject Change at Cursor'),
} as const;

export const ALL_COMMANDS = Object.values(Commands);
