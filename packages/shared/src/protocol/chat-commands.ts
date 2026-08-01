/**
 * Slash commands Claude Studio contributes to its chat participant.
 *
 * These are the Studio verbs. Anything else beginning with `/` is forwarded to
 * the CLI unchanged — spike V2 confirmed the CLI expands its own commands from
 * a stream-json prompt, so there is nothing to reimplement here.
 *
 * The extension manifest is a second copy of this list. `definitions.test.ts`
 * is what stops the two drifting, the same mechanism already used for command
 * ids and titles.
 */

/** The participant id. Must match `contributes.chatParticipants[0].id`. */
export const CHAT_PARTICIPANT_ID = 'claudeStudio.chat';

export interface ChatCommandDefinition {
  readonly name: string;
  readonly description: string;
  /**
   * The engine mode this command runs under.
   *
   * Read-only only. `/edit` arrives in Milestone 4 together with the mechanism
   * that makes applying an edit safe; contributing a write verb now would put
   * it in the user's command picker with nothing behind it.
   */
  readonly mode: 'plan' | 'review';
}

export const CHAT_COMMANDS: readonly ChatCommandDefinition[] = [
  { name: 'plan', description: 'Investigate and propose an ordered plan', mode: 'plan' },
  { name: 'review', description: 'Read and critique the code', mode: 'review' },
  { name: 'explain', description: 'Explain the attached code', mode: 'plan' },
] as const;

/** Resolves `ChatRequest.command`. Undefined means "not one of ours — forward it". */
export function findChatCommand(name: string | undefined): ChatCommandDefinition | undefined {
  return name === undefined ? undefined : CHAT_COMMANDS.find((command) => command.name === name);
}
